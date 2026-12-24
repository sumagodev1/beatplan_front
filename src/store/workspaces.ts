/**
 * Tenant workspaces — one isolated data set per tenant (the multi-tenant boundary of the demo).
 * Every org / manager / employee / mobile screen reads the *current* tenant's workspace and writes
 * through mutateWs(), which enforces read-only states, records config versions and audit entries.
 */
import { setOrgTimeZone } from '@/lib/time';
import { setOrgCurrency } from '@/lib/format';
import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { AuditEntry, ConfigArea, Workspace } from '@/types';
import { generateWorkspace } from '@/data/seed/workspace';
import { recordVersion } from '@/lib/config';
import { now, nowISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { respreadInheritedCenters } from '@/lib/placeGuess';
import { loadJSON, scheduleSave } from './persist';
import { DATA_VERSION, mutatePlatform, NO_TENANT, tenantById, usePlatform } from './platform';
import { useSession } from './session';
import { isLiveMode, liveTenantById, liveWorkspace, useLiveTenant } from './liveTenant';
import { toast } from './toast';

interface WorkspacesState {
  byTenant: Record<string, Workspace>;
}

export const useWorkspaces = create<WorkspacesState>(() => ({ byTenant: {} }));

const pending = new Map<string, Workspace>();
/** Saved workspaces fixed up while loading: written back on their first commit. */
const repaired = new Set<string>();

/** Saved copies are stamped with the data version and the tenant's creation time, so a newly created
 *  organization can never pick up data left behind by an older one with the same id. */
type SavedWorkspace = Workspace & { __v?: number; __t?: string };

function persist(tenantId: string) {
  if (isLiveMode()) return;
  scheduleSave(`ws.${tenantId}`, () => ({ ...useWorkspaces.getState().byTenant[tenantId], __v: DATA_VERSION, __t: tenantById(tenantId)?.createdAt }));
}

function loadSaved(tenantId: string): Workspace | null {
  const saved = loadJSON<SavedWorkspace>(`ws.${tenantId}`);
  if (!saved || saved.tenantId !== tenantId || !Array.isArray(saved.employees)) return null;
  if (saved.__v !== DATA_VERSION || saved.__t !== tenantById(tenantId)?.createdAt) return null;
  const { __v: _v, __t: _t, ...ws } = saved;
  void _v;
  void _t;
  // Device statuses before contract C1 (WIPE_PENDING / WIPED) become REVOKED + the wipe flag.
  for (const d of (ws as Workspace).devices ?? []) {
    const legacy = d.status as string;
    if (legacy === 'WIPE_PENDING') Object.assign(d, { status: 'REVOKED', wipeRequested: true });
    else if (legacy === 'WIPED') Object.assign(d, { status: 'REVOKED', wipeRequested: false, wipedAt: d.wipedAt ?? d.lastSeenAt });
  }
  // Hand-built territories saved before map positions were guessed all sat on the root's point.
  if (tenantById(tenantId)?.workspaceProfile === 'EMPTY' && respreadInheritedCenters(ws as Workspace)) repaired.add(tenantId);
  return ws as Workspace;
}

/** Generated workspaces are deterministic, so only changed workspaces are written to storage. */
function commit(tenantId: string, ws: Workspace, save = true) {
  pending.delete(tenantId);
  useWorkspaces.setState((s) => ({ byTenant: { ...s.byTenant, [tenantId]: ws } }));
  if (save || repaired.delete(tenantId)) persist(tenantId);
}

function loadOrGenerate(tenantId: string): Workspace {
  const saved = loadSaved(tenantId);
  if (saved) return saved;
  const tenant = tenantById(tenantId);
  if (!tenant) throw new Error(`Unknown tenant ${tenantId}`);
  const profile = tenant.workspaceProfile ?? (tenant.blueprintCode ? 'MEDIUM' : 'EMPTY');
  const ws = generateWorkspace(tenant, profile, usePlatform.getState().blueprints);
  if (tenant.workspaceProfile !== profile || tenant.configVersion !== ws.configVersion) {
    // Defer the platform write: this can run while a component renders.
    queueMicrotask(() =>
      mutatePlatform((d) => {
        const t = d.tenants.find((x) => x.id === tenantId);
        if (t) {
          t.workspaceProfile = profile;
          t.configVersion = ws.configVersion;
        }
      }),
    );
  }
  return ws;
}

let placeholder: Workspace | null = null;
/** Empty, never-stored workspace used while no organization exists (clean start). Writes to it are blocked. */
function placeholderWorkspace(): Workspace {
  if (!placeholder) placeholder = generateWorkspace({ ...NO_TENANT, createdAt: nowISO() }, 'EMPTY', usePlatform.getState().blueprints);
  return placeholder;
}

/** Workspace for a tenant, generating (deterministically) on first access. Safe to call during render. */
export function getWs(tenantId: string = useSession.getState().tenantId): Workspace {
  // Live mode: the signed-in organization's empty frame — never sample data, never stored.
  if (isLiveMode()) {
    const lt = liveTenantById(tenantId);
    return lt ? liveWorkspace(lt) : placeholderWorkspace();
  }
  const live = useWorkspaces.getState().byTenant[tenantId];
  if (live) return live;
  if (!tenantById(tenantId)) return placeholderWorkspace();
  let p = pending.get(tenantId);
  if (!p) {
    p = loadOrGenerate(tenantId);
    pending.set(tenantId, p);
    const ws = p;
    queueMicrotask(() => {
      if (pending.get(tenantId) === ws) commit(tenantId, ws, false);
    });
  }
  return p;
}

export function ensureWorkspace(tenantId: string): Workspace {
  if (!tenantById(tenantId)) return placeholderWorkspace();
  const ws = getWs(tenantId);
  if (pending.get(tenantId) === ws) commit(tenantId, ws, false);
  return ws;
}

export function hasWorkspace(tenantId: string): boolean {
  return Boolean(useWorkspaces.getState().byTenant[tenantId] || pending.get(tenantId) || loadSaved(tenantId));
}

/** Reactive workspace of a tenant (default: the session's tenant). */
export function useWorkspace(tenantId?: string): Workspace {
  const sessionTenant = useSession((s) => s.tenantId);
  const id = tenantId ?? sessionTenant;
  const ws = useWorkspaces((s) => s.byTenant[id]);
  const live = useLiveTenant((s) => (isLiveMode() && s.tenant?.id === id ? s.tenant : null));
  useLiveTenant((s) => s.user);
  const out = isLiveMode() ? (live ? liveWorkspace(live) : getWs(id)) : (ws ?? getWs(id));
  // Review M3: "today" of effective dates and quotas is the organization's calendar day (idempotent module setting).
  setOrgTimeZone(out.localization?.timezone);
  setOrgCurrency(out.localization?.currency);
  return out;
}

/** Why writes to this tenant are blocked right now (null = writable). */
export function writeBlockReason(tenantId: string): string | null {
  // Live mode: the server decides (suspended / read-only answers come back as errors on each write).
  if (isLiveMode()) return null;
  const s = useSession.getState();
  if (s.support && s.support.tenantId === tenantId && new Date(s.support.expiresAt) > now()) {
    return 'Read-only support access — changes are disabled for Sumago support sessions.';
  }
  const t = tenantById(tenantId);
  if (!t) return 'Tenant not found.';
  if (t.status === 'SUSPENDED') return 'This tenant is suspended. The workspace is read-only until Super Admin reactivates it.';
  if (t.status === 'ARCHIVED') return 'This tenant is archived. Data is retained read-only.';
  if (t.status === 'EXPIRED') return 'The subscription has expired. The workspace is read-only until it is renewed.';
  return null;
}

export function useWriteBlock(tenantId?: string): string | null {
  const sessionTenant = useSession((s) => s.tenantId);
  const support = useSession((s) => s.support);
  const id = tenantId ?? sessionTenant;
  const status = usePlatform((s) => s.tenants.find((t) => t.id === id)?.status);
  void support;
  void status;
  return writeBlockReason(id);
}

export interface WsAuditInput {
  module: string;
  action: string;
  target: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

export interface MutateOptions {
  tenantId?: string;
  /** Append an immutable audit entry. */
  audit?: WsAuditInput;
  /** Metadata change: bumps config_version and stores a snapshot (PRD §3.1). */
  config?: { area: ConfigArea; summary: string };
  /** Override the actor (e.g. a Super Admin acting on a tenant, or the mobile app). */
  actor?: { id: string; name: string; type?: AuditEntry['actorType']; deviceId?: string };
  /** Skip the read-only guard (system jobs such as SLA checks on read-only demo data are still blocked by default). */
  force?: boolean;
  /** Suppress the error toast when blocked or failed. */
  quiet?: boolean;
}

export function currentActor(ws: Workspace, override?: MutateOptions['actor']) {
  if (override) return { id: override.id, name: override.name, type: override.type ?? 'TENANT_USER', deviceId: override.deviceId ?? 'WEB-BROWSER' };
  const s = useSession.getState();
  const e = ws.employees.find((x) => x.id === s.userId);
  return { id: e?.id ?? 'system', name: e?.fullName ?? 'System', type: 'TENANT_USER' as const, deviceId: 'WEB-BROWSER' };
}

/**
 * The one write path into a tenant workspace. Runs the recipe on an immer draft; any Error thrown by
 * engine rules (quota exceeded, invalid transition…) aborts the change and is shown as a toast.
 * Returns true when the change was applied.
 */
export function mutateWs(recipe: (ws: Draft<Workspace>) => void, opts: MutateOptions = {}): boolean {
  const tenantId = opts.tenantId ?? useSession.getState().tenantId;
  const block = opts.force ? null : writeBlockReason(tenantId);
  if (block) {
    if (!opts.quiet) toast.warning('Read-only', block);
    return false;
  }
  const base = getWs(tenantId);
  const actor = currentActor(base, opts.actor);
  let next: Workspace;
  try {
    next = produce(base, (d) => {
      recipe(d);
      if (opts.config) recordVersion(d as Workspace, opts.config.area, opts.config.summary, actor.name);
      if (opts.audit) {
        const entry: AuditEntry = {
          id: uid('aud'),
          at: nowISO(),
          actorId: actor.id,
          actorName: actor.name,
          actorType: actor.type,
          tenantId,
          module: opts.audit.module,
          action: opts.audit.action,
          target: opts.audit.target,
          before: opts.audit.before,
          after: opts.audit.after,
          reason: opts.audit.reason,
          ip: '49.36.112.40',
          deviceId: actor.deviceId,
        };
        d.audit.unshift(entry as Draft<AuditEntry>);
        if (d.audit.length > 1500) d.audit.length = 1500;
      }
    });
  } catch (err) {
    if (!opts.quiet) toast.error('Not allowed', err instanceof Error ? err.message : String(err));
    return false;
  }
  commit(tenantId, next);
  if (opts.config && tenantById(tenantId)?.configVersion !== next.configVersion) {
    mutatePlatform((d) => {
      const t = d.tenants.find((x) => x.id === tenantId);
      if (t) {
        t.configVersion = next.configVersion;
        t.updatedAt = nowISO();
      }
    });
  }
  return true;
}

/** Replace a tenant workspace wholesale (e.g. Super Admin applies a blueprint to a blank tenant). */
export function replaceWorkspace(tenantId: string, ws: Workspace) {
  commit(tenantId, ws);
}

export function dropWorkspace(tenantId: string) {
  pending.delete(tenantId);
  useWorkspaces.setState((s) => {
    const byTenant = { ...s.byTenant };
    delete byTenant[tenantId];
    return { byTenant };
  });
}

// Dev only: a changed store module must not run side by side with the old one — reload the page instead.
if (import.meta.hot) import.meta.hot.accept(() => window.location.reload());
