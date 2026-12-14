/**
 * Platform (Super Admin) state: tenants, plans, blueprints, platform users, global audit,
 * app versions, banners, support sessions and system settings. Persisted locally for the demo.
 */
import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { AuditEntry, Tenant } from '@/types';
import { planById } from '@/data/plans';
import { seedPlatform, type DataMode, type PlatformData } from '@/data/seed/platform';
import { nowISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { DEFAULT_BRAND, DEFAULT_BRAND_SECONDARY } from '@/lib/theme';
import { toast } from './toast';
import { clearAllDemoData, loadJSON, saveJSON, scheduleSave } from './persist';
import { useSession } from './session';

/** Bump when the shape of seeded data changes so stale local copies are replaced. */
export const DATA_VERSION = 6;

export type { DataMode };

/** How this browser's demo data was started: CLEAN (empty, the default) or SAMPLE (ready-made organizations). */
export function dataMode(): DataMode {
  return loadJSON<{ v: number; mode?: DataMode }>('meta')?.mode ?? 'CLEAN';
}

function boot(): PlatformData {
  const meta = loadJSON<{ v: number; mode?: DataMode }>('meta');
  const mode: DataMode = meta?.mode ?? 'CLEAN';
  const fresh = () => {
    const data = seedPlatform(mode);
    saveJSON('platform', { ...data, __v: DATA_VERSION });
    return data;
  };
  if (meta?.v === DATA_VERSION) {
    // Only trust a copy written by this data version (an older copy of the app — e.g. a tab left open
    // during an update — must never be able to put stale data back under the new version).
    const saved = loadJSON<PlatformData & { __v?: number }>('platform');
    if (saved && saved.__v === DATA_VERSION && Array.isArray(saved.tenants)) {
      const { __v: _v, ...data } = saved;
      void _v;
      return data;
    }
    if (!saved) return fresh(); // first start after "Clear all data" / "Load sample data"
  }
  // Data version changed, or a stale copy was found: drop everything stored and start over.
  clearAllDemoData();
  saveJSON('meta', { v: DATA_VERSION, mode });
  return fresh();
}

export const usePlatform = create<PlatformData>(() => boot());

usePlatform.subscribe(() => scheduleSave('platform', () => ({ ...usePlatform.getState(), __v: DATA_VERSION })));

// Dev only: a changed store module must not run side by side with the old one — reload the page instead.
if (import.meta.hot) import.meta.hot.accept(() => window.location.reload());

export function platformActor() {
  const s = useSession.getState();
  const u = usePlatform.getState().platformUsers.find((p) => p.id === s.platformUserId);
  return { id: u?.id ?? 'pu_1', name: u ? `${u.name} (${u.role})` : 'Platform Admin' };
}

export interface PlatformAuditInput {
  module: string;
  action: string;
  target: string;
  tenantId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

/** Immutable mutation of platform data with an optional append-only audit entry. */
export function mutatePlatform(recipe: (d: Draft<PlatformData>) => void, audit?: PlatformAuditInput): boolean {
  try {
    const next = produce(usePlatform.getState(), (d) => {
      recipe(d);
      if (audit) {
        const actor = platformActor();
        const entry: AuditEntry = {
          id: uid('paud'),
          at: nowISO(),
          actorId: actor.id,
          actorName: actor.name,
          actorType: 'PLATFORM',
          tenantId: audit.tenantId,
          module: audit.module,
          action: audit.action,
          target: audit.target,
          before: audit.before,
          after: audit.after,
          reason: audit.reason,
          ip: '10.20.4.18',
          deviceId: 'PLATFORM-CONSOLE',
        };
        d.audit.unshift(entry as Draft<AuditEntry>);
        if (d.audit.length > 800) d.audit.length = 800;
      }
    });
    usePlatform.setState(next, true);
    return true;
  } catch (err) {
    toast.error('Action blocked', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export const tenantById = (id: string | null | undefined) => usePlatform.getState().tenants.find((t) => t.id === id);
export const useTenantById = (id: string | null | undefined) => usePlatform((s) => s.tenants.find((t) => t.id === id));

/**
 * Stand-in used only while no organization exists yet (clean start). Tenant portals are gated by
 * RequireTenant, so this never appears as a real organization; it just keeps shared hooks safe.
 */
export const NO_TENANT: Tenant = {
  id: '',
  code: '',
  name: 'No organization yet',
  legalName: '',
  blueprintCode: null,
  industry: '—',
  country: 'India',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  status: 'ACTIVE',
  planId: 'GROWTH',
  billingCycle: 'MONTHLY',
  subscriptionStart: '',
  subscriptionEnd: '',
  addOns: [],
  enabledModules: [],
  maxHierarchyLevels: 4,
  quotas: [],
  limits: { ...planById('GROWTH').defaults },
  usage: { activeUsers: 0, storageGb: 0, apiCalls: 0, webhookCalls: 0 },
  configVersion: 0,
  branding: { appName: 'Sumago Beatplan', logoText: 'SB', primary: DEFAULT_BRAND, secondary: DEFAULT_BRAND_SECONDARY, loginTagline: '' },
  orgAdmin: { name: 'No organization', email: '', mobile: '', invitedAt: '', accepted: false },
  createdAt: '',
  updatedAt: '',
  statusHistory: [],
  payments: [],
  workspaceProfile: 'EMPTY',
};
