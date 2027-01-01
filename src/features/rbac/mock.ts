/**
 * In-browser mock of the Phase 4 contract (PHASE4_CONTRACT.md) for VITE_API_MODE=mock: permission catalogue, roles
 * with the channel-confirmation state machine, templates, access matrix, multiple roles per user, data scope on the
 * user list, policies (Organization → Role → Employee) with the effective policy and its sources, and navigation.
 *
 * Shapes, status codes, error codes and `details` follow the backend as built (PHASE4_CONTRACT §11); catalogue,
 * templates, navigation and policy fields are the backend seed (src/api/generated/rbac-seed.ts, `npm run gen:api`).
 *
 * State per organization is kept in localStorage (`mockRbac`). Every organization has the server's three system roles
 * (ORG_ADMIN — Web + Mobile since fix round 2 (66 keys), MANAGER — Web + Mobile, FIELD_EMPLOYEE — Mobile only; keys of the backend role templates). A
 * sample organization (sample workspace) is seeded lazily from its workspace: its system "Org Admin" role becomes
 * ORG_ADMIN with the template's keys, its custom roles keep their permissions (mock migration rule, DECISIONS: each is
 * confirmed on the channel it had before Phase 4 — org portal ⇒ WEB, manager portal ⇒ WEB + MOBILE, otherwise MOBILE —
 * and starts in RECONFIRMATION_REQUIRED when its permissions now calculate to another channel).
 *
 * After every write the grants are mirrored into the sample workspace (role permissions / active flag, employee
 * roles, policy overrides) so the sample-data screens that still read the workspace agree with the API.
 */
import { bumpPersonaPermissions, setPersonaPermissions } from '@/lib/personaPerms';
import { holdsKey } from '@/lib/permKey';
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace, mutateWs } from '@/store/workspaces';
import { directManager } from '@/lib/hierarchy';
import { DEFAULT_POLICIES } from '@/lib/policy';
import { uuid } from '@/lib/utils';
import type { Role as WsRole, Workspace } from '@/types';
import { setMockAuthzProvider, type MockAuthz } from '@/auth/mock/mockAuth';
import { EXPORT_MAX_ROWS } from '@/features/platform/schemas';
import { mockAssertUserLimit, mockEnabledModules, mockLimit, mockTenantUsers, mockUpdateTenantUser, setMockRoleGrantCheck, setMockRoleKeyCheck, toCsv } from '@/features/platform/mock';
import { ROLE_COLORS } from './shared';
import {
  OWN_GRANT,
  SCOPE_DEPTH_MAX,
  broadestGrant,
  grantOf,
  intersectGrants,
  isSubtreeScope,
  roleGrants,
  channelOf,
  grantedChannel,
  scopesOf,
  unionChannels,
  type DataScope,
  type LoginChannel,
  type PermissionChannel,
  type RoleChannel,
  type RoleStatus,
  type ScopeGrant,
} from './channel';
import { defaultPolicy, flattenPolicy, layerEnabled, mergePolicy, P4_POLICY_FIELDS, sectionsOf, unflattenPolicy, validatePolicy, type OverrideLayer } from './policy';
import {
  CATALOGUE_VERSION,
  NAV_SURFACES,
  PLATFORM_PERMISSION_KEYS,
  SEED_GROUPS,
  SEED_PERMISSIONS,
  SEED_POLICY_FIELDS,
  SEED_TEMPLATES,
  SURFACE_PORTAL_KEY,
  SYSTEM_ROLE_TEMPLATE_KEYS,
  seedNavigation,
  type NavSurface,
  type SeedNavItem,
  type SeedPermission,
} from './seed';
import type { PartialPolicy } from './schemas';
import { ROLE_MANAGE, roleGrantBlock, userManageBlock, type GrantBlock } from './grants';
import { orgDayOf } from '@/lib/time';

const POLICY_SECTIONS = sectionsOf(P4_POLICY_FIELDS);

const KEY = 'mockRbac';

interface MRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: RoleStatus;
  dataScope: DataScope;
  /** CR-002: depth limit of a subtree scope (null = whole subtree). */
  scopeMaxDepth: number | null;
  calculatedChannel: RoleChannel;
  confirmedChannel: RoleChannel | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  isSystem: boolean;
  templateKey: string | null;
  permissionKeys: string[];
  policyPriority: number;
  policy: PartialPolicy;
  policyVersion: number;
  version: number;
  everActive: boolean;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}

interface MUser {
  roleIds: string[];
  version: number;
  reportsToUserId: string | null;
  policy: PartialPolicy;
  policyVersion: number;
}

interface MHistory {
  id: string;
  roleId: string;
  version: number;
  action: string;
  reason: string | null;
  actorUserId: string | null;
  actorName: string | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
}

/** Tenant audit trail row (server AdminAuditRow). */
interface MAudit {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  channel: string | null;
  reason: string | null;
  ip: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  createdAt: string;
}

interface TState {
  /** Phase 6: tenant permission catalogue extension (generated `entity.<key>.*` permissions). */
  generated?: SeedPermission[];
  /** Generated keys of deactivated entities: kept on roles, granted to nobody, hidden from the catalogue. */
  inactiveGenerated?: string[];
  roles: MRole[];
  users: Record<string, MUser>;
  history: MHistory[];
  /** Newest first. Older persisted states have none (filled lazily). */
  audit?: MAudit[];
  orgPolicy: PartialPolicy;
  orgPolicyVersion: number;
  authzVersion: number;
}

interface MockRbacState {
  tenants: Record<string, TState>;
}

export interface RbacMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
  revokeTenantSessions?(tenantId: string, userId: string, keep: LoginChannel[]): number;
}

let state: MockRbacState = { tenants: {} };
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};
const nowIso = () => new Date().toISOString();
/** File names carry the organization's day (server 27be09c), not the UTC date. */
const todayOrg = () => orgDayOf();
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
/** 400 VALIDATION_FAILED with field issues `[{ path, message }]` (the server's shape). */
/** The server's PageQuery: 1..100, a larger value is a 400. */
function pageSizeOf(req: { query: URLSearchParams }): number {
  const n = Number(req.query.get('pageSize')) || 20;
  if (n > 100) throw err('VALIDATION_FAILED', 'Request validation failed', 400, [{ path: 'pageSize', message: 'Too big: expected number to be <=100' }]);
  return Math.max(1, n);
}

const invalid = (path: string, message: string) => err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message }]);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Test hook. */
export function mockRbacState(): MockRbacState {
  return state;
}

/* ---------------- catalogue ---------------- */
const PERMISSION_BY_KEY = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));
/** Platform catalogue + the organization's generated permissions (PHASE6_CONTRACT §2 `tenant_permissions`). */
function permOf(tenantId: string, key: string): SeedPermission | undefined {
  return PERMISSION_BY_KEY.get(key) ?? state.tenants[tenantId]?.generated?.find((p) => p.key === key);
}
const tenantPermissions = (tenantId: string): SeedPermission[] => {
  const off = new Set(state.tenants[tenantId]?.inactiveGenerated ?? []);
  return [...SEED_PERMISSIONS, ...(state.tenants[tenantId]?.generated ?? []).filter((p) => !off.has(p.key))];
};
/** Group of the generated permissions in GET /admin/permissions. */
export const GENERATED_GROUP = { key: 'records', labels: { en: 'Records (custom entities)', hi: 'रिकॉर्ड (कस्टम एंटिटी)', mr: 'नोंदी (सानुकूल घटक)' }, sortOrder: 1000 };

function selectableIn(tenantId: string): (key: string) => boolean {
  const modules = mockEnabledModules(tenantId);
  return (key: string) => {
    const p = permOf(tenantId, key);
    if (!p || p.channel === 'PLATFORM') return false;
    return !p.moduleKey || modules === null || modules.has(p.moduleKey);
  };
}

function calcChannel(tenantId: string, keys: string[]): RoleChannel {
  const sel = selectableIn(tenantId);
  return channelOf(keys.filter((k) => permOf(tenantId, k)).map((k) => ({ channel: permOf(tenantId, k)!.channel, selectable: sel(k) })));
}

function catalogueOf(tenantId: string) {
  const sel = selectableIn(tenantId);
  return {
    catalogueVersion: CATALOGUE_VERSION,
    groups: [...SEED_GROUPS, GENERATED_GROUP].filter((g) => tenantPermissions(tenantId).some((p) => p.groupKey === g.key && p.channel !== 'PLATFORM')).map((g) => ({
      key: g.key,
      labels: g.labels,
      sortOrder: g.sortOrder,
      permissions: tenantPermissions(tenantId).filter((p) => p.groupKey === g.key && p.channel !== 'PLATFORM').map((p) => ({
        key: p.key,
        labels: p.labels,
        descriptionLabels: {},
        channel: p.channel,
        sensitive: p.sensitive,
        moduleKey: p.moduleKey,
        selectable: sel(p.key),
        unavailableReason: sel(p.key) ? null : ('MODULE_NOT_ENABLED' as const),
      })),
    })),
  };
}

/* ---------------- seeding ---------------- */
const toKey = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'R_$1')
    .slice(0, 40) || 'ROLE';

function uniqueKey(roles: { key: string }[], base: string): string {
  let k = base;
  let i = 2;
  while (roles.some((r) => r.key === k)) k = `${base.slice(0, 36)}_${i++}`;
  return k;
}

const onlySections = (p: unknown): PartialPolicy => {
  const out: PartialPolicy = {};
  if (!p || typeof p !== 'object') return out;
  for (const s of POLICY_SECTIONS) {
    const v = (p as Record<string, unknown>)[s];
    if (v && typeof v === 'object' && Object.keys(v).length) out[s] = { ...(v as Record<string, unknown>) };
  }
  return out;
};

/** Phase 2/3 login channel of a workspace role (the old portal rule). */
function legacyChannel(perms: string[]): RoleChannel {
  if (perms.includes('portal.org.access')) return 'WEB';
  if (perms.includes('portal.manager.access')) return 'BOTH';
  return 'MOBILE';
}

function workspaceOf(tenantId: string): Workspace | null {
  const sample = usePlatform.getState().tenants.find((t) => t.id === tenantId);
  if (!sample?.workspaceProfile) return null;
  return ensureWorkspace(tenantId);
}

function newRole(tenantId: string, input: Partial<MRole> & Pick<MRole, 'key' | 'name' | 'dataScope' | 'permissionKeys'>): MRole {
  const calculatedChannel = calcChannel(tenantId, input.permissionKeys);
  const at = nowIso();
  return {
    id: input.id ?? uuid(),
    description: null,
    status: input.permissionKeys.length ? 'PENDING_CHANNEL_CONFIRMATION' : 'DRAFT',
    scopeMaxDepth: null,
    confirmedChannel: null,
    confirmedAt: null,
    confirmedBy: null,
    isSystem: false,
    templateKey: null,
    policyPriority: 0,
    policy: {},
    policyVersion: 0,
    version: 1,
    everActive: false,
    deleted: false,
    createdAt: at,
    updatedAt: at,
    ...input,
    calculatedChannel,
  };
}

/** Older persisted roles have no depth. */
const depthOf = (r: MRole) => grantOf(r.dataScope, r.scopeMaxDepth ?? null).maxDepth;

/** One of the server's system roles (backend role template keys; ACTIVE, confirmed on the calculated channel). */
function systemRole(tenantId: string, templateKey: string, id?: string, name?: string): MRole {
  const tpl = SEED_TEMPLATES.find((x) => x.key === templateKey)!;
  const keys = [...new Set(tpl.permissionKeys.filter(selectableIn(tenantId)))].sort();
  const calc = calcChannel(tenantId, keys);
  return {
    ...newRole(tenantId, { ...(id ? { id } : {}), key: templateKey, name: name ?? tpl.labels.en, dataScope: tpl.dataScope as DataScope, scopeMaxDepth: tpl.scopeMaxDepth, permissionKeys: keys }),
    description: tpl.descriptionLabels.en,
    status: 'ACTIVE',
    confirmedChannel: calc,
    confirmedAt: nowIso(),
    confirmedBy: null,
    isSystem: true,
    templateKey,
    everActive: true,
  };
}

/**
 * Catalogue renames of the server (PHASE8_CONTRACT §11.0: the Phase 4 `bpl.plan.*` keys became the Phase 8 planning
 * keys), applied to the sample organization's prototype roles when they are seeded.
 */
const LEGACY_RENAMES: Record<string, string[]> = {
  'bpl.plan.view': ['plan.record.view'],
  'bpl.plan.create': ['plan.record.create', 'plan.record.edit', 'plan.template.manage'],
  'bpl.plan.submit': ['plan.record.submit', 'plan.change.request'],
  'bpl.plan.approve': ['plan.record.approve', 'plan.change.approve'],
  'bpl.plan.reassign': ['exception.record.action'],
};

function seedTenant(tenantId: string): TState {
  const t: TState = { roles: [], users: {}, history: [], orgPolicy: {}, orgPolicyVersion: 1, authzVersion: 1 };
  const ws = workspaceOf(tenantId);
  if (ws) {
    ws.roles.forEach((r, i) => {
      if (r.isSystem) {
        // The sample's system role is the server's ORG_ADMIN (template keys); the name stays for the sample.
        t.roles.push({
          ...systemRole(tenantId, 'ORG_ADMIN', r.id, r.name),
          policy: onlySections(r.policyOverride),
          policyVersion: Object.keys(onlySections(r.policyOverride)).length ? 1 : 0,
          createdAt: r.createdAt,
        });
        return;
      }
      const permissionKeys = [...new Set(r.permissions.flatMap((k) => LEGACY_RENAMES[k] ?? [k]).filter((k) => PERMISSION_BY_KEY.has(k) && PERMISSION_BY_KEY.get(k)!.channel !== 'PLATFORM'))].sort();
      const calc = calcChannel(tenantId, permissionKeys);
      const confirmed = legacyChannel(r.permissions);
      const status: RoleStatus = !r.isActive ? 'INACTIVE' : calc === 'NONE' ? 'DRAFT' : confirmed === calc ? 'ACTIVE' : 'RECONFIRMATION_REQUIRED';
      const policy = onlySections(r.policyOverride);
      t.roles.push({
        ...newRole(tenantId, { id: r.id, key: uniqueKey(t.roles, toKey(r.name)), name: r.name, dataScope: r.dataScope, permissionKeys }),
        description: r.description || null,
        status,
        confirmedChannel: confirmed,
        confirmedAt: r.createdAt,
        confirmedBy: null,
        isSystem: false,
        policyPriority: (ws.roles.length - i) * 10,
        policy,
        policyVersion: Object.keys(policy).length ? 1 : 0,
        everActive: true,
        createdAt: r.createdAt,
        updatedAt: r.createdAt,
      });
    });
    for (const key of SYSTEM_ROLE_TEMPLATE_KEYS) if (!t.roles.some((r) => r.key === key)) t.roles.push(systemRole(tenantId, key));
    for (const e of ws.employees) t.users[e.id] = seedUserFromWs(ws, t, e.id);
    // Organization policy = what the sample organization changed from the platform defaults.
    const defaults = flattenPolicy(defaultPolicy());
    const org = flattenPolicy(onlySections(ws.policies));
    t.orgPolicy = unflattenPolicy(Object.fromEntries(Object.entries(org).filter(([k, v]) => JSON.stringify(defaults[k]) !== JSON.stringify(v))));
    // Phase 11 §13.B1: the access migration writes the old default OUTCOME into every organization that existed before
    // and had no own value (the new default OUTCOME_OR_FORM_OR_TASK is for organizations created from now on).
    if (!('visit.productiveRule' in flattenPolicy(t.orgPolicy))) t.orgPolicy = unflattenPolicy({ ...(flattenPolicy(t.orgPolicy) as Record<string, unknown>), 'visit.productiveRule': 'OUTCOME' });
    // The sample organization's own audit trail (newest 200) as server rows.
    t.audit = [...ws.audit]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 200)
      .map((a) => ({
        id: uuid(),
        action: a.action,
        entity: a.module.toLowerCase(),
        entityId: null,
        actorUserId: a.actorType === 'TENANT_USER' ? a.actorId : null,
        actorName: a.actorType === 'SYSTEM' ? null : a.actorName,
        channel: null,
        reason: a.reason ?? null,
        ip: a.ip || null,
        before: a.before ?? null,
        after: a.after ?? null,
        metadata: { target: a.target },
        createdAt: a.at,
      }));
  } else {
    for (const key of SYSTEM_ROLE_TEMPLATE_KEYS) t.roles.push(systemRole(tenantId, key));
  }
  return t;
}

function seedUserFromWs(ws: Workspace, t: TState, userId: string): MUser {
  const e = ws.employees.find((x) => x.id === userId)!;
  return {
    roleIds: e.roleIds.filter((id) => t.roles.some((r) => r.id === id)),
    version: 1,
    reportsToUserId: directManager(ws, e.id)?.id ?? null,
    policy: onlySections(e.policyOverride),
    policyVersion: Object.keys(onlySections(e.policyOverride)).length ? 1 : 0,
  };
}

function tenant(tenantId: string): TState {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = seedTenant(tenantId);
    save();
  }
  return state.tenants[tenantId];
}

/** The rbac record of a user (created lazily for users added after seeding); null = no such user. */
function userOf(tenantId: string, userId: string): MUser | null {
  const t = tenant(tenantId);
  if (t.users[userId]) return t.users[userId];
  const ws = workspaceOf(tenantId);
  if (ws?.employees.some((e) => e.id === userId)) {
    t.users[userId] = seedUserFromWs(ws, t, userId);
    save();
    return t.users[userId];
  }
  const row = mockTenantUsers(tenantId).find((u) => u.id === userId);
  if (!row) return null;
  t.users[userId] = {
    roleIds: row.roleKeys.map((k) => t.roles.find((r) => r.key === k && !r.deleted)?.id).filter((x): x is string => Boolean(x)),
    version: 1,
    reportsToUserId: null,
    policy: {},
    policyVersion: 0,
  };
  save();
  return t.users[userId];
}

/* ---------------- effective authorization ---------------- */
function liveRoles(t: TState) {
  return t.roles.filter((r) => !r.deleted);
}

function grantingRoles(tenantId: string, userId: string): MRole[] {
  const t = tenant(tenantId);
  const u = userOf(tenantId, userId);
  if (!u) return [];
  return u.roleIds.map((id) => t.roles.find((r) => r.id === id)).filter((r): r is MRole => Boolean(r && !r.deleted && roleGrants(r.status)));
}

/**
 * Keys a later phase grants to role templates before the vendored seed (`npm run gen:api`) carries them — e.g. the
 * Phase 8 planning keys of PHASE8_CONTRACT §7. Applied per role by its template key, only for keys the vendored
 * catalogue does not know yet (once the seed carries a key, the seed's templates and the role's own keys decide).
 */
const interimGrants: Record<string, string[]> = {};
export function addMockTemplateGrants(grants: Record<string, readonly string[]>) {
  for (const [tpl, keys] of Object.entries(grants)) interimGrants[tpl] = [...new Set([...(interimGrants[tpl] ?? []), ...keys])];
  bumpPersonaPermissions();
}
/** Interim keys implied by a key the role already holds (roles without a template, e.g. the sample organization's). */
const impliedGrants: Record<string, string[]> = {};
export function addMockImpliedGrants(grants: Record<string, readonly string[]>) {
  for (const [held, keys] of Object.entries(grants)) impliedGrants[held] = [...new Set([...(impliedGrants[held] ?? []), ...keys])];
  bumpPersonaPermissions();
}
const SEED_KEYS = new Set(SEED_PERMISSIONS.map((p) => p.key));
const withInterim = (r: MRole): MRole => {
  const interim = (interimGrants[r.templateKey ?? r.key] ?? []).filter((k) => !SEED_KEYS.has(k));
  // Implied keys only for roles without a template (the sample organization's): the template roles follow the seed.
  const implied = r.templateKey || r.isSystem ? [] : r.permissionKeys.flatMap((k) => impliedGrants[k] ?? []).filter((k) => SEED_KEYS.has(k));
  const extra = [...new Set([...interim, ...implied])].filter((k) => !r.permissionKeys.includes(k));
  return extra.length ? { ...r, permissionKeys: [...r.permissionKeys, ...extra] } : r;
};

export function authzOf(tenantId: string, userId: string): MockAuthz & { scopesByPermission: Record<string, { dataScope: string; maxDepth: number | null }> } {
  const t = tenant(tenantId);
  const roles = grantingRoles(tenantId, userId).map(withInterim);
  const off = new Set(t.inactiveGenerated ?? []);
  const permissions = [...new Set(roles.flatMap((r) => r.permissionKeys))].filter((k) => !off.has(k)).sort();
  // CR-006: per permission the broadest scope among the granting roles holding it.
  const scopes = scopesOf(roles.map((r) => ({ permissionKeys: r.permissionKeys, dataScope: r.dataScope, scopeMaxDepth: depthOf(r) })));
  return {
    permissions,
    // Granted channel = confirmed ∩ calculated now (narrowing applies at once, widening waits for confirmation).
    channels: unionChannels(roles.map((r) => grantedChannel(r.confirmedChannel, calcChannel(tenantId, r.permissionKeys)))),
    dataScope: (broadestGrant(roles.map((r) => grantOf(r.dataScope, depthOf(r)))) ?? OWN_GRANT).dataScope,
    roles: roles.map((r) => ({ key: r.key, name: r.name, dataScope: r.dataScope, scopeMaxDepth: depthOf(r) })),
    authzVersion: t.authzVersion,
    scopesByPermission: Object.fromEntries(
      Object.keys(scopes)
        .sort()
        .map((k) => [k, { dataScope: scopes[k].dataScope, maxDepth: scopes[k].maxDepth }]),
    ),
  };
}

/** The actor's grants for an action that needs `all` of the keys: a record must be inside every one (server grantsFor). */
function grantsFor(tenantId: string, actorId: string, keys: readonly string[]): ScopeGrant[] {
  const per = authzOf(tenantId, actorId).scopesByPermission;
  return keys.length ? intersectGrants(keys.map((k) => per[k] ?? OWN_GRANT)) : [OWN_GRANT];
}

/* ---------------- Phase 5 hooks (installed by the hierarchy mock) ---------------- */
/**
 * PHASE5_CONTRACT §4: subtree scopes come from the hierarchy tree (closure of the actor's assignments valid today,
 * limited by the depth). The hierarchy mock installs this; without it (unit tests of this mock alone) the interim
 * `reportsToUserId` walk below answers.
 */
export type MockSubtreeProvider = (tenantId: string, actorId: string, scope: 'REPORTING_SUBTREE' | 'TERRITORY_SUBTREE', maxDepth: number | null) => Set<string>;
let subtreeProvider: MockSubtreeProvider | null = null;
/** §3: once the tree exists `reportsToUserId` is derived from primary assignments and no longer writable. */
let reportsToDerived = false;
/** Phase 5 review fix: reactivation is refused (409 QUOTA_EXCEEDED) when the person's placements would break a quota. */
let reactivationCheck: ((tenantId: string, userId: string) => void) | null = null;
export function setMockHierarchyHooks(hooks: { subtree: MockSubtreeProvider; reactivate?: (tenantId: string, userId: string) => void } | null) {
  subtreeProvider = hooks?.subtree ?? null;
  reactivationCheck = hooks?.reactivate ?? null;
  reportsToDerived = Boolean(hooks);
}
/** Phase 5: keep the derived reporting line in sync with the tree (the hierarchy mock calls this after each write). */
export function mockSyncReportsTo(tenantId: string, lines: Map<string, string | null>) {
  let changed = false;
  for (const [userId, managerId] of lines) {
    const u = userOf(tenantId, userId);
    if (u && u.reportsToUserId !== managerId) {
      u.reportsToUserId = managerId;
      changed = true;
    }
  }
  if (changed) save();
}
/** Phase 5: a structural hierarchy write bumps `authz_version` (scopes changed); affected users' versions too. */
export function mockBumpAuthz(tenantId: string, userIds: Iterable<string> = []) {
  const t = tenant(tenantId);
  t.authzVersion++;
  for (const id of userIds) if (t.users[id]) t.users[id].version++;
  save();
}
/**
 * E2E hook (dev only, through window.__bp): the role editor's effect without its screens — adds keys to every granting
 * role of the user (as a role edit would) and bumps authorization.
 */
export function mockGrantToUserRoles(tenantId: string, userId: string, keys: string[]) {
  const t = tenant(tenantId);
  const ids = new Set(grantingRoles(tenantId, userId).map((r) => r.id));
  for (const r of t.roles.filter((x) => ids.has(x.id))) {
    r.permissionKeys = [...new Set([...r.permissionKeys, ...keys])].sort();
    r.calculatedChannel = calcChannel(tenantId, r.permissionKeys);
    r.version++;
  }
  mockBumpAuthz(tenantId, Object.keys(t.users));
}
/** Phase 5: the granting roles of a user (names for assignment rows / unplaced list) and the organization's live roles. */
export function mockRolesOf(tenantId: string, userId: string): { id: string; key: string; name: string }[] {
  return grantingRoles(tenantId, userId).map((r) => ({ id: r.id, key: r.key, name: r.name }));
}
export function mockLiveRoles(tenantId: string): { id: string; key: string; name: string }[] {
  return liveRoles(tenant(tenantId)).map((r) => ({ id: r.id, key: r.key, name: r.name }));
}

/** Users the actor may see for `permission` (§5 / CR-006; from the tree once Phase 5 is installed, else `reportsToUserId`). */
function visibleUserIds(tenantId: string, actorId: string, permission: string | readonly string[] = 'employee.record.view'): Set<string> | 'ALL' {
  // Every grant must hold (server intersectGrants): the reporting line AND the territory when both are needed.
  const sets = grantsFor(tenantId, actorId, typeof permission === 'string' ? [permission] : permission)
    .map((g) => visibleFor(tenantId, actorId, g))
    .filter((v): v is Set<string> => v !== 'ALL');
  if (!sets.length) return 'ALL';
  const [first, ...rest] = sets;
  return new Set([...first!].filter((id) => rest.every((v) => v.has(id))));
}

/** Users inside one grant of the actor. */
function visibleFor(tenantId: string, actorId: string, g: ScopeGrant): Set<string> | 'ALL' {
  if (g.dataScope === 'ORG') return 'ALL';
  const out = new Set([actorId]);
  if (!isSubtreeScope(g.dataScope)) return out;
  if (subtreeProvider) {
    for (const id of subtreeProvider(tenantId, actorId, g.dataScope as 'REPORTING_SUBTREE' | 'TERRITORY_SUBTREE', g.maxDepth)) out.add(id);
    return out;
  }
  const all = allUserIds(tenantId);
  let frontier = new Set([actorId]);
  for (let depth = 1; frontier.size && (g.maxDepth === null || depth <= g.maxDepth); depth++) {
    const next = new Set<string>();
    for (const id of all) {
      if (out.has(id)) continue;
      const boss = userOf(tenantId, id)?.reportsToUserId;
      if (boss && frontier.has(boss)) next.add(id);
    }
    next.forEach((id) => out.add(id));
    frontier = next;
  }
  return out;
}

function allUserIds(tenantId: string): string[] {
  return mockTenantUsers(tenantId).map((u) => u.id);
}

/* ---------------- last role manager / self-lockout (server keepRoleManagers) ---------------- */
function roleManagerState(tenantId: string, actorId: string, deactivated?: string) {
  let total = 0;
  let actorHolds = false;
  for (const u of mockTenantUsers(tenantId)) {
    if (u.status !== 'ACTIVE' || u.id === deactivated) continue;
    if (!grantingRoles(tenantId, u.id).some((r) => r.permissionKeys.includes(ROLE_MANAGE))) continue;
    total++;
    if (u.id === actorId) actorHolds = true;
  }
  return { total, actorHolds };
}

/**
 * Runs `change` and re-counts: the actor losing role.record.manage → 409 SELF_LOCKOUT; nobody ACTIVE left holding it →
 * 409 LAST_ROLE_MANAGER. Nothing is written then (the tenant state is restored).
 */
function keepRoleManagers<T>(tenantId: string, actorId: string, change: () => T, opts: { deactivates?: string } = {}): T {
  const before = roleManagerState(tenantId, actorId);
  const snapshot = JSON.stringify(state.tenants[tenantId]);
  const out = change();
  const after = roleManagerState(tenantId, actorId, opts.deactivates);
  const reason = before.actorHolds && !after.actorHolds ? 'SELF_LOCKOUT' : before.total > 0 && after.total === 0 ? 'LAST_ROLE_MANAGER' : null;
  if (reason) {
    state.tenants[tenantId] = JSON.parse(snapshot) as TState;
    throw err(
      'CONFLICT',
      reason === 'SELF_LOCKOUT' ? 'This change would remove your own access to manage roles' : 'This change would leave the organization without anyone who can manage roles',
      409,
      { reason, permission: ROLE_MANAGE },
    );
  }
  return out;
}

/** 403 of a grant / manage rule, with the server's details. */
function grantError(b: GrantBlock, target: 'role' | 'user'): ApiError {
  if (b.reason === 'PERMISSION')
    return err('FORBIDDEN', target === 'role' ? 'You cannot give a role with permissions you do not have' : 'You cannot change a user who has permissions you do not have', 403, {
      permission: b.permission,
    });
  if (b.reason === 'OWN_ROLES') return err('FORBIDDEN', 'You cannot change your own roles', 403, { reason: 'OWN_ROLES', permission: ROLE_MANAGE });
  // server `escalation` (DATA_SCOPE_RULES §4): the given scope and the caller's own one
  return err('FORBIDDEN', target === 'role' ? 'You cannot give a role that is not inside your own scope' : 'You cannot change a user who is not inside your own scope', 403, {
    reason: 'SCOPE_ESCALATION',
    scopedPermission: b.scopedPermission,
    dataScope: b.dataScope,
    scopeMaxDepth: b.scopeMaxDepth ?? null,
    ownDataScope: b.ownDataScope ?? null,
    ownScopeMaxDepth: b.ownScopeMaxDepth ?? null,
    permission: ROLE_MANAGE,
  });
}

/* ---------------- mirror into the sample workspace ---------------- */
function mirror(tenantId: string) {
  const ws = workspaceOf(tenantId);
  if (!ws) return;
  const t = tenant(tenantId);
  mutateWs(
    (d) => {
      for (const r of t.roles) {
        const i = d.roles.findIndex((x) => x.id === r.id);
        if (r.deleted) {
          if (i >= 0) d.roles.splice(i, 1);
          continue;
        }
        const extra = i >= 0 ? d.roles[i].permissions.filter((k) => !permOf(tenantId, k)) : [];
        const next: Partial<WsRole> = {
          name: r.name,
          description: r.description ?? '',
          dataScope: r.dataScope,
          permissions: [...r.permissionKeys, ...extra],
          isActive: roleGrants(r.status),
          policyOverride: r.policy as WsRole['policyOverride'],
        };
        if (i >= 0) Object.assign(d.roles[i], next);
        else
          d.roles.push({
            id: r.id,
            isSystem: r.isSystem,
            color: ROLE_COLORS[d.roles.length % ROLE_COLORS.length],
            createdAt: r.createdAt,
            ...(next as Omit<WsRole, 'id' | 'isSystem' | 'color' | 'createdAt'>),
          });
      }
      for (const [id, u] of Object.entries(t.users)) {
        const e = d.employees.find((x) => x.id === id);
        if (!e) continue;
        e.roleIds = [...u.roleIds];
        e.policyOverride = u.policy as typeof e.policyOverride;
      }
      const eff = mergePolicy({ defaults: defaultPolicy(), org: t.orgPolicy, roles: [], user: null }).effective;
      for (const s of POLICY_SECTIONS) (d.policies as unknown as Record<string, unknown>)[s] = { ...(DEFAULT_POLICIES as unknown as Record<string, object>)[s], ...eff[s] };
    },
    { tenantId, force: true, quiet: true },
  );
}

/* ---------------- DTOs ---------------- */
function holders(tenantId: string, roleId: string): string[] {
  const t = tenant(tenantId);
  for (const id of allUserIds(tenantId)) userOf(tenantId, id);
  return Object.entries(t.users)
    .filter(([, u]) => u.roleIds.includes(roleId))
    .map(([id]) => id);
}

function roleRow(tenantId: string, r: MRole) {
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    status: r.status,
    dataScope: r.dataScope,
    scopeMaxDepth: depthOf(r),
    calculatedChannel: r.calculatedChannel,
    confirmedChannel: r.confirmedChannel,
    channel: r.confirmedChannel ?? 'NONE',
    confirmedAt: r.confirmedAt,
    confirmedBy: r.confirmedBy,
    isSystem: r.isSystem,
    templateKey: r.templateKey,
    policyPriority: r.policyPriority,
    permissionCount: r.permissionKeys.length,
    userCount: holders(tenantId, r.id).length,
    overrideCount: Object.keys(flattenPolicy(r.policy)).length,
    version: r.version,
    updatedAt: r.updatedAt,
  };
}

function roleDetail(tenantId: string, r: MRole) {
  return { ...roleRow(tenantId, r), permissionKeys: [...r.permissionKeys].sort(), policyOverrides: r.policy };
}

/** History / audit snapshot (the server's roleView). */
function roleSnapshot(r: MRole) {
  return {
    key: r.key,
    name: r.name,
    description: r.description,
    status: r.status,
    dataScope: r.dataScope,
    scopeMaxDepth: depthOf(r),
    permissionKeys: [...r.permissionKeys].sort(),
    calculatedChannel: r.calculatedChannel,
    confirmedChannel: r.confirmedChannel,
    policyPriority: r.policyPriority,
    version: r.version,
  };
}

function userDetail(tenantId: string, userId: string) {
  const t = tenant(tenantId);
  const u = userOf(tenantId, userId)!;
  const row = mockTenantUsers(tenantId).find((x) => x.id === userId);
  const ws = workspaceOf(tenantId);
  const e = ws?.employees.find((x) => x.id === userId);
  const az = authzOf(tenantId, userId);
  const boss = u.reportsToUserId ? (mockTenantUsers(tenantId).find((x) => x.id === u.reportsToUserId)?.name ?? ws?.employees.find((x) => x.id === u.reportsToUserId)?.fullName ?? null) : null;
  return {
    id: userId,
    employeeCode: row?.employeeCode ?? e?.employeeCode ?? '',
    name: row?.name ?? e?.fullName ?? '',
    mobile: row?.mobile ?? e?.mobile ?? '',
    email: row?.email ?? e?.email ?? null,
    status: row?.status ?? (e?.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'),
    roleKeys: u.roleIds.map((id) => t.roles.find((r) => r.id === id && !r.deleted)?.key).filter(Boolean) as string[],
    level: row?.level ?? null,
    lastLoginAt: row?.lastLoginAt ?? null,
    createdAt: row?.createdAt ?? nowIso(),
    roles: u.roleIds
      .map((id) => t.roles.find((r) => r.id === id && !r.deleted))
      .filter((r): r is MRole => Boolean(r))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((r) => ({ id: r.id, key: r.key, name: r.name, status: r.status, confirmedChannel: r.confirmedChannel === 'NONE' ? null : r.confirmedChannel })),
    channels: az.channels,
    dataScope: az.dataScope,
    permissions: az.permissions,
    scopesByPermission: az.scopesByPermission,
    locationDisclosureAcceptedAt: null,
    reportsToUserId: u.reportsToUserId,
    reportsTo: u.reportsToUserId && boss ? { id: u.reportsToUserId, name: boss } : null,
    version: u.version,
  };
}

/* ---------------- install ---------------- */
const SCOPES: DataScope[] = ['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG'];

/* ---------------- Phase 6 hooks (studio mock) ---------------- */
/**
 * PHASE6_CONTRACT §2 / §11.3: publishing an entity adds its generated permissions to the organization's catalogue —
 * granted to NO role automatically (Org Admin included; the role editor grants them). `active: false` (entity
 * deactivated) keeps them on roles but marks them inactive (nobody holds them); `perms: null` removes them everywhere.
 * Bumps authorization like any role change.
 */
export function mockSetGeneratedPermissions(tenantId: string, entityKey: string, perms: SeedPermission[] | null, active = true) {
  const t = tenant(tenantId);
  const prefix = `entity.${entityKey}.`;
  const before = (t.generated ?? []).filter((p) => p.key.startsWith(prefix)).map((p) => p.key);
  t.generated = [...(t.generated ?? []).filter((p) => !p.key.startsWith(prefix)), ...(perms ?? [])];
  const keys = new Set((perms ?? []).map((p) => p.key));
  t.inactiveGenerated = [...(t.inactiveGenerated ?? []).filter((k) => !k.startsWith(prefix)), ...(active ? [] : [...keys])];
  const removed = before.filter((k) => !keys.has(k));
  for (const r of t.roles) {
    const next = r.permissionKeys.filter((k) => !removed.includes(k)).sort();
    if (next.join('|') !== r.permissionKeys.join('|')) {
      r.permissionKeys = next;
      r.calculatedChannel = calcChannel(tenantId, next);
    }
  }
  t.authzVersion++;
  for (const u of Object.values(t.users)) u.version++;
  save();
}
/** Phase 6 hook (studio mock): ACTIVE organization entities, for their generated Records navigation items. */
let entityNavSource: ((tenantId: string) => { key: string; pluralLabels: Record<string, string>; icon: string | null }[]) | null = null;
export function setMockEntityNavSource(fn: typeof entityNavSource) {
  entityNavSource = fn;
}
/**
 * Navigation rows a later phase adds before the vendored seed (`npm run gen:api`) carries them — e.g. the Phase 7
 * rows of PHASE7_CONTRACT §11.1. A row whose key is already in the seed is ignored (the seed wins).
 */
const extraNavRows: SeedNavItem[] = [];
export function addMockNavRows(rows: SeedNavItem[]) {
  for (const r of rows) if (!extraNavRows.some((x) => x.key === r.key && x.surface === r.surface)) extraNavRows.push(r);
}
const navRowsWithExtras = () => {
  const seed = seedNavigation();
  const keys = new Set(seed.map((i) => `${i.surface}:${i.key}`));
  return [...seed, ...extraNavRows.filter((r) => !keys.has(`${r.surface}:${r.key}`))];
};
/** beatplan_back NavigationService.entityRows: one item per active entity (WEB_ORG under org.records, MOBILE_DRAWER top level). */
function entityNavRows(tenantId: string, surface: NavSurface): SeedNavItem[] {
  if (!entityNavSource || (surface !== 'WEB_ORG' && surface !== 'MOBILE_DRAWER')) return [];
  const web = surface === 'WEB_ORG';
  return [...entityNavSource(tenantId)]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((e, i) => ({
      key: web ? `org-records-${e.key}` : `records-${e.key}`,
      surface,
      parentKey: web ? 'org.records' : null,
      labels: e.pluralLabels as unknown as SeedNavItem['labels'],
      icon: e.icon ?? 'Database',
      route: web ? `/org/records/${e.key}` : `records/${e.key}`,
      order: 1000 + (i + 1) * 10,
      permissionKeys: [`entity.${e.key}.view`],
      moduleKey: 'dynamic_entities',
      gateKey: null,
    }));
}
/** Users the actor may see for these permissions (ORG = every user). */
export function mockVisibleUsers(tenantId: string, actorId: string, permission: string | readonly string[]): Set<string> | 'ALL' {
  return visibleUserIds(tenantId, actorId, permission);
}
/** Users holding a granting role with this key (e.g. ORG_ADMIN for the approval fallback). */
export function mockUsersWithRoleKey(tenantId: string, roleKey: string): string[] {
  return allUserIds(tenantId).filter((u) => grantingRoles(tenantId, u).some((r) => r.key === roleKey || r.templateKey === roleKey));
}
/** Appends a tenant audit row (newest first) as the server's AuditService does for every write. */
export function mockAppendAudit(tenantId: string, row: { action: string; entity: string; entityId?: string | null; actorUserId?: string | null; actorName?: string | null; reason?: string | null; before?: unknown; after?: unknown; metadata?: unknown }) {
  const t = tenant(tenantId);
  (t.audit ??= []).unshift({ id: uuid(), entityId: null, actorUserId: null, actorName: null, channel: 'WEB', reason: null, ip: '127.0.0.1', before: null, after: null, metadata: null, createdAt: nowIso(), ...row });
  if (t.audit.length > 500) t.audit.length = 500;
  save();
}

/** §11.9.2 the organization policy layer (flat `section.field` paths) and its version, for module settings. */
export function mockOrgPolicyDoc(tenantId: string): { values: Record<string, unknown>; version: number } {
  const t = tenant(tenantId);
  return { values: flattenPolicy(t.orgPolicy) as Record<string, unknown>, version: t.orgPolicyVersion };
}
/**
 * §11.9.2 merges flat values into the organization policy (validated like PUT /admin/policies; stale `version` → 409).
 * Returns the validation issues with their `policy.` prefix replaced by `settings.` (module settings paths).
 */
export function mockMergeOrgPolicy(tenantId: string, flat: Record<string, unknown>, version: number, actor: { id: string; name: string | null }, reason: string) {
  const t = tenant(tenantId);
  if (version !== t.orgPolicyVersion) throw new ApiError({ code: 'CONFLICT', message: 'The policy changed in the meantime', status: 409, details: { reason: 'VERSION_CONFLICT', currentVersion: t.orgPolicyVersion } });
  const merged = { ...(flattenPolicy(t.orgPolicy) as Record<string, unknown>), ...flat };
  const issues = validatePolicy(unflattenPolicy(merged), P4_POLICY_FIELDS);
  if (issues.length) throw new ApiError({ code: 'VALIDATION_FAILED', message: 'Invalid settings', status: 400, details: issues.map((i) => ({ ...i, path: i.path.replace(/^policy\./, 'settings.') })) });
  const before = t.orgPolicy;
  t.orgPolicy = unflattenPolicy(merged);
  t.orgPolicyVersion++;
  t.authzVersion++;
  mockAppendAudit(tenantId, { action: 'policy.org_updated', entity: 'tenant', entityId: tenantId, actorUserId: actor.id, actorName: actor.name, reason, before, after: t.orgPolicy });
  return t.orgPolicyVersion;
}

/** For the mock of another feature: 403 FORBIDDEN `{ permission }` when the caller lacks the key, as the server answers. */
export function mockRequirePermission(auth: RbacMockAuth, req: MockRequest, key: string) {
  const c = auth.tenantCaller(req);
  if (!authzOf(c.tenantId, c.userId).permissions.includes(key)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: key });
}

export function installRbacMock(server: MockServer, auth: RbacMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockRbacState>(KEY)) || { tenants: {} };
  // A fresh RBAC mock starts without the Phase 5 tree; installHierarchyMock (called after it) adds it.
  setMockHierarchyHooks(null);
  setMockAuthzProvider({ authz: authzOf, deviceLimit: mockDeviceLimit });
  setPersonaPermissions((tid, uid) => (tenant(tid) ? authzOf(tid, uid).permissions : null));
  setMockRoleKeyCheck((tid, key) => liveRoles(tenant(tid)).some((r) => r.key === key && roleGrants(r.status)));
  // POST /admin/users: the same grant rules as PUT …/roles (no escalation through employee.record.edit).
  setMockRoleGrantCheck((req, tid, keys) => {
    const c = auth.tenantCaller(req);
    // Only for a caller of that organization (another mock server instance in tests has its own caller).
    if (c.tenantId !== tid || !userOf(tid, c.userId)) return;
    const actor = { userId: c.userId, ...authzOf(tid, c.userId) };
    for (const r of liveRoles(tenant(tid)).filter((x) => keys.includes(x.key))) {
      const b = roleGrantBlock(actor, r);
      if (b) throw grantError(b, 'role');
    }
  });

  const requestChannel = (req: MockRequest): LoginChannel => (['android', 'ios'].includes((req.headers.get('X-App-Platform') ?? 'web').toLowerCase()) ? 'MOBILE' : 'WEB');
  const channelAllows = (c: PermissionChannel, req: MockRequest) => c === 'BOTH' || c === 'PLATFORM' || c === requestChannel(req);

  /** §7: every listed permission (all of), checked from the database (here: the mock state) on every request. */
  const need = (req: MockRequest, ...keys: string[]) => {
    const c = auth.tenantCaller(req);
    const az = authzOf(c.tenantId, c.userId);
    for (const k of keys) {
      if (!az.permissions.includes(k)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: k });
      const p = permOf(c.tenantId, k);
      if (p && !channelAllows(p.channel, req)) throw err('CHANNEL_NOT_ALLOWED', 'This function is not available on this channel', 403, { permission: k });
    }
    const t = tenant(c.tenantId);
    const ws = workspaceOf(c.tenantId);
    const name = mockTenantUsers(c.tenantId).find((u) => u.id === c.userId)?.name ?? ws?.employees.find((e) => e.id === c.userId)?.fullName ?? null;
    return { ...c, t, az, actor: { id: c.userId, name } };
  };
  /** Server: `reason` 1–500 characters (the screens ask for at least REASON_MIN). */
  const reasonOf = (b: Record<string, unknown>) => {
    const reason = str(b.reason);
    if (!reason) throw invalid('reason', 'Required');
    if (reason.length > 500) throw invalid('reason', 'At most 500 characters');
    return reason;
  };
  const versionOf = (b: Record<string, unknown>, min = 1): number => {
    if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < min) throw invalid('version', 'Required');
    return b.version;
  };
  const conflict = (current: number, message = 'Someone else changed this in the meantime. Reload and try again.') =>
    err('CONFLICT', message, 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
  const checkVersion = (b: Record<string, unknown>, current: number, min = 1) => {
    if (versionOf(b, min) !== current) throw conflict(current);
  };
  const roleOr404 = (t: TState, id: string) => {
    const r = t.roles.find((x) => x.id === id && !x.deleted);
    if (!r) throw err('NOT_FOUND', 'Role not found', 404);
    return r;
  };
  /** Keys must exist, be tenant-assignable (never PLATFORM) and selectable (module enabled) → 400 with every path. */
  const validateKeys = (tenantId: string, keys: unknown): string[] => {
    if (!Array.isArray(keys)) throw invalid('permissionKeys', 'Required');
    const sel = selectableIn(tenantId);
    const issues: { path: string; message: string }[] = [];
    keys.forEach((k, i) => {
      const p = typeof k === 'string' ? permOf(tenantId, k) : undefined;
      if (!p || p.channel === 'PLATFORM' || PLATFORM_PERMISSION_KEYS.includes(String(k))) issues.push({ path: `permissionKeys.${i}`, message: `unknown or not assignable: ${String(k)}` });
      else if (!sel(p.key)) issues.push({ path: `permissionKeys.${i}`, message: `MODULE_NOT_ENABLED: ${p.key}` });
    });
    if (issues.length) throw err('VALIDATION_FAILED', 'Invalid permissions', 400, issues);
    return [...new Set(keys as string[])].sort();
  };
  const priorityOf = (v: unknown): number | undefined => {
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < -1000 || v > 1000) throw invalid('policyPriority', 'Must be a whole number from -1000 to 1000');
    return v;
  };
  const nameOf = (v: unknown) => {
    const name = str(v);
    if (!name || name.length > 100) throw invalid('name', 'Required (1–100 characters)');
    return name;
  };
  /** Appends a tenant audit row (server AuditService.record; newest first, the mock keeps 500). */
  const audit = (t: TState, row: Pick<MAudit, 'action' | 'entity'> & Partial<MAudit>) => {
    (t.audit ??= []).unshift({
      id: uuid(),
      entityId: null,
      actorUserId: null,
      actorName: null,
      channel: 'WEB',
      reason: null,
      ip: '127.0.0.1',
      before: null,
      after: null,
      metadata: null,
      createdAt: nowIso(),
      ...row,
    });
    if (t.audit.length > 500) t.audit.length = 500;
  };
  const record = (t: TState, r: MRole, action: string, reason: string | null, actor: { id: string; name: string | null }) => {
    t.history.unshift({ id: uuid(), roleId: r.id, version: r.version, action, reason, actorUserId: actor.id, actorName: actor.name, createdAt: nowIso(), snapshot: roleSnapshot(r) });
    audit(t, { action: `role.${action}`, entity: 'role', entityId: r.id, actorUserId: actor.id, actorName: actor.name, reason, after: roleSnapshot(r), metadata: { sensitive: true } });
  };
  /** Bump versions, end sessions on channels users no longer have, mirror into the workspace. */
  const commit = (tenantId: string, affectedUsers: string[]): number => {
    const t = tenant(tenantId);
    t.authzVersion++;
    let revoked = 0;
    for (const uid of new Set(affectedUsers)) {
      const u = t.users[uid];
      if (u) u.version++;
      revoked += auth.revokeTenantSessions?.(tenantId, uid, authzOf(tenantId, uid).channels) ?? 0;
    }
    save();
    mirror(tenantId);
    return revoked;
  };
  const touch = (r: MRole) => {
    r.version++;
    r.updatedAt = nowIso();
  };
  const scopeOf = (v: unknown, path = 'dataScope'): DataScope => {
    if (!SCOPES.includes(v as DataScope)) throw invalid(path, `must be one of ${SCOPES.join(', ')}`);
    return v as DataScope;
  };
  /** CR-002: 1…20 or null, only with a subtree scope (else 400 on `scopeMaxDepth`). */
  const depthBody = (v: unknown, scope: DataScope): number | null => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > SCOPE_DEPTH_MAX) throw invalid('scopeMaxDepth', `must be a whole number from 1 to ${SCOPE_DEPTH_MAX}`);
    if (!isSubtreeScope(scope)) throw invalid('scopeMaxDepth', 'only for REPORTING_SUBTREE or TERRITORY_SUBTREE');
    return v;
  };
  const newKey = (t: TState, v: unknown) => {
    const key = str(v);
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) throw invalid('key', 'Use capital letters, digits or _ starting with a letter');
    if (t.roles.some((r) => r.key === key)) throw err('DUPLICATE', 'A role with this key already exists', 409);
    return key;
  };
  /** The server validates a policy against the field definitions (400 with `policy.<section>.<field>` paths). */
  const policyBody = (b: Record<string, unknown>, override = false): PartialPolicy => {
    const issues = validatePolicy(b.policy, P4_POLICY_FIELDS, { override });
    if (issues.length) throw err('VALIDATION_FAILED', 'Invalid policy', 400, issues);
    return unflattenPolicy(flattenPolicy(b.policy as PartialPolicy));
  };
  /** 409 OVERRIDE_LAYER_DISABLED for a non-empty override on a layer the organization switched off (`{}` clears). */
  const assertLayer = (t: TState, layer: OverrideLayer, policy: PartialPolicy) => {
    if (Object.keys(flattenPolicy(policy)).length && !layerEnabled(t.orgPolicy, layer))
      throw err('CONFLICT', 'This organization does not allow this kind of policy override', 409, { reason: 'OVERRIDE_LAYER_DISABLED', layer });
  };
  const scopedUser = (c: { tenantId: string; userId: string }, id: string, permission: string | readonly string[] = 'employee.record.view') => {
    const vis = visibleUserIds(c.tenantId, c.userId, permission);
    if (!userOf(c.tenantId, id) || (vis !== 'ALL' && !vis.has(id))) throw err('NOT_FOUND', 'User not found', 404);
    return userOf(c.tenantId, id)!;
  };
  const effectiveFor = (tenantId: string, userId: string) => {
    const t = tenant(tenantId);
    const u = userOf(tenantId, userId)!;
    return mergePolicy({
      defaults: defaultPolicy(),
      org: t.orgPolicy,
      roles: grantingRoles(tenantId, userId).map((r) => ({ key: r.key, policyPriority: r.policyPriority, policy: r.policy })),
      user: u.policy,
    });
  };
  const orgPolicyDto = (t: TState) => {
    const { effective, sources } = mergePolicy({ defaults: defaultPolicy(), org: t.orgPolicy, roles: [], user: null });
    return { policy: t.orgPolicy, effective, sources, fields: SEED_POLICY_FIELDS, version: t.orgPolicyVersion };
  };
  const scopedRows = (c: { tenantId: string; userId: string; t: TState }, req: MockRequest, permission: string | readonly string[] = 'employee.record.view') => {
    const vis = visibleUserIds(c.tenantId, c.userId, permission);
    const q = (req.query.get('search') ?? '').trim().toLowerCase();
    const st = req.query.get('status');
    // Audit close-out: `roleId` lists the holders of a role (scoped as the list).
    const roleId = (req.query.get('roleId') ?? '').trim();
    // The server takes a UUID; sample ids are not UUIDs, so the mock accepts any id-shaped value.
    if (roleId && !/^[\w-]{1,64}$/.test(roleId)) throw invalid('roleId', 'Invalid UUID');
    return mockTenantUsers(c.tenantId)
      .filter((u) => (vis === 'ALL' || vis.has(u.id)) && (!st || u.status === st) && (!q || [u.name, u.employeeCode, u.mobile, u.email ?? ''].some((v) => v.toLowerCase().includes(q))))
      .filter((u) => !roleId || Boolean(userOf(c.tenantId, u.id)?.roleIds.includes(roleId)))
      .map((u) => {
        const m = userOf(c.tenantId, u.id);
        return { ...u, roleKeys: m ? (m.roleIds.map((id) => c.t.roles.find((r) => r.id === id && !r.deleted)?.key).filter(Boolean) as string[]).sort() : u.roleKeys };
      });
  };

  /**
   * Audit rows in scope (server AdminAuditService): ORG = every row; narrower = rows whose actor — or whose subject
   * user (entity `user`) — is in scope; system rows are ORG-only. `action` is a prefix, `from` inclusive, `to`
   * exclusive (ISO date-times with offset).
   */
  const auditRows = (c: { tenantId: string; userId: string; t: TState }, req: MockRequest, keys: readonly string[]): MAudit[] => {
    const get = (k: string) => (req.query.get(k) ?? '').trim();
    const iso = (k: string) => {
      const v = get(k);
      if (v && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) || Number.isNaN(Date.parse(v)))) throw invalid(k, 'Invalid ISO datetime');
      return v ? Date.parse(v) : null;
    };
    const actorUserId = get('actorUserId');
    if (actorUserId && !/^[\w-]{1,64}$/.test(actorUserId)) throw invalid('actorUserId', 'Invalid UUID');
    const [action, entity, entityId, from, to] = [get('action'), get('entity'), get('entityId'), iso('from'), iso('to')];
    const vis = visibleUserIds(c.tenantId, c.userId, keys);
    return (c.t.audit ?? []).filter((a) => {
      if (vis !== 'ALL' && !((a.actorUserId && vis.has(a.actorUserId)) || (a.entity === 'user' && a.entityId && vis.has(a.entityId)))) return false;
      if (action && !a.action.startsWith(action)) return false;
      if (entity && a.entity !== entity) return false;
      if (entityId && a.entityId !== entityId) return false;
      if (actorUserId && a.actorUserId !== actorUserId) return false;
      const at = Date.parse(a.createdAt);
      if (from !== null && at < from) return false;
      if (to !== null && at >= to) return false;
      return true;
    });
  };

  server
    /* ---------- §1 catalogue ---------- */
    .on('GET', '/admin/permissions', (req) => {
      const c = need(req, 'role.record.view');
      return catalogueOf(c.tenantId);
    })

    /* ---------- §3 roles ---------- */
    .on('GET', '/admin/role-templates', (req) => {
      const c = need(req, 'role.record.view');
      const sel = selectableIn(c.tenantId);
      return SEED_TEMPLATES.filter((x) => !x.platformOnly).map((x) => ({
        key: x.key,
        labels: x.labels,
        descriptionLabels: x.descriptionLabels,
        dataScope: x.dataScope,
        scopeMaxDepth: x.scopeMaxDepth,
        permissionKeys: [...x.permissionKeys],
        calculatedChannel: calcChannel(c.tenantId, x.permissionKeys.filter(sel)),
      }));
    })
    .on('GET', '/admin/roles/matrix', (req) => {
      const c = need(req, 'role.record.view');
      const byName = [...liveRoles(c.t)].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
      return {
        permissions: tenantPermissions(c.tenantId).filter((p) => p.channel !== 'PLATFORM').map((p) => p.key),
        roles: byName.map((r) => ({ id: r.id, key: r.key, name: r.name, status: r.status, permissionKeys: [...r.permissionKeys].sort() })),
      };
    })
    .on('GET', '/admin/roles', (req) => {
      const c = need(req, 'role.record.view');
      return [...liveRoles(c.t)].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)).map((r) => roleRow(c.tenantId, r));
    })
    .on('POST', '/admin/roles/from-template', (req) => {
      const c = need(req, 'role.record.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const tpl = SEED_TEMPLATES.find((x) => x.key === str(b.templateKey) && !x.platformOnly);
      if (!tpl) throw invalid('templateKey', 'unknown');
      const key = newKey(c.t, b.key ?? tpl.key);
      const name = b.name !== undefined ? nameOf(b.name) : tpl.labels.en || tpl.key;
      // Permissions of modules the organization does not have are left out (they cannot be selected, F.6).
      const keys = [...new Set(tpl.permissionKeys.filter(selectableIn(c.tenantId)))].sort();
      const r = newRole(c.tenantId, {
        key,
        name,
        dataScope: tpl.dataScope as DataScope,
        scopeMaxDepth: grantOf(tpl.dataScope, tpl.scopeMaxDepth).maxDepth,
        permissionKeys: keys,
        templateKey: tpl.key,
      });
      c.t.roles.push(r);
      record(c.t, r, 'created_from_template', reason, c.actor);
      commit(c.tenantId, []);
      return { ...roleDetail(c.tenantId, r), revokedSessions: 0 };
    })
    .on('POST', '/admin/roles', (req) => {
      const c = need(req, 'role.record.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const key = newKey(c.t, b.key);
      const name = nameOf(b.name);
      const dataScope = scopeOf(b.dataScope);
      const scopeMaxDepth = depthBody(b.scopeMaxDepth, dataScope);
      const keys = validateKeys(c.tenantId, b.permissionKeys);
      const r = newRole(c.tenantId, { key, name, description: str(b.description) || null, dataScope, scopeMaxDepth, permissionKeys: keys, policyPriority: priorityOf(b.policyPriority) ?? 0 });
      c.t.roles.push(r);
      record(c.t, r, 'created', reason, c.actor);
      commit(c.tenantId, []);
      return { ...roleDetail(c.tenantId, r), revokedSessions: 0 };
    })
    .on('GET', '/admin/roles/:id/history', (req) => {
      const c = need(req, 'role.record.view');
      roleOr404(c.t, req.params.id);
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = pageSizeOf(req);
      return mockPage(
        c.t.history
          .filter((h) => h.roleId === req.params.id)
          .map((h) => ({ id: h.id, version: h.version, action: h.action, snapshot: h.snapshot, actorUserId: h.actorUserId, actorName: h.actorName, reason: h.reason, createdAt: h.createdAt })),
        page,
        pageSize,
      );
    })
    .on('GET', '/admin/roles/:id/policy-overrides', (req) => {
      const c = need(req, 'org.profile.view');
      const r = roleOr404(c.t, req.params.id);
      return { policy: r.policy, version: r.policyVersion };
    })
    .on('PUT', '/admin/roles/:id/policy-overrides', (req) => {
      const c = need(req, 'org.policy.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const policy = policyBody(b, true);
      assertLayer(c.t, 'ROLE', policy);
      checkVersion(b, r.policyVersion, 0);
      const before = r.policy;
      r.policy = policy;
      r.policyVersion++;
      audit(c.t, { action: 'policy.role_override_updated', entity: 'role', entityId: r.id, actorUserId: c.userId, actorName: c.actor.name, reason, before, after: policy });
      commit(c.tenantId, []);
      return { policy: r.policy, version: r.policyVersion };
    })
    .on('POST', '/admin/roles/:id/clone', (req) => {
      const c = need(req, 'role.record.manage');
      const src = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const key = newKey(c.t, b.key);
      const name = nameOf(b.name);
      const keys = [...new Set(src.permissionKeys.filter(selectableIn(c.tenantId)))].sort();
      const r = newRole(c.tenantId, {
        key,
        name,
        description: src.description,
        dataScope: src.dataScope,
        scopeMaxDepth: depthOf(src),
        permissionKeys: keys,
        policyPriority: src.policyPriority,
        templateKey: src.templateKey,
      });
      c.t.roles.push(r);
      record(c.t, r, 'cloned', reason, c.actor);
      commit(c.tenantId, []);
      return { ...roleDetail(c.tenantId, r), revokedSessions: 0 };
    })
    .on('POST', '/admin/roles/:id/confirm-channel', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.status === 'ACTIVE') throw err('INVALID_TRANSITION', 'The channel of this role is already confirmed', 409, { from: r.status });
      if (r.status !== 'PENDING_CHANNEL_CONFIRMATION' && r.status !== 'RECONFIRMATION_REQUIRED')
        throw err('INVALID_TRANSITION', `A ${r.status} role cannot confirm channel`, 409, { from: r.status, to: 'ACTIVE', action: 'confirm_channel' });
      // Recalculated now: a module switched off since the last edit may have changed the channel.
      const calc = calcChannel(c.tenantId, r.permissionKeys);
      if (calc === 'NONE' || calc !== str(b.channel))
        throw err('CONFLICT', 'The calculated channel has changed; review it before confirming', 409, { reason: 'CHANNEL_CHANGED', calculatedChannel: calc });
      r.calculatedChannel = calc;
      r.confirmedChannel = calc;
      r.confirmedAt = nowIso();
      r.confirmedBy = c.userId;
      r.status = 'ACTIVE';
      r.everActive = true;
      touch(r);
      record(c.t, r, 'channel_confirmed', reason, c.actor);
      const revokedSessions = commit(c.tenantId, holders(c.tenantId, r.id));
      return { ...roleDetail(c.tenantId, r), revokedSessions };
    })
    .on('POST', '/admin/roles/:id/deactivate', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.isSystem) throw err('INVALID_TRANSITION', 'System roles cannot be deactivated', 409, { reason: 'SYSTEM_ROLE' });
      if (r.status === 'INACTIVE') throw err('INVALID_TRANSITION', 'The role is already inactive', 409);
      const users = holders(c.tenantId, r.id);
      const target = str(b.reassignToRoleId);
      if (users.length && !target) throw err('INVALID_TRANSITION', 'Users still hold this role; reassign them first', 409, { reason: 'ROLE_IN_USE', userCount: users.length });
      let to: MRole | undefined;
      if (users.length && target) {
        to = c.t.roles.find((x) => x.id === target && !x.deleted);
        if (!to || to.id === r.id || !roleGrants(to.status)) throw invalid('reassignToRoleId', 'must be another ACTIVE role');
      }
      keepRoleManagers(c.tenantId, c.userId, () => {
        if (to) {
          for (const id of users) {
            const u = userOf(c.tenantId, id)!;
            u.roleIds = [...new Set(u.roleIds.map((x) => (x === r.id ? to.id : x)))];
          }
        }
        r.status = 'INACTIVE';
      });
      const fresh = roleOr404(tenant(c.tenantId), r.id);
      touch(fresh);
      record(tenant(c.tenantId), fresh, 'deactivated', reason, c.actor);
      const revokedSessions = commit(c.tenantId, users);
      return { ...roleDetail(c.tenantId, fresh), revokedSessions };
    })
    .on('POST', '/admin/roles/:id/activate', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.status !== 'INACTIVE') throw err('INVALID_TRANSITION', 'Only an inactive role can be activated', 409, { from: r.status });
      const calc = calcChannel(c.tenantId, r.permissionKeys);
      r.calculatedChannel = calc;
      r.status = calc === 'NONE' ? 'DRAFT' : calc === r.confirmedChannel ? 'ACTIVE' : 'PENDING_CHANNEL_CONFIRMATION';
      touch(r);
      record(c.t, r, 'activated', reason, c.actor);
      const revokedSessions = commit(c.tenantId, holders(c.tenantId, r.id));
      return { ...roleDetail(c.tenantId, r), revokedSessions };
    })
    .on('GET', '/admin/roles/:id', (req) => {
      const c = need(req, 'role.record.view');
      return roleDetail(c.tenantId, roleOr404(c.t, req.params.id));
    })
    .on('PATCH', '/admin/roles/:id', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const keys = b.permissionKeys !== undefined ? validateKeys(c.tenantId, b.permissionKeys) : null;
      const name = b.name !== undefined ? nameOf(b.name) : undefined;
      const dataScope = b.dataScope !== undefined ? scopeOf(b.dataScope) : undefined;
      // A dataScope change without scopeMaxDepth clears the depth; scopeMaxDepth alone applies to the current scope.
      const scopeMaxDepth = b.scopeMaxDepth !== undefined ? depthBody(b.scopeMaxDepth, dataScope ?? r.dataScope) : dataScope !== undefined && dataScope !== r.dataScope ? null : undefined;
      const policyPriority = priorityOf(b.policyPriority);
      checkVersion(b, r.version);
      const nextKeys = keys ?? r.permissionKeys;
      const calc = calcChannel(c.tenantId, nextKeys);
      let status = r.status;
      if (r.status === 'DRAFT' || r.status === 'PENDING_CHANNEL_CONFIRMATION') status = calc === 'NONE' ? 'DRAFT' : 'PENDING_CHANNEL_CONFIRMATION';
      else if (r.status === 'ACTIVE' || r.status === 'RECONFIRMATION_REQUIRED') {
        if (calc === 'NONE') throw err('VALIDATION_FAILED', 'An active role needs at least one permission; deactivate it instead', 400, [{ path: 'permissionKeys', message: 'empty' }]);
        // Narrowing applies at once (granted = confirmed ∩ calculated); widening waits for the confirmation (F.6).
        status = calc === r.confirmedChannel ? 'ACTIVE' : 'RECONFIRMATION_REQUIRED';
      }
      // System roles are editable too, but never so that the organization (or the actor) loses role management.
      keepRoleManagers(c.tenantId, c.userId, () => {
        if (name !== undefined) r.name = name;
        if (b.description !== undefined) r.description = b.description === null ? null : str(b.description) || null;
        if (dataScope !== undefined) r.dataScope = dataScope;
        if (scopeMaxDepth !== undefined) r.scopeMaxDepth = scopeMaxDepth;
        if (policyPriority !== undefined) r.policyPriority = policyPriority;
        r.permissionKeys = nextKeys;
        r.calculatedChannel = calc;
        r.status = status;
      });
      touch(r);
      record(c.t, r, 'updated', reason, c.actor);
      const revokedSessions = commit(c.tenantId, holders(c.tenantId, r.id));
      return { ...roleDetail(c.tenantId, r), revokedSessions };
    })
    .on('DELETE', '/admin/roles/:id', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.isSystem) throw err('CONFLICT', 'System roles cannot be deleted', 409, { reason: 'SYSTEM_ROLE' });
      const users = holders(c.tenantId, r.id).length;
      if (users) throw err('CONFLICT', 'Users still hold this role', 409, { reason: 'ROLE_IN_USE', userCount: users });
      if (r.confirmedChannel) throw err('CONFLICT', 'A role that was ever active cannot be deleted; deactivate it instead', 409, { reason: 'WAS_ACTIVE' });
      r.deleted = true;
      touch(r);
      record(c.t, r, 'deleted', reason, c.actor);
      commit(c.tenantId, []);
      return { deleted: true, id: r.id, revokedSessions: 0 };
    })

    /* ---------- §4 / §5 users ---------- */
    .on('GET', '/admin/users', (req) => {
      const c = need(req, 'employee.record.view');
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = pageSizeOf(req);
      return mockPage(scopedRows(c, req), page, pageSize);
    })
    // Declared before /admin/users/:id so the literal path wins (like the server).
    .on('GET', '/admin/users/export.csv', (req) => {
      const c = need(req, 'employee.record.view', 'report.export.run');
      const cols = ['id', 'employeeCode', 'name', 'mobile', 'email', 'status', 'roleKeys', 'lastLoginAt', 'createdAt'] as const;
      const rows = scopedRows(c, req, ['employee.record.view', 'report.export.run']).map((u) => ({ ...u, roleKeys: u.roleKeys.join(' ') }));
      audit(c.t, {
        action: 'user.exported',
        entity: 'export',
        entityId: 'users',
        actorUserId: c.userId,
        actorName: c.actor.name,
        reason: 'CSV export of users',
        metadata: { sensitive: true, rows: rows.length },
      });
      save();
      return new Response(`\uFEFF${toCsv(cols, rows as unknown as Record<string, unknown>[])}`, {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="users-${todayOrg()}.csv"` },
      });
    })
    .on('GET', '/admin/users/:id/policy-overrides', (req) => {
      const c = need(req, 'org.profile.view');
      const u = scopedUser(c, req.params.id, 'org.profile.view');
      return { policy: u.policy, version: u.policyVersion };
    })
    .on('PUT', '/admin/users/:id/policy-overrides', (req) => {
      const c = need(req, 'org.policy.manage');
      // Nobody writes a policy exception for themselves — another policy manager must do it.
      if (req.params.id === c.userId) throw err('FORBIDDEN', 'You cannot set a policy override for yourself', 403, { reason: 'SELF_OVERRIDE', permission: 'org.policy.manage' });
      const u = scopedUser(c, req.params.id, 'org.policy.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const policy = policyBody(b, true);
      assertLayer(c.t, 'USER', policy);
      checkVersion(b, u.policyVersion, 0);
      const before = u.policy;
      u.policy = policy;
      u.policyVersion++;
      audit(c.t, { action: 'policy.user_override_updated', entity: 'user', entityId: req.params.id, actorUserId: c.userId, actorName: c.actor.name, reason, before, after: policy });
      commit(c.tenantId, []);
      return { policy: u.policy, version: u.policyVersion };
    })
    .on('GET', '/admin/users/:id/effective-policy', (req) => {
      const c = need(req, 'org.profile.view');
      scopedUser(c, req.params.id, 'org.profile.view');
      return effectiveFor(c.tenantId, req.params.id);
    })
    .on('PUT', '/admin/users/:id/roles', (req) => {
      const c = need(req, 'employee.record.edit', 'role.record.view');
      const u = scopedUser(c, req.params.id, ['employee.record.edit', 'role.record.view']);
      const b = body(req);
      reasonOf(b);
      const ids = Array.isArray(b.roleIds) ? [...new Set(b.roleIds.map(String))] : [];
      if (!ids.length) throw invalid('roleIds', 'Choose at least one role');
      checkVersion(b, u.version);
      // §11.9.9 (SEC2-L3): an exited person's grants ended with the exit; their roles never change again.
      if (mockTenantUsers(c.tenantId).find((x) => x.id === req.params.id)?.status === 'EXITED') throw err('INVALID_TRANSITION', 'The roles of an exited person cannot be changed', 409, { reason: 'USER_EXITED', status: 'EXITED' });
      const issues = ids.flatMap((id, i) => {
        const r = c.t.roles.find((x) => x.id === id && !x.deleted);
        if (!r) return [{ path: `roleIds.${i}`, message: 'unknown role' }];
        if (!roleGrants(r.status)) return [{ path: `roleIds.${i}`, message: `role is ${r.status}` }];
        return [];
      });
      if (issues.length) throw err('VALIDATION_FAILED', 'Only active roles can be given', 400, issues);
      const chosen = ids.map((id) => c.t.roles.find((x) => x.id === id)!);
      // Without role.record.manage: never your own roles, only targets within your permissions and scope, only roles
      // within your permissions and scope (no privilege escalation through employee.record.edit).
      const actor = { userId: c.userId, ...c.az };
      const target = authzOf(c.tenantId, req.params.id);
      const mb = userManageBlock(actor, { id: req.params.id, ...target }, { roles: true });
      if (mb) throw grantError(mb, 'user');
      for (const r of chosen) {
        const gb = roleGrantBlock(actor, r);
        if (gb) throw grantError(gb, 'role');
      }
      const beforeKeys = userDetail(c.tenantId, req.params.id).roleKeys;
      keepRoleManagers(c.tenantId, c.userId, () => {
        userOf(c.tenantId, req.params.id)!.roleIds = ids;
      });
      audit(tenant(c.tenantId), {
        action: 'user.roles_changed',
        entity: 'user',
        entityId: req.params.id,
        actorUserId: c.userId,
        actorName: c.actor.name,
        reason: str(b.reason),
        before: { roleKeys: beforeKeys },
        after: { roleKeys: chosen.map((r) => r.key).sort() },
        metadata: { sensitive: true },
      });
      const revokedSessions = commit(c.tenantId, [req.params.id]);
      return { ...userDetail(c.tenantId, req.params.id), revokedSessions };
    })
    // §11.7.2: names by id (≤ 100), only people inside the caller's employee.record.view scope.
    .on('GET', '/admin/users/names', (req) => {
      const c = need(req, 'employee.record.view');
      const ids = (req.query.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!ids.length || ids.length > 100) throw err('VALIDATION_FAILED', 'Invalid ids', 400, [{ path: 'ids', code: ids.length ? 'TOO_MANY' : 'REQUIRED' }]);
      const vis = visibleUserIds(c.tenantId, c.userId, 'employee.record.view');
      const rows = mockTenantUsers(c.tenantId);
      return ids.flatMap((id) => {
        const u = rows.find((x) => x.id === id);
        return u && (vis === 'ALL' || vis.has(id)) ? [{ id: u.id, name: u.name, employeeCode: u.employeeCode ?? null, status: u.status }] : [];
      });
    })
    .on('GET', '/admin/users/:id', (req) => {
      const c = need(req, 'employee.record.view');
      scopedUser(c, req.params.id);
      return userDetail(c.tenantId, req.params.id);
    })
    .on('PATCH', '/admin/users/:id', (req) => {
      const c = need(req, 'employee.record.edit');
      const b = body(req);
      reasonOf(b);
      // AdminUserUpdateRequest: `version` (optimistic lock) is required.
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
      const status = b.status;
      if (status !== undefined && status !== 'ACTIVE' && status !== 'INACTIVE') throw invalid('status', 'must be ACTIVE or INACTIVE');
      if (b.name !== undefined && (!str(b.name) || str(b.name).length > 200)) throw invalid('name', 'Required (1–200 characters)');
      // Any status change (deactivate AND reactivate) needs employee.record.deactivate.
      if (status !== undefined && !c.az.permissions.includes('employee.record.deactivate'))
        throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'employee.record.deactivate' });
      const u = scopedUser(c, req.params.id, 'employee.record.edit');
      if (versionOf(b) !== u.version) throw conflict(u.version, 'The user was changed by someone else. Reload and try again.');
      const mb = userManageBlock({ userId: c.userId, ...c.az }, { id: req.params.id, ...authzOf(c.tenantId, req.params.id) });
      if (mb) throw grantError(mb, 'user');
      const row = mockTenantUsers(c.tenantId).find((x) => x.id === req.params.id);
      const current = row?.status ?? 'ACTIVE';
      if (status === 'INACTIVE' && req.params.id === c.userId) throw err('CONFLICT', 'You cannot deactivate yourself', 409, { reason: 'SELF_LOCKOUT' });
      // Only INACTIVE ↔ ACTIVE here; EXITED / LOCKED / SUSPENDED have their own flows.
      if (status !== undefined && status !== current && !['ACTIVE', 'INACTIVE'].includes(current))
        throw err('INVALID_TRANSITION', `A ${current} user cannot be set to ${String(status)} here`, 409, { from: current, to: status });
      let to: string | null | undefined;
      // PHASE5_CONTRACT §3: the reporting line is derived from the tree; it is changed through the tree endpoints.
      if ('reportsToUserId' in b && reportsToDerived)
        throw err('VALIDATION_FAILED', 'Invalid request', 400, [
          { path: 'reportsToUserId', reason: 'READ_ONLY_FIELD', message: 'read-only: move the person with POST /admin/hierarchy/users/:id/transfer' },
        ]);
      if ('reportsToUserId' in b) {
        to = b.reportsToUserId === null ? null : str(b.reportsToUserId);
        if (to) {
          // Unknown and out-of-scope answer the same (no existence oracle).
          const vis = visibleUserIds(c.tenantId, c.userId);
          const manager = mockTenantUsers(c.tenantId).find((x) => x.id === to);
          if (!manager || !userOf(c.tenantId, to) || (vis !== 'ALL' && !vis.has(to))) throw invalid('reportsToUserId', 'unknown user');
          if (manager.status !== 'ACTIVE') throw invalid('reportsToUserId', 'inactive user');
          // No cycles: walking up from the new manager must never reach this user.
          let cur: string | null = to;
          const seen = new Set<string>();
          while (cur) {
            if (cur === req.params.id) throw err('VALIDATION_FAILED', 'This manager reports to the user (cycle)', 400, [{ path: 'reportsToUserId', message: 'CYCLE', reason: 'CYCLE' }]);
            if (seen.has(cur)) break;
            seen.add(cur);
            cur = userOf(c.tenantId, cur)?.reportsToUserId ?? null;
          }
        }
      }
      const reactivating = status === 'ACTIVE' && current !== 'ACTIVE';
      if (reactivating) {
        mockAssertUserLimit(c.tenantId);
        reactivationCheck?.(c.tenantId, req.params.id);
      }
      const treeChanged = to !== undefined && (to || null) !== u.reportsToUserId;
      const statusChanged = status !== undefined && status !== current;
      if (statusChanged && status === 'INACTIVE') keepRoleManagers(c.tenantId, c.userId, () => undefined, { deactivates: req.params.id });
      if (to !== undefined) u.reportsToUserId = to || null;
      const patch: Parameters<typeof mockUpdateTenantUser>[2] = {};
      if (b.name !== undefined) patch.name = str(b.name);
      if (b.email !== undefined) patch.email = b.email === null ? null : str(b.email) || null;
      if (status !== undefined) patch.status = status;
      if (Object.keys(patch).length) mockUpdateTenantUser(c.tenantId, req.params.id, patch);
      u.version++;
      if (treeChanged || statusChanged) tenant(c.tenantId).authzVersion++;
      audit(tenant(c.tenantId), {
        action: statusChanged ? `user.${status === 'INACTIVE' ? 'deactivated' : 'reactivated'}` : 'user.updated',
        entity: 'user',
        entityId: req.params.id,
        actorUserId: c.userId,
        actorName: c.actor.name,
        reason: str(b.reason),
        after: { ...patch, ...(to !== undefined ? { reportsToUserId: to || null } : {}) },
      });
      // Deactivation signs the user out everywhere.
      if (statusChanged && status === 'INACTIVE') auth.revokeTenantSessions?.(c.tenantId, req.params.id, []);
      save();
      return userDetail(c.tenantId, req.params.id);
    })

    /* ---------- §6 organization policy ---------- */
    .on('GET', '/admin/policies', (req) => {
      const c = need(req, 'org.profile.view');
      return orgPolicyDto(c.t);
    })
    .on('PUT', '/admin/policies', (req) => {
      const c = need(req, 'org.policy.manage');
      const b = body(req);
      reasonOf(b);
      const policy = policyBody(b);
      checkVersion(b, c.t.orgPolicyVersion);
      audit(c.t, { action: 'policy.org_updated', entity: 'tenant', entityId: c.tenantId, actorUserId: c.userId, actorName: c.actor.name, reason: str(b.reason), before: c.t.orgPolicy, after: policy });
      // Replaces the organization's values: paths not sent fall back to the platform default.
      c.t.orgPolicy = policy;
      c.t.orgPolicyVersion++;
      commit(c.tenantId, []);
      return orgPolicyDto(c.t);
    })

    /* ---------- audit trail (audit close-out) ---------- */
    .on('GET', '/admin/audit-logs', (req) => {
      const c = need(req, 'audit.log.view');
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      return mockPage(auditRows(c, req, ['audit.log.view']), page, pageSizeOf(req));
    })
    .on('GET', '/admin/audit-logs/export.csv', (req) => {
      const c = need(req, 'audit.log.view', 'audit.log.export');
      // Export = view AND export: the narrower of the two scopes (CR-006).
      const rows = auditRows(c, req, ['audit.log.view', 'audit.log.export']);
      if (rows.length > EXPORT_MAX_ROWS) throw err('VALIDATION_FAILED', 'Too many rows', 400, { reason: 'TOO_MANY_ROWS', total: rows.length, max: EXPORT_MAX_ROWS });
      const q = Object.fromEntries(['action', 'entity', 'entityId', 'actorUserId', 'from', 'to'].map((k) => [k, req.query.get(k) ?? undefined]));
      audit(c.t, {
        action: 'audit.exported',
        entity: 'export',
        entityId: 'audit_logs',
        actorUserId: c.userId,
        actorName: c.actor.name,
        reason: 'CSV export of the audit trail',
        metadata: { sensitive: true, rows: rows.length, filters: q },
      });
      save();
      const json = (v: unknown) => (v === null || v === undefined ? '' : JSON.stringify(v));
      const cols = ['createdAt', 'action', 'entity', 'entityId', 'actorUserId', 'actorName', 'channel', 'reason', 'ip', 'before', 'after', 'metadata'] as const;
      const out = rows.map((r) => ({ ...r, before: json(r.before), after: json(r.after), metadata: json(r.metadata) }));
      return new Response(`\uFEFF${toCsv(cols, out as unknown as Record<string, unknown>[])}`, {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="audit-${todayOrg()}.csv"` },
      });
    })

    /* ---------- §8 navigation ---------- */
    .on('GET', '/me/navigation', (req) => {
      const c = auth.tenantCaller(req);
      const surface = req.query.get('surface') as NavSurface;
      if (!NAV_SURFACES.includes(surface)) throw invalid('surface', `must be one of ${NAV_SURFACES.join(', ')}`);
      const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
      // A surface is shown only while the caller holds its portal key.
      if (!perms.has(SURFACE_PORTAL_KEY[surface])) return [];
      const modules = mockEnabledModules(c.tenantId);
      const items = [...navRowsWithExtras().filter((i) => i.surface === surface), ...entityNavRows(c.tenantId, surface)];
      const visible = (i: SeedNavItem) => (!i.permissionKeys.length || i.permissionKeys.some((k) => holdsKey(perms, k))) && (!i.moduleKey || modules === null || modules.has(i.moduleKey));
      type Node = Omit<SeedNavItem, 'surface' | 'parentKey' | 'gateKey'> & { children: Node[] };
      const node = (i: SeedNavItem): Node => ({
        key: i.key,
        labels: i.labels,
        icon: i.icon,
        route: i.route,
        order: i.order,
        permissionKeys: i.permissionKeys,
        moduleKey: i.moduleKey,
        children: items
          .filter((x) => x.parentKey === i.key && visible(x))
          .sort((a, b) => a.order - b.order)
          .map(node),
      });
      return items
        .filter((i) => i.parentKey === null && visible(i))
        .sort((a, b) => a.order - b.order)
        .map(node)
        .filter((n) => n.route !== null || n.children.length > 0);
    });
}

/** Phase 7 hook: the organization's effective policy (defaults + organization layer), flattened (`customer.duplicateRadiusM` …). */
/**
 * §13.B7a-3 `DeviceLimit` of one person, as the server's `deviceLimitsFor`: the person's effective
 * `device.maxDevicesPerUser` (organization → role → employee; at least 1) and the plan's `max_devices_per_user`
 * (null = no limit); the smaller one applies. `policySource` names the layer only, never the role.
 */
export function mockDeviceLimit(tenantId: string, userId: string): { maxDevices: number; policyLimit: number; entitlementLimit: number | null; policySource: 'DEFAULT' | 'ORG' | 'ROLE' | 'USER' } {
  const t = tenant(tenantId);
  const u = userOf(tenantId, userId);
  const { effective, sources } = mergePolicy({
    defaults: defaultPolicy(),
    org: t.orgPolicy,
    roles: u ? grantingRoles(tenantId, userId).map((r) => ({ key: r.key, policyPriority: r.policyPriority, policy: r.policy })) : [],
    user: u?.policy ?? null,
  });
  const v = Number((effective as { device?: { maxDevicesPerUser?: unknown } }).device?.maxDevicesPerUser);
  const policyLimit = Number.isInteger(v) && v >= 1 ? v : 1;
  const entitlementLimit = mockLimit(tenantId, 'max_devices_per_user');
  return {
    maxDevices: entitlementLimit === null ? policyLimit : Math.min(policyLimit, entitlementLimit),
    policyLimit,
    entitlementLimit,
    policySource: (sources['device.maxDevicesPerUser'] ?? 'DEFAULT').split(':')[0] as 'DEFAULT' | 'ORG' | 'ROLE' | 'USER',
  };
}

export function mockOrgPolicyValues(tenantId: string): Record<string, unknown> {
  return flattenPolicy(mergePolicy({ defaults: defaultPolicy(), org: tenant(tenantId).orgPolicy, roles: [], user: null }).effective) as Record<string, unknown>;
}
