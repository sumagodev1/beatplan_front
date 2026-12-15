/**
 * In-browser mock of the Phase 4 contract (PHASE4_CONTRACT.md) for VITE_API_MODE=mock: permission catalogue, roles
 * with the channel-confirmation state machine, templates, access matrix, multiple roles per user, data scope on the
 * user list, policies (Organization → Role → Employee) with the effective policy and its sources, and navigation.
 *
 * State per organization is kept in localStorage (`mockRbac`). It is seeded lazily from the sample workspace (roles,
 * employees, reporting lines, policy overrides). Mock migration rule (DECISIONS: the mock keeps today's login
 * channel): every seeded custom role is confirmed on the channel it had before Phase 4 (org portal ⇒ WEB, manager
 * portal ⇒ WEB + MOBILE, otherwise MOBILE); when its permissions now calculate to another channel it starts in
 * RECONFIRMATION_REQUIRED, exactly like a permission change. The system role is confirmed on its calculated channel.
 *
 * After every write the grants are mirrored into the sample workspace (role permissions / active flag, employee
 * roles, policy overrides) so the sample-data screens that still read the workspace agree with the API.
 */
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace, mutateWs } from '@/store/workspaces';
import { directManager } from '@/lib/hierarchy';
import { DEFAULT_POLICIES } from '@/lib/policy';
import { uuid } from '@/lib/utils';
import type { Role as WsRole, Workspace } from '@/types';
import { setMockAuthzProvider, type MockAuthz } from '@/auth/mock/mockAuth';
import { mockEnabledModules, mockTenantUsers, setMockRoleKeyCheck } from '@/features/platform/mock';
import { ROLE_COLORS } from './shared';
import { broadestScope, channelOf, roleGrants, unionChannels, type DataScope, type LoginChannel, type PermissionChannel, type RoleChannel, type RoleStatus } from './channel';
import { defaultPolicy, flattenPolicy, mergePolicy, unflattenPolicy, validatePolicy } from './policy';
import { CATALOGUE_VERSION, PLATFORM_PERMISSION_KEYS, SEED_GROUPS, SEED_PERMISSIONS, SEED_TEMPLATES, seedNavigation, type NavSurface, type SeedNavItem } from './seed';
import { POLICY_SECTION_KEYS, REASON_MIN, ROLE_KEY_RE, type PartialPolicy } from './schemas';

const KEY = 'mockRbac';

interface MRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: RoleStatus;
  dataScope: DataScope;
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
  actor: { id: string | null; name: string };
  createdAt: string;
  snapshot: Record<string, unknown>;
}

interface TState {
  roles: MRole[];
  users: Record<string, MUser>;
  history: MHistory[];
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
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, reason?: string) => err('VALIDATION_FAILED', message, 400, [{ path, message, ...(reason ? { reason } : {}) }]);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Test hook. */
export function mockRbacState(): MockRbacState {
  return state;
}

/* ---------------- catalogue ---------------- */
const PERMISSION_BY_KEY = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));

function selectableIn(tenantId: string): (key: string) => boolean {
  const modules = mockEnabledModules(tenantId);
  return (key: string) => {
    const p = PERMISSION_BY_KEY.get(key);
    if (!p) return false;
    return !p.moduleKey || modules === null || modules.has(p.moduleKey);
  };
}

function calcChannel(tenantId: string, keys: string[]): RoleChannel {
  const sel = selectableIn(tenantId);
  return channelOf(keys.filter((k) => PERMISSION_BY_KEY.has(k)).map((k) => ({ channel: PERMISSION_BY_KEY.get(k)!.channel, selectable: sel(k) })));
}

function catalogueOf(tenantId: string) {
  const sel = selectableIn(tenantId);
  return {
    catalogueVersion: CATALOGUE_VERSION,
    groups: SEED_GROUPS.map((g) => ({
      key: g.key,
      labels: g.labels,
      sortOrder: g.sortOrder,
      permissions: SEED_PERMISSIONS.filter((p) => p.groupKey === g.key).map((p) => ({
        key: p.key,
        labels: p.labels,
        descriptionLabels: p.descriptionLabels,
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
  for (const s of POLICY_SECTION_KEYS) {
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
    confirmedChannel: null,
    confirmedAt: null,
    confirmedBy: null,
    isSystem: false,
    templateKey: null,
    policyPriority: 10,
    policy: {},
    policyVersion: 1,
    version: 1,
    everActive: false,
    deleted: false,
    createdAt: at,
    updatedAt: at,
    ...input,
    calculatedChannel,
  };
}

function seedTenant(tenantId: string): TState {
  const t: TState = { roles: [], users: {}, history: [], orgPolicy: {}, orgPolicyVersion: 1, authzVersion: 1 };
  const ws = workspaceOf(tenantId);
  if (ws) {
    ws.roles.forEach((r, i) => {
      const permissionKeys = [...new Set(r.permissions.filter((k) => PERMISSION_BY_KEY.has(k)))];
      const calc = calcChannel(tenantId, permissionKeys);
      const confirmed = r.isSystem ? calc : legacyChannel(r.permissions);
      const status: RoleStatus = !r.isActive ? 'INACTIVE' : calc === 'NONE' ? 'DRAFT' : confirmed === calc ? 'ACTIVE' : 'RECONFIRMATION_REQUIRED';
      t.roles.push({
        ...newRole(tenantId, { id: r.id, key: uniqueKey(t.roles, toKey(r.name)), name: r.name, dataScope: r.dataScope, permissionKeys }),
        description: r.description || null,
        status,
        confirmedChannel: confirmed,
        confirmedAt: r.createdAt,
        confirmedBy: 'Migration',
        isSystem: r.isSystem,
        policyPriority: r.isSystem ? 100 : (ws.roles.length - i) * 10,
        policy: onlySections(r.policyOverride),
        everActive: true,
        createdAt: r.createdAt,
        updatedAt: r.createdAt,
      });
    });
    for (const e of ws.employees) t.users[e.id] = seedUserFromWs(ws, t, e.id);
    // Organization policy = what the sample organization changed from the built-in defaults.
    const defaults = flattenPolicy(defaultPolicy());
    const org = flattenPolicy(onlySections(ws.policies));
    t.orgPolicy = unflattenPolicy(Object.fromEntries(Object.entries(org).filter(([k, v]) => JSON.stringify(defaults[k]) !== JSON.stringify(v))));
  } else {
    for (const key of ['ORG_ADMIN', 'MANAGER', 'FIELD_EMPLOYEE']) {
      const tpl = SEED_TEMPLATES.find((x) => x.key === key)!;
      const keys = tpl.permissionKeys.filter(selectableIn(tenantId));
      const calc = calcChannel(tenantId, keys);
      t.roles.push({
        ...newRole(tenantId, { key, name: tpl.labels.en, dataScope: tpl.dataScope as DataScope, permissionKeys: keys }),
        description: tpl.descriptionLabels.en,
        status: 'ACTIVE',
        confirmedChannel: calc,
        confirmedBy: 'Migration',
        confirmedAt: nowIso(),
        isSystem: true,
        templateKey: key,
        policyPriority: key === 'ORG_ADMIN' ? 100 : 50,
        everActive: true,
      });
    }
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
    policyVersion: 1,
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
  t.users[userId] = { roleIds: row.roleKeys.map((k) => t.roles.find((r) => r.key === k && !r.deleted)?.id).filter((x): x is string => Boolean(x)), version: 1, reportsToUserId: null, policy: {}, policyVersion: 1 };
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

export function authzOf(tenantId: string, userId: string): MockAuthz {
  const t = tenant(tenantId);
  const roles = grantingRoles(tenantId, userId);
  const permissions = [...new Set(roles.flatMap((r) => r.permissionKeys))].sort();
  return {
    permissions,
    channels: unionChannels(roles.map((r) => r.confirmedChannel)),
    dataScope: broadestScope(roles.map((r) => r.dataScope)),
    roles: roles.map((r) => ({ key: r.key, name: r.name })),
    authzVersion: t.authzVersion,
  };
}

/** Users the actor may see (§5, interim implementation on `reportsToUserId`). */
function visibleUserIds(tenantId: string, actorId: string): Set<string> | 'ALL' {
  const scope = authzOf(tenantId, actorId).dataScope;
  if (scope === 'ORG') return 'ALL';
  const out = new Set([actorId]);
  if (scope === 'OWN') return out;
  const t = tenant(tenantId);
  const all = allUserIds(tenantId);
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of all) {
      if (out.has(id)) continue;
      const boss = userOf(tenantId, id)?.reportsToUserId;
      if (boss && out.has(boss)) {
        out.add(id);
        grew = true;
      }
    }
  }
  void t;
  return out;
}

function allUserIds(tenantId: string): string[] {
  return mockTenantUsers(tenantId).map((u) => u.id);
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
        const extra = i >= 0 ? d.roles[i].permissions.filter((k) => !PERMISSION_BY_KEY.has(k)) : [];
        const next: Partial<WsRole> = {
          name: r.name,
          description: r.description ?? '',
          dataScope: r.dataScope,
          permissions: [...r.permissionKeys, ...extra],
          isActive: roleGrants(r.status),
          policyOverride: r.policy as WsRole['policyOverride'],
        };
        if (i >= 0) Object.assign(d.roles[i], next);
        else d.roles.push({ id: r.id, isSystem: r.isSystem, color: ROLE_COLORS[d.roles.length % ROLE_COLORS.length], createdAt: r.createdAt, ...(next as Omit<WsRole, 'id' | 'isSystem' | 'color' | 'createdAt'>) });
      }
      for (const [id, u] of Object.entries(t.users)) {
        const e = d.employees.find((x) => x.id === id);
        if (!e) continue;
        e.roleIds = [...u.roleIds];
        e.policyOverride = u.policy as typeof e.policyOverride;
      }
      const eff = mergePolicy({ defaults: defaultPolicy(), org: t.orgPolicy, roles: [], user: null }).effective;
      for (const s of POLICY_SECTION_KEYS) (d.policies as unknown as Record<string, unknown>)[s] = { ...(DEFAULT_POLICIES as unknown as Record<string, object>)[s], ...eff[s] };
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
    calculatedChannel: r.calculatedChannel,
    confirmedChannel: r.confirmedChannel,
    channel: r.confirmedChannel ?? 'NONE',
    isSystem: r.isSystem,
    templateKey: r.templateKey,
    permissionCount: r.permissionKeys.length,
    userCount: holders(tenantId, r.id).length,
    version: r.version,
    updatedAt: r.updatedAt,
  };
}

function roleDetail(tenantId: string, r: MRole) {
  return { ...roleRow(tenantId, r), permissionKeys: [...r.permissionKeys], policyOverrides: r.policy, policyPriority: r.policyPriority, confirmedAt: r.confirmedAt, confirmedBy: r.confirmedBy };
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
    roleKeys: u.roleIds.map((id) => t.roles.find((r) => r.id === id)?.key).filter(Boolean) as string[],
    roles: u.roleIds
      .map((id) => t.roles.find((r) => r.id === id && !r.deleted))
      .filter((r): r is MRole => Boolean(r))
      .map((r) => ({ id: r.id, key: r.key, name: r.name, status: r.status })),
    channels: az.channels,
    dataScope: az.dataScope,
    permissions: az.permissions,
    reportsToUserId: u.reportsToUserId,
    reportsTo: u.reportsToUserId && boss ? { id: u.reportsToUserId, name: boss } : null,
    version: u.version,
    lastLoginAt: row?.lastLoginAt ?? null,
  };
}

/* ---------------- install ---------------- */
export function installRbacMock(server: MockServer, auth: RbacMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockRbacState>(KEY)) || { tenants: {} };
  setMockAuthzProvider({ authz: authzOf });
  setMockRoleKeyCheck((tid, key) => liveRoles(tenant(tid)).some((r) => r.key === key && roleGrants(r.status)));

  const requestChannel = (req: MockRequest): LoginChannel => (['android', 'ios'].includes((req.headers.get('X-App-Platform') ?? 'web').toLowerCase()) ? 'MOBILE' : 'WEB');
  const channelAllows = (c: PermissionChannel, req: MockRequest) => c === 'BOTH' || c === 'PLATFORM' || c === requestChannel(req);

  /** §7: every listed permission (all of), checked from the database (here: the mock state) on every request. */
  const need = (req: MockRequest, ...keys: string[]) => {
    const c = auth.tenantCaller(req);
    const az = authzOf(c.tenantId, c.userId);
    for (const k of keys) {
      if (!az.permissions.includes(k)) throw err('FORBIDDEN', `Requires the ${k} permission`, 403, { permission: k });
      const p = PERMISSION_BY_KEY.get(k);
      if (p && !channelAllows(p.channel, req)) throw err('CHANNEL_NOT_ALLOWED', `${k} is not available on this channel`, 403, { permission: k });
    }
    const t = tenant(c.tenantId);
    const ws = workspaceOf(c.tenantId);
    const name = mockTenantUsers(c.tenantId).find((u) => u.id === c.userId)?.name ?? ws?.employees.find((e) => e.id === c.userId)?.fullName ?? 'Organization admin';
    return { ...c, t, az, actor: { id: c.userId, name } };
  };
  const reasonOf = (b: Record<string, unknown>) => {
    const reason = str(b.reason);
    if (reason.length < REASON_MIN) throw invalid('reason', `At least ${REASON_MIN} characters`);
    return reason;
  };
  const checkVersion = (b: Record<string, unknown>, current: number) => {
    if (typeof b.version !== 'number') throw invalid('version', 'Required');
    if (b.version !== current) throw err('CONFLICT', 'Version conflict', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
  };
  const roleOr404 = (t: TState, id: string) => {
    const r = t.roles.find((x) => x.id === id && !x.deleted);
    if (!r) throw err('NOT_FOUND', 'Role not found', 404);
    return r;
  };
  const validateKeys = (tenantId: string, keys: unknown): string[] => {
    if (!Array.isArray(keys)) throw invalid('permissionKeys', 'Required');
    const sel = selectableIn(tenantId);
    keys.forEach((k, i) => {
      if (typeof k !== 'string' || PLATFORM_PERMISSION_KEYS.includes(k)) throw invalid(`permissionKeys.${i}`, `${String(k)} cannot be given to an organization role`, 'PLATFORM_PERMISSION');
      if (!PERMISSION_BY_KEY.has(k)) throw invalid(`permissionKeys.${i}`, `Unknown permission ${k}`, 'UNKNOWN_PERMISSION');
      if (!sel(k)) throw invalid(`permissionKeys.${i}`, `${k} belongs to a module that is not enabled`, 'MODULE_NOT_ENABLED');
    });
    return [...new Set(keys as string[])];
  };
  const record = (t: TState, r: MRole, action: string, reason: string | null, actor: { id: string; name: string }) => {
    t.history.unshift({
      id: uuid(),
      roleId: r.id,
      version: r.version,
      action,
      reason,
      actor,
      createdAt: nowIso(),
      snapshot: { name: r.name, status: r.status, dataScope: r.dataScope, calculatedChannel: r.calculatedChannel, confirmedChannel: r.confirmedChannel, permissionKeys: [...r.permissionKeys] },
    });
  };
  /** Bump versions, end sessions on channels users no longer have, mirror into the workspace. */
  const commit = (tenantId: string, affectedUsers: string[]): number => {
    const t = tenant(tenantId);
    t.authzVersion++;
    let revoked = 0;
    for (const uid of new Set(affectedUsers)) revoked += auth.revokeTenantSessions?.(tenantId, uid, authzOf(tenantId, uid).channels) ?? 0;
    save();
    mirror(tenantId);
    return revoked;
  };
  const touch = (r: MRole) => {
    r.version++;
    r.updatedAt = nowIso();
  };
  const applyPermissions = (tenantId: string, r: MRole, keys: string[]) => {
    r.permissionKeys = keys;
    r.calculatedChannel = calcChannel(tenantId, keys);
    if (r.status === 'DRAFT' && keys.length) r.status = 'PENDING_CHANNEL_CONFIRMATION';
    else if (r.status === 'PENDING_CHANNEL_CONFIRMATION' && !keys.length) r.status = 'DRAFT';
    else if (r.status === 'ACTIVE' && r.calculatedChannel !== r.confirmedChannel) r.status = 'RECONFIRMATION_REQUIRED';
    else if (r.status === 'RECONFIRMATION_REQUIRED' && r.calculatedChannel === r.confirmedChannel) r.status = 'ACTIVE';
  };
  const scopeOf = (v: unknown, path = 'dataScope'): DataScope => {
    if (!['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG'].includes(String(v))) throw invalid(path, 'Choose a data scope');
    return v as DataScope;
  };
  const newKey = (t: TState, v: unknown) => {
    const key = str(v).toUpperCase();
    if (!ROLE_KEY_RE.test(key)) throw invalid('key', 'Use 2–40 capital letters, digits or _ starting with a letter');
    if (t.roles.some((r) => r.key === key)) throw err('DUPLICATE', 'A role with this key already exists', 409, { field: 'key' });
    return key;
  };
  const policyBody = (b: Record<string, unknown>): PartialPolicy => {
    const p = b.policy;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw invalid('policy', 'Required');
    const issues = validatePolicy(p as PartialPolicy);
    if (issues.length) throw err('VALIDATION_FAILED', 'Invalid policy', 400, issues.map((i) => ({ path: `policy.${i.path}`, message: i.message })));
    return unflattenPolicy(flattenPolicy(p as PartialPolicy));
  };
  const scopedUser = (c: { tenantId: string; userId: string }, id: string) => {
    const vis = visibleUserIds(c.tenantId, c.userId);
    if (!userOf(c.tenantId, id) || (vis !== 'ALL' && !vis.has(id))) throw err('NOT_FOUND', 'User not found', 404);
    return userOf(c.tenantId, id)!;
  };
  const effectiveFor = (tenantId: string, userId: string) => {
    const t = tenant(tenantId);
    const u = userOf(tenantId, userId)!;
    return mergePolicy({ defaults: defaultPolicy(), org: t.orgPolicy, roles: grantingRoles(tenantId, userId).map((r) => ({ key: r.key, policyPriority: r.policyPriority, policy: r.policy })), user: u.policy });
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
        permissionKeys: x.permissionKeys,
        calculatedChannel: calcChannel(c.tenantId, x.permissionKeys.filter(sel)),
      }));
    })
    .on('GET', '/admin/roles/matrix', (req) => {
      const c = need(req, 'role.record.view');
      return { permissions: SEED_PERMISSIONS.map((p) => p.key), roles: liveRoles(c.t).map((r) => ({ id: r.id, key: r.key, name: r.name, status: r.status, permissionKeys: [...r.permissionKeys] })) };
    })
    .on('GET', '/admin/roles', (req) => {
      const c = need(req, 'role.record.view');
      return liveRoles(c.t).map((r) => roleRow(c.tenantId, r));
    })
    .on('POST', '/admin/roles/from-template', (req) => {
      const c = need(req, 'role.record.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const tpl = SEED_TEMPLATES.find((x) => x.key === str(b.templateKey) && !x.platformOnly);
      if (!tpl) throw invalid('templateKey', 'Unknown template');
      const key = b.key ? newKey(c.t, b.key) : uniqueKey(c.t.roles, tpl.key);
      const name = str(b.name) || tpl.labels.en;
      const keys = tpl.permissionKeys.filter(selectableIn(c.tenantId));
      const r = newRole(c.tenantId, { key, name, description: tpl.descriptionLabels.en, dataScope: tpl.dataScope as DataScope, permissionKeys: keys, templateKey: tpl.key });
      c.t.roles.push(r);
      record(c.t, r, 'role.created_from_template', reason, c.actor);
      commit(c.tenantId, []);
      return roleDetail(c.tenantId, r);
    })
    .on('POST', '/admin/roles', (req) => {
      const c = need(req, 'role.record.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const key = newKey(c.t, b.key);
      const name = str(b.name);
      if (name.length < 2) throw invalid('name', 'At least 2 characters');
      const r = newRole(c.tenantId, { key, name, description: str(b.description) || null, dataScope: scopeOf(b.dataScope), permissionKeys: validateKeys(c.tenantId, b.permissionKeys) });
      c.t.roles.push(r);
      record(c.t, r, 'role.created', reason, c.actor);
      commit(c.tenantId, []);
      return roleDetail(c.tenantId, r);
    })
    .on('GET', '/admin/roles/:id/history', (req) => {
      const c = need(req, 'role.record.view');
      roleOr404(c.t, req.params.id);
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(req.query.get('pageSize')) || 20));
      return mockPage(
        c.t.history.filter((h) => h.roleId === req.params.id).map((h) => ({ ...h, actorUserId: h.actor.id })),
        page,
        pageSize,
      );
    })
    .on('GET', '/admin/roles/:id/policy-overrides', (req) => {
      const c = need(req, 'org.profile.view');
      const r = roleOr404(c.t, req.params.id);
      return { policy: r.policy, version: r.policyVersion, updatedAt: r.updatedAt };
    })
    .on('PUT', '/admin/roles/:id/policy-overrides', (req) => {
      const c = need(req, 'org.policy.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      reasonOf(b);
      checkVersion(b, r.policyVersion);
      r.policy = policyBody(b);
      r.policyVersion++;
      r.updatedAt = nowIso();
      commit(c.tenantId, []);
      return { policy: r.policy, version: r.policyVersion, updatedAt: r.updatedAt };
    })
    .on('POST', '/admin/roles/:id/clone', (req) => {
      const c = need(req, 'role.record.manage');
      const src = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const key = newKey(c.t, b.key);
      const name = str(b.name);
      if (name.length < 2) throw invalid('name', 'At least 2 characters');
      const keys = src.permissionKeys.filter(selectableIn(c.tenantId));
      const r = newRole(c.tenantId, { key, name, description: src.description, dataScope: src.dataScope, permissionKeys: keys, policy: structuredClone(src.policy), policyPriority: src.policyPriority });
      c.t.roles.push(r);
      record(c.t, r, 'role.cloned', reason, c.actor);
      commit(c.tenantId, []);
      return roleDetail(c.tenantId, r);
    })
    .on('POST', '/admin/roles/:id/confirm-channel', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.status !== 'PENDING_CHANNEL_CONFIRMATION' && r.status !== 'RECONFIRMATION_REQUIRED') throw err('INVALID_TRANSITION', 'Nothing to confirm', 409, { from: r.status, reason: 'NOTHING_TO_CONFIRM' });
      if (r.calculatedChannel === 'NONE') throw invalid('channel', 'Give the role at least one permission first', 'NO_PERMISSIONS');
      if (str(b.channel) !== r.calculatedChannel) throw err('CONFLICT', 'The calculated channel changed', 409, { reason: 'CHANNEL_CHANGED', calculatedChannel: r.calculatedChannel });
      r.confirmedChannel = r.calculatedChannel;
      r.confirmedAt = nowIso();
      r.confirmedBy = c.actor.name;
      r.status = 'ACTIVE';
      r.everActive = true;
      touch(r);
      record(c.t, r, 'role.channel_confirmed', reason, c.actor);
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
      if (r.status === 'INACTIVE') throw err('INVALID_TRANSITION', 'Already inactive', 409, { from: r.status });
      const users = holders(c.tenantId, r.id);
      const target = str(b.reassignToRoleId);
      if (users.length && !target) throw err('INVALID_TRANSITION', 'Role is held by users', 409, { reason: 'ROLE_IN_USE', userCount: users.length });
      if (target) {
        const to = c.t.roles.find((x) => x.id === target && !x.deleted);
        if (!to || to.id === r.id || !roleGrants(to.status)) throw invalid('reassignToRoleId', 'Choose another active role');
        for (const id of users) {
          const u = userOf(c.tenantId, id)!;
          u.roleIds = [...new Set(u.roleIds.map((x) => (x === r.id ? to.id : x)))];
          u.version++;
        }
      }
      r.status = 'INACTIVE';
      touch(r);
      record(c.t, r, 'role.deactivated', reason, c.actor);
      const revokedSessions = commit(c.tenantId, users);
      return { ...roleDetail(c.tenantId, r), revokedSessions };
    })
    .on('POST', '/admin/roles/:id/activate', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.status !== 'INACTIVE') throw err('INVALID_TRANSITION', 'Only an inactive role can be activated', 409, { from: r.status });
      r.calculatedChannel = calcChannel(c.tenantId, r.permissionKeys);
      r.status = r.confirmedChannel && r.confirmedChannel === r.calculatedChannel ? 'ACTIVE' : r.permissionKeys.length ? 'PENDING_CHANNEL_CONFIRMATION' : 'DRAFT';
      touch(r);
      record(c.t, r, 'role.activated', reason, c.actor);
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
      checkVersion(b, r.version);
      if (b.name !== undefined) {
        if (str(b.name).length < 2) throw invalid('name', 'At least 2 characters');
        r.name = str(b.name);
      }
      if (b.description !== undefined) r.description = str(b.description) || null;
      if (b.dataScope !== undefined) r.dataScope = scopeOf(b.dataScope);
      if (b.permissionKeys !== undefined) applyPermissions(c.tenantId, r, validateKeys(c.tenantId, b.permissionKeys));
      touch(r);
      record(c.t, r, 'role.updated', reason, c.actor);
      const revokedSessions = commit(c.tenantId, holders(c.tenantId, r.id));
      return { ...roleDetail(c.tenantId, r), revokedSessions };
    })
    .on('DELETE', '/admin/roles/:id', (req) => {
      const c = need(req, 'role.record.manage');
      const r = roleOr404(c.t, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (r.isSystem) throw err('INVALID_TRANSITION', 'System roles cannot be deleted', 409, { reason: 'SYSTEM_ROLE' });
      const users = holders(c.tenantId, r.id).length;
      if (users) throw err('INVALID_TRANSITION', 'Role is held by users', 409, { reason: 'ROLE_IN_USE', userCount: users });
      if (r.everActive) throw err('INVALID_TRANSITION', 'A role that was ever active is deactivated, not deleted', 409, { reason: 'WAS_ACTIVE' });
      r.deleted = true;
      touch(r);
      record(c.t, r, 'role.deleted', reason, c.actor);
      const revokedSessions = commit(c.tenantId, []);
      return { deleted: true, id: r.id, revokedSessions };
    })

    /* ---------- §4 users ---------- */
    .on('GET', '/admin/users', (req) => {
      const c = need(req, 'employee.record.view');
      const vis = visibleUserIds(c.tenantId, c.userId);
      const q = (req.query.get('search') ?? '').trim().toLowerCase();
      const st = req.query.get('status');
      const rows = mockTenantUsers(c.tenantId)
        .filter((u) => (vis === 'ALL' || vis.has(u.id)) && (!st || u.status === st) && (!q || [u.name, u.employeeCode, u.mobile, u.email ?? ''].some((v) => v.toLowerCase().includes(q))))
        .map((u) => {
          const m = userOf(c.tenantId, u.id);
          return { ...u, roleKeys: m ? (m.roleIds.map((id) => c.t.roles.find((r) => r.id === id && !r.deleted)?.key).filter(Boolean) as string[]) : u.roleKeys };
        });
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = Math.min(500, Math.max(1, Number(req.query.get('pageSize')) || 20));
      return mockPage(rows, page, pageSize);
    })
    .on('GET', '/admin/users/:id/policy-overrides', (req) => {
      const c = need(req, 'org.profile.view');
      const u = scopedUser(c, req.params.id);
      return { policy: u.policy, version: u.policyVersion, updatedAt: null };
    })
    .on('PUT', '/admin/users/:id/policy-overrides', (req) => {
      const c = need(req, 'org.policy.manage');
      const u = scopedUser(c, req.params.id);
      const b = body(req);
      reasonOf(b);
      checkVersion(b, u.policyVersion);
      u.policy = policyBody(b);
      u.policyVersion++;
      commit(c.tenantId, []);
      return { policy: u.policy, version: u.policyVersion, updatedAt: nowIso() };
    })
    .on('GET', '/admin/users/:id/effective-policy', (req) => {
      const c = need(req, 'org.profile.view');
      scopedUser(c, req.params.id);
      return effectiveFor(c.tenantId, req.params.id);
    })
    .on('PUT', '/admin/users/:id/roles', (req) => {
      const c = need(req, 'employee.record.edit', 'role.record.view');
      const u = scopedUser(c, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      checkVersion(b, u.version);
      const ids = Array.isArray(b.roleIds) ? [...new Set(b.roleIds.map(String))] : [];
      if (!ids.length) throw invalid('roleIds', 'Choose at least one role');
      ids.forEach((id, i) => {
        const r = c.t.roles.find((x) => x.id === id && !x.deleted);
        if (!r || !roleGrants(r.status)) throw invalid(`roleIds.${i}`, 'Only active roles can be assigned', 'ROLE_NOT_ACTIVE');
      });
      if (req.params.id === c.userId && c.az.permissions.includes('role.record.manage')) {
        const keeps = ids.some((id) => c.t.roles.find((r) => r.id === id)?.permissionKeys.includes('role.record.manage'));
        if (!keeps) throw err('CONFLICT', 'You would remove your own role management access', 409, { reason: 'SELF_LOCKOUT' });
      }
      u.roleIds = ids;
      u.version++;
      void reason;
      const revokedSessions = commit(c.tenantId, [req.params.id]);
      const d = userDetail(c.tenantId, req.params.id);
      return { ...d, permissions: d.permissions, revokedSessions };
    })
    .on('GET', '/admin/users/:id', (req) => {
      const c = need(req, 'employee.record.view');
      scopedUser(c, req.params.id);
      return userDetail(c.tenantId, req.params.id);
    })
    .on('PATCH', '/admin/users/:id', (req) => {
      const c = need(req, 'employee.record.edit');
      const u = scopedUser(c, req.params.id);
      const b = body(req);
      reasonOf(b);
      checkVersion(b, u.version);
      if ('reportsToUserId' in b) {
        const to = b.reportsToUserId === null ? null : str(b.reportsToUserId);
        if (to) {
          if (!userOf(c.tenantId, to)) throw invalid('reportsToUserId', 'Unknown user');
          // No cycles: walking up from the new manager must never reach this user.
          let cur: string | null = to;
          const seen = new Set<string>();
          while (cur) {
            if (cur === req.params.id) throw invalid('reportsToUserId', 'This would create a reporting loop', 'CYCLE');
            if (seen.has(cur)) break;
            seen.add(cur);
            cur = userOf(c.tenantId, cur)?.reportsToUserId ?? null;
          }
        }
        u.reportsToUserId = to || null;
      }
      u.version++;
      commit(c.tenantId, []);
      return userDetail(c.tenantId, req.params.id);
    })

    /* ---------- §6 organization policy ---------- */
    .on('GET', '/admin/policies', (req) => {
      const c = need(req, 'org.profile.view');
      return { policy: c.t.orgPolicy, version: c.t.orgPolicyVersion, updatedAt: null };
    })
    .on('PUT', '/admin/policies', (req) => {
      const c = need(req, 'org.policy.manage');
      const b = body(req);
      reasonOf(b);
      checkVersion(b, c.t.orgPolicyVersion);
      c.t.orgPolicy = policyBody(b);
      c.t.orgPolicyVersion++;
      commit(c.tenantId, []);
      return { policy: c.t.orgPolicy, version: c.t.orgPolicyVersion, updatedAt: nowIso() };
    })

    /* ---------- §8 navigation ---------- */
    .on('GET', '/me/navigation', (req) => {
      const c = auth.tenantCaller(req);
      const surface = (req.query.get('surface') ?? 'WEB_ORG') as NavSurface;
      const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
      const modules = mockEnabledModules(c.tenantId);
      const items = seedNavigation().filter((i) => i.surface === surface);
      const visible = (i: SeedNavItem) => (!i.permissionKeys.length || i.permissionKeys.some((k) => perms.has(k))) && (!i.moduleKey || modules === null || modules.has(i.moduleKey));
      const node = (i: SeedNavItem): { key: string; labels: { en: string }; icon: string | null; route: string | null; order: number; children: unknown[] } => ({
        key: i.key,
        labels: i.labels,
        icon: i.icon,
        route: i.route,
        order: i.order,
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
