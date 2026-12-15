/**
 * Phase 4 unit tests: the channelOf mirror against the PHASE4_CONTRACT §2 table, the policy merge and its sources (§6),
 * the server-menu mapping (§8) and the RBAC mock's state machine and rules (§3–§5) that the screens are built against.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { LayoutDashboard, Users } from 'lucide-react';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { platformErrorView } from '@/features/platform/errors';
import { deniedText } from './ui';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import type { NavGroup } from '@/app/nav';
import { broadestScope, channelDelta, channelOf, roleGrants, unionChannels, type PermissionChannel } from './channel';
import { defaultPolicy, flattenPolicy, mergePolicy, rolePrecedence, validatePolicy } from './policy';
import { serverNavToGroups } from './navigation';
import { installRbacMock } from './mock';
import { SEED_PERMISSIONS, SEED_TEMPLATES, seedChannel } from './seed';

const p = (channel: PermissionChannel, selectable = true) => ({ channel, selectable });

describe('channelOf mirrors the contract table (§2)', () => {
  it.each([
    [[], 'NONE'],
    [[p('WEB')], 'WEB'],
    [[p('MOBILE')], 'MOBILE'],
    [[p('BOTH')], 'BOTH'],
    [[p('WEB'), p('MOBILE')], 'BOTH'],
    [[p('WEB'), p('WEB')], 'WEB'],
    [[p('MOBILE'), p('BOTH')], 'BOTH'],
    [[p('PLATFORM')], 'WEB'],
    [[p('PLATFORM'), p('MOBILE')], 'WEB'],
    [[p('PLATFORM'), p('BOTH')], 'WEB'],
    [[p('MOBILE', false)], 'NONE'],
    [[p('WEB'), p('MOBILE', false)], 'WEB'],
    [[p('BOTH', false), p('MOBILE')], 'MOBILE'],
  ] as const)('%j → %s', (perms, expected) => {
    expect(channelOf(perms)).toBe(expected);
  });

  it('user channels are the union of confirmed role channels; NONE/null add nothing', () => {
    expect(unionChannels(['WEB', 'MOBILE'])).toEqual(['WEB', 'MOBILE']);
    expect(unionChannels(['BOTH', null, 'NONE'])).toEqual(['WEB', 'MOBILE']);
    expect(unionChannels([null, 'NONE'])).toEqual([]);
  });

  it('channelDelta lists what a confirmation adds and removes', () => {
    expect(channelDelta('MOBILE', 'BOTH')).toEqual({ added: ['WEB'], removed: [] });
    expect(channelDelta('BOTH', 'WEB')).toEqual({ added: [], removed: ['MOBILE'] });
    expect(channelDelta(null, 'WEB')).toEqual({ added: ['WEB'], removed: [] });
  });

  it('only ACTIVE and RECONFIRMATION_REQUIRED roles grant; the broadest scope wins', () => {
    expect(['DRAFT', 'PENDING_CHANNEL_CONFIRMATION', 'ACTIVE', 'RECONFIRMATION_REQUIRED', 'INACTIVE'].filter((s) => roleGrants(s as never))).toEqual(['ACTIVE', 'RECONFIRMATION_REQUIRED']);
    expect(broadestScope(['OWN', 'REPORTING_SUBTREE'])).toBe('REPORTING_SUBTREE');
    expect(broadestScope(['TERRITORY_SUBTREE', 'ORG', 'OWN'])).toBe('ORG');
    expect(broadestScope([])).toBe('OWN');
  });

  it('seed catalogue follows I.11.1 and the templates calculate the documented channels', () => {
    expect(seedChannel('portal.mobile.access')).toBe('MOBILE');
    expect(seedChannel('portal.org.access')).toBe('WEB');
    expect(seedChannel('visit.record.create')).toBe('MOBILE');
    expect(seedChannel('customer.record.view')).toBe('BOTH');
    expect(seedChannel('role.record.manage')).toBe('WEB');
    const byKey = new Map(SEED_PERMISSIONS.map((x) => [x.key, x]));
    const calc = (key: string) => channelOf(SEED_TEMPLATES.find((t) => t.key === key)!.permissionKeys.map((k) => ({ channel: byKey.get(k)!.channel, selectable: true })));
    expect(calc('ORG_ADMIN')).toBe('WEB');
    expect(calc('FIELD_EMPLOYEE')).toBe('MOBILE');
    expect(calc('MANAGER')).toBe('BOTH');
  });
});

describe('policy merge with sources (§6)', () => {
  const defaults = defaultPolicy();
  it('Default → Org → Role (priority desc, ties lower key) → User; every value names its source', () => {
    const { effective, sources } = mergePolicy({
      defaults,
      org: { visit: { radiusM: 150 } },
      roles: [
        { key: 'ZETA', policyPriority: 10, policy: { visit: { radiusM: 400 }, gps: { liveSeconds: 60 } } },
        { key: 'ALPHA', policyPriority: 10, policy: { gps: { liveSeconds: 30 } } },
        { key: 'LOW', policyPriority: 1, policy: { gps: { liveSeconds: 300 }, attendance: { lateGraceMin: 5 } } },
      ],
      user: { attendance: { lateGraceMin: 20 } },
    });
    const flat = flattenPolicy(effective);
    expect(flat['visit.radiusM']).toBe(400);
    expect(sources['visit.radiusM']).toBe('ROLE:ZETA');
    // equal priority: the lower key wins
    expect(flat['gps.liveSeconds']).toBe(30);
    expect(sources['gps.liveSeconds']).toBe('ROLE:ALPHA');
    expect(flat['attendance.lateGraceMin']).toBe(20);
    expect(sources['attendance.lateGraceMin']).toBe('USER');
    expect(sources['gps.periodicMinutes']).toBe('DEFAULT');
  });

  it('org value wins over the default when no role or user override exists', () => {
    const { sources } = mergePolicy({ defaults, org: { visit: { radiusM: 150 } }, roles: [], user: null });
    expect(sources['visit.radiusM']).toBe('ORG');
  });

  it('rolePrecedence applies the winner last', () => {
    expect(rolePrecedence([{ key: 'B', policyPriority: 5, policy: {} }, { key: 'A', policyPriority: 5, policy: {} }, { key: 'C', policyPriority: 9, policy: {} }]).map((r) => r.key)).toEqual(['B', 'A', 'C']);
  });

  it('validates kinds and bounds', () => {
    expect(validatePolicy({ visit: { radiusM: 'x' } } as never).map((i) => i.path)).toEqual(['policy.visit.radiusM']);
    expect(validatePolicy({ visit: { radiusM: 1 } })[0].message).toBe('must be at least 25');
    expect(validatePolicy({ nope: { x: 1 } })[0]).toEqual({ path: 'policy.nope.x', message: 'unknown policy field' });
    expect(validatePolicy({ notification: { quietHoursStart: '25:00' } } as never)).toHaveLength(1);
    expect(validatePolicy({ gps: { mode: 'NOPE' } } as never)).toHaveLength(1);
    expect(validatePolicy({ visit: { radiusM: 200 } })).toEqual([]);
  });
});

describe('FORBIDDEN and CHANNEL_NOT_ALLOWED are explained (§7)', () => {
  it('names the missing permission', () => {
    const e = new ApiError({ code: 'FORBIDDEN', status: 403, message: 'x', details: { permission: 'role.record.manage' } });
    expect(platformErrorView(e).message).toMatch(/“.+” permission/);
    expect(platformErrorView(e).message).not.toContain('role.record.manage');
    expect(deniedText(e).body).toContain('organization admin');
  });
  it('says the action belongs to the other channel', () => {
    const e = new ApiError({ code: 'CHANNEL_NOT_ALLOWED', status: 403, message: 'x', details: { permission: 'visit.record.create' } });
    expect(platformErrorView(e).title).toBe('Not available on the web');
    expect(deniedText(e).body).toContain('mobile app');
  });
});

describe('server navigation mapping (§8)', () => {
  const builtIn: NavGroup[] = [{ label: 'Overview', items: [{ key: 'org-dash', label: 'Dashboard', to: '/org', icon: LayoutDashboard, end: true, badge: 'approvals' }] }];
  it('reuses built-in items by key and maps unknown items with the server label and icon', () => {
    const groups = serverNavToGroups(
      [
        { key: 'g1', labels: { en: 'Overview' }, icon: null, route: null, order: 10, permissionKeys: [], moduleKey: null, children: [{ key: 'org-dash', labels: { en: 'Dashboard' }, icon: 'LayoutDashboard', route: '/org', order: 10, permissionKeys: [], moduleKey: null, children: [] }] },
        { key: 'g2', labels: { en: 'New things' }, icon: null, route: null, order: 20, permissionKeys: [], moduleKey: null, children: [{ key: 'x-new', labels: { en: 'Brand new' }, icon: 'Unknown', route: '/org/new', order: 10, permissionKeys: [], moduleKey: null, children: [] }] },
        { key: 'g3', labels: { en: 'Empty' }, icon: null, route: null, order: 30, permissionKeys: [], moduleKey: null, children: [] },
      ],
      builtIn,
    );
    expect(groups).toHaveLength(2);
    expect(groups[0].items[0]).toBe(builtIn[0].items[0]);
    expect(groups[1]).toMatchObject({ label: 'New things', items: [{ key: 'x-new', label: 'Brand new', to: '/org/new' }] });
    expect(groups[1].items[0].icon).not.toBe(Users);
  });
});

/* ---------------- the mock the screens run against ---------------- */
const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
installRbacMock(server, { tenantCaller: () => ({ ...caller, viaToken: false }) }, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; details?: unknown; status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
type Role = { id: string; key: string; status: string; version: number; calculatedChannel: string; confirmedChannel: string | null; userCount: number; permissionKeys: string[] };

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  const admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!;
  caller = { tenantId: 'ten_nova', userId: admin.id };
});

describe('RBAC mock — role state machine (§3)', () => {
  it('create → PENDING → confirm (CHANNEL_CHANGED on a stale channel) → ACTIVE → change → RECONFIRMATION_REQUIRED', async () => {
    const created = (await api.post<Role>('/admin/roles/from-template', { templateKey: 'FIELD_EMPLOYEE', key: 'UNIT_FIELD', name: 'Unit field', reason: 'unit test' })).data;
    expect(created.status).toBe('PENDING_CHANNEL_CONFIRMATION');
    expect(created.calculatedChannel).toBe('MOBILE');
    expect(created.confirmedChannel).toBeNull();

    const stale = await fail(api.post(`/admin/roles/${created.id}/confirm-channel`, { channel: 'WEB', reason: 'unit test', version: created.version }));
    expect(stale.code).toBe('CONFLICT');
    expect(stale.details).toMatchObject({ reason: 'CHANNEL_CHANGED' });

    const active = (await api.post<Role>(`/admin/roles/${created.id}/confirm-channel`, { channel: 'MOBILE', reason: 'unit test', version: created.version })).data;
    expect(active.status).toBe('ACTIVE');
    expect(active.confirmedChannel).toBe('MOBILE');

    const conflict = await fail(api.patch(`/admin/roles/${created.id}`, { permissionKeys: active.permissionKeys, reason: 'unit test', version: created.version }));
    expect(conflict.code).toBe('CONFLICT');

    const changed = (await api.patch<Role>(`/admin/roles/${created.id}`, { permissionKeys: [...active.permissionKeys, 'report.standard.view'], reason: 'unit test', version: active.version })).data;
    expect(changed.status).toBe('RECONFIRMATION_REQUIRED');
    expect(changed.calculatedChannel).toBe('BOTH');
    expect(changed.confirmedChannel).toBe('MOBILE');

    // A change that keeps the channel keeps the role ACTIVE.
    const back = (await api.post<Role>(`/admin/roles/${created.id}/confirm-channel`, { channel: 'BOTH', reason: 'unit test', version: changed.version })).data;
    const same = (await api.patch<Role>(`/admin/roles/${created.id}`, { permissionKeys: [...back.permissionKeys, 'report.export.run'], reason: 'unit test', version: back.version })).data;
    expect(same.status).toBe('ACTIVE');

    const history = (await api.get<unknown[]>(`/admin/roles/${created.id}/history`)).data;
    expect(history.length).toBeGreaterThanOrEqual(4);
  });

  it('a blank role is a DRAFT and can be deleted; an ever-active role cannot', async () => {
    const draft = (await api.post<Role>('/admin/roles', { key: 'UNIT_DRAFT', name: 'Unit draft', dataScope: 'OWN', permissionKeys: [], reason: 'unit test' })).data;
    expect(draft.status).toBe('DRAFT');
    expect(draft.calculatedChannel).toBe('NONE');
    await api.delete(`/admin/roles/${draft.id}`, { body: { reason: 'unit test', version: draft.version } });
    expect((await fail(api.get(`/admin/roles/${draft.id}`))).code).toBe('NOT_FOUND');

    const dup = await fail(api.post('/admin/roles', { key: 'UNIT_FIELD', name: 'Again', dataScope: 'OWN', permissionKeys: [], reason: 'unit test' }));
    expect(dup.code).not.toBe('OK');
  });

  it('system roles cannot be deactivated; roles in use need a reassignment', async () => {
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const system = roles.find((r) => r.key === 'ORG_ADMIN')!;
    const sys = await fail(api.post(`/admin/roles/${system.id}/deactivate`, { reason: 'unit test', version: system.version }));
    expect(sys.details).toMatchObject({ reason: 'SYSTEM_ROLE' });
    const used = roles.find((r) => r.key !== 'ORG_ADMIN' && r.userCount > 0 && ['ACTIVE', 'RECONFIRMATION_REQUIRED'].includes(r.status))!;
    const inUse = await fail(api.post(`/admin/roles/${used.id}/deactivate`, { reason: 'unit test', version: used.version }));
    expect(inUse.code).toBe('INVALID_TRANSITION');
    expect(inUse.details).toMatchObject({ reason: 'ROLE_IN_USE', userCount: used.userCount });
  });

  it('DELETE answers 409 CONFLICT: SYSTEM_ROLE, ROLE_IN_USE, WAS_ACTIVE (ever confirmed)', async () => {
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const system = roles.find((r) => r.key === 'ORG_ADMIN')!;
    const sys = await fail(api.delete(`/admin/roles/${system.id}`, { body: { reason: 'unit test', version: system.version } }));
    expect(sys).toMatchObject({ code: 'CONFLICT', details: { reason: 'SYSTEM_ROLE' } });
    const used = roles.find((r) => !r.key.startsWith('ORG_') && r.userCount > 0 && !['MANAGER', 'FIELD_EMPLOYEE'].includes(r.key))!;
    expect((await fail(api.delete(`/admin/roles/${used.id}`, { body: { reason: 'unit test', version: used.version } }))).details).toMatchObject({ reason: 'ROLE_IN_USE' });
    const created = (await api.post<Role>('/admin/roles', { key: 'UNIT_WAS', name: 'Unit was', dataScope: 'OWN', permissionKeys: ['portal.mobile.access'], reason: 'unit test' })).data;
    const active = (await api.post<Role>(`/admin/roles/${created.id}/confirm-channel`, { channel: 'MOBILE', reason: 'unit test', version: created.version })).data;
    const off = (await api.post<Role>(`/admin/roles/${active.id}/deactivate`, { reason: 'unit test', version: active.version })).data;
    const was = await fail(api.delete(`/admin/roles/${off.id}`, { body: { reason: 'unit test', version: off.version } }));
    expect(was).toMatchObject({ code: 'CONFLICT', details: { reason: 'WAS_ACTIVE' } });
  });

  it('an ACTIVE role cannot be edited to zero permissions (400, deactivate instead)', async () => {
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const r = roles.find((x) => x.key === 'UNIT_FIELD')!;
    const empty = await fail(api.patch(`/admin/roles/${r.id}`, { permissionKeys: [], reason: 'unit test', version: r.version }));
    expect(empty).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'permissionKeys', message: 'empty' }] });
    expect(platformErrorView(empty).message).toMatch(/at least one permission/);
  });

  it('lists the 8 tenant templates; the history names the actor', async () => {
    const tpl = (await api.get<{ key: string; calculatedChannel: string }[]>('/admin/role-templates')).data;
    expect(tpl.map((x) => x.key)).toEqual(['ORG_ADMIN', 'BUSINESS_HEAD', 'REGIONAL_MANAGER', 'MANAGER', 'TEAM_LEADER', 'FIELD_EMPLOYEE', 'DEALER', 'AUDITOR']);
    const r = (await api.get<Role[]>('/admin/roles')).data.find((x) => x.key === 'UNIT_FIELD')!;
    const h = (await api.get<{ action: string; actorUserId: string; actorName: string | null }[]>(`/admin/roles/${r.id}/history`)).data;
    expect(h.at(-1)).toMatchObject({ action: 'created_from_template', actorUserId: caller.userId });
    expect(h[0].actorName).toBeTruthy();
  });
});

describe('RBAC mock — system roles of an organization (§11 demo roles)', () => {
  it('every organization has ORG_ADMIN (Web), MANAGER (Web + Mobile) and FIELD_EMPLOYEE (Mobile only) with the server keys', async () => {
    const saved = caller;
    caller = { tenantId: 'ten_shakti', userId: 'usr_ten_shakti_1' };
    try {
      const roles = (await api.get<(Role & { isSystem: boolean })[]>('/admin/roles')).data;
      const by = Object.fromEntries(roles.map((r) => [r.key, r]));
      expect(by.ORG_ADMIN).toMatchObject({ isSystem: true, status: 'ACTIVE', confirmedChannel: 'WEB' });
      expect(by.MANAGER).toMatchObject({ isSystem: true, status: 'ACTIVE', confirmedChannel: 'BOTH' });
      expect(by.FIELD_EMPLOYEE).toMatchObject({ isSystem: true, status: 'ACTIVE', confirmedChannel: 'MOBILE' });
      const field = (await api.get<Role>(`/admin/roles/${by.FIELD_EMPLOYEE.id}`)).data;
      expect(field.permissionKeys).toEqual(['att.record.mark', 'customer.field.create', 'exp.claim.submit', 'portal.mobile.access', 'task.record.execute', 'visit.record.create', 'visit.unplanned.create'].filter((k) => field.permissionKeys.includes(k)));
      expect(field.permissionKeys).toContain('portal.mobile.access');
    } finally {
      caller = saved;
    }
  });
});

describe('RBAC mock — users (§4, §5)', () => {
  it('assigning several roles gives the union; pending roles are refused; self-lockout is refused', async () => {
    const ws = getWs('ten_nova');
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const field = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin'))!;
    const user = (await api.get<{ version: number; channels: string[]; roles: { id: string }[]; permissions: string[] }>(`/admin/users/${field.id}`)).data;
    const web = roles.find((r) => r.key === 'ORG_ADMIN')!;
    const both = (await api.put<{ channels: string[]; permissions: string[]; dataScope: string }>(`/admin/users/${field.id}/roles`, { roleIds: [...user.roles.map((r) => r.id), web.id], reason: 'unit test', version: user.version })).data;
    expect(both.channels).toContain('WEB');
    expect(both.dataScope).toBe('ORG');
    expect(both.permissions.length).toBeGreaterThanOrEqual(user.permissions.length);

    const pending = (await api.post<Role>('/admin/roles/from-template', { templateKey: 'AUDITOR', key: 'UNIT_PENDING', reason: 'unit test' })).data;
    const again = (await api.get<{ version: number }>(`/admin/users/${field.id}`)).data;
    const refused = await fail(api.put(`/admin/users/${field.id}/roles`, { roleIds: [pending.id], reason: 'unit test', version: again.version }));
    expect(refused.code).toBe('VALIDATION_FAILED');

    const me = (await api.get<{ version: number }>(`/admin/users/${caller.userId}`)).data;
    const fieldRole = roles.find((r) => r.key === 'UNIT_FIELD')!;
    const lockout = await fail(api.put(`/admin/users/${caller.userId}/roles`, { roleIds: [fieldRole.id], reason: 'unit test', version: me.version }));
    expect(lockout.details).toMatchObject({ reason: 'SELF_LOCKOUT' });
  });

  it('PATCH status: self-deactivation is refused (SELF_LOCKOUT); deactivate and reactivate another user', async () => {
    const self = await fail(api.patch(`/admin/users/${caller.userId}`, { status: 'INACTIVE', reason: 'unit test' }));
    expect(self).toMatchObject({ code: 'CONFLICT', details: { reason: 'SELF_LOCKOUT' } });
    const ws = getWs('ten_nova');
    const other = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const u = (await api.get<{ version: number }>(`/admin/users/${other.id}`)).data;
    const off = (await api.patch<{ status: string; version: number }>(`/admin/users/${other.id}`, { status: 'INACTIVE', reason: 'unit test', version: u.version })).data;
    expect(off.status).toBe('INACTIVE');
    const stale = await fail(api.patch(`/admin/users/${other.id}`, { status: 'ACTIVE', reason: 'unit test', version: u.version }));
    expect(stale).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT' } });
    const on = (await api.patch<{ status: string }>(`/admin/users/${other.id}`, { status: 'ACTIVE', reason: 'unit test' })).data;
    expect(on.status).toBe('ACTIVE');
  });

  it('users export.csv is the scoped list as CSV with the server columns', async () => {
    const file = (await api.get<{ blob: Blob; filename: string | null }>('/admin/users/export.csv', { responseType: 'blob' })).data;
    const text = await file.blob.text();
    expect(text.replace(/^\uFEFF/, '').split(/\r?\n/)[0]).toBe('id,employeeCode,name,mobile,email,status,roleKeys,lastLoginAt,createdAt');
    expect(file.filename).toMatch(/^users-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('a non-manager may not give roles with permissions they lack (no escalation)', async () => {
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const hr = (await api.post<Role>('/admin/roles', { key: 'UNIT_HR', name: 'Unit HR', dataScope: 'ORG', permissionKeys: ['portal.org.access', 'employee.record.view', 'employee.record.edit', 'role.record.view'], reason: 'unit test' })).data;
    const hrOn = (await api.post<Role>(`/admin/roles/${hr.id}/confirm-channel`, { channel: 'WEB', reason: 'unit test', version: hr.version })).data;
    const ws = getWs('ten_nova');
    const [a, b] = ws.employees.filter((e) => e.id !== caller.userId && e.status === 'ACTIVE').slice(-2);
    const ua = (await api.get<{ version: number }>(`/admin/users/${a.id}`)).data;
    await api.put(`/admin/users/${a.id}/roles`, { roleIds: [hrOn.id], reason: 'unit test', version: ua.version });
    const saved = caller;
    caller = { tenantId: 'ten_nova', userId: a.id };
    try {
      const ub = (await api.get<{ version: number }>(`/admin/users/${b.id}`)).data;
      const admin = roles.find((r) => r.key === 'ORG_ADMIN')!;
      const esc = await fail(api.put(`/admin/users/${b.id}/roles`, { roleIds: [admin.id], reason: 'unit test', version: ub.version }));
      expect(esc.code).toBe('FORBIDDEN');
      expect((esc.details as { permission: string }).permission).toBeTruthy();
    } finally {
      caller = saved;
    }
  });

  it('a reporting loop is refused (CYCLE)', async () => {
    const ws = getWs('ten_nova');
    const a = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const b = ws.employees.find((e) => e.id !== caller.userId && e.id !== a.id && e.status === 'ACTIVE')!;
    const ua = (await api.get<{ version: number }>(`/admin/users/${a.id}`)).data;
    await api.patch(`/admin/users/${a.id}`, { reportsToUserId: b.id, reason: 'unit test', version: ua.version });
    const ub = (await api.get<{ version: number }>(`/admin/users/${b.id}`)).data;
    const loop = await fail(api.patch(`/admin/users/${b.id}`, { reportsToUserId: a.id, reason: 'unit test', version: ub.version }));
    expect(loop.code).toBe('VALIDATION_FAILED');
    expect(loop.details).toEqual({ reason: 'CYCLE', path: 'reportsToUserId' });
    expect(platformErrorView(loop).message).toMatch(/reporting loop/);
  });

  it('organization policy: own values, effective values with sources and the 37 field definitions; PUT replaces', async () => {
    type Org = { policy: Record<string, Record<string, unknown>>; effective: Record<string, Record<string, unknown>>; sources: Record<string, string>; fields: { path: string }[]; version: number };
    const org = (await api.get<Org>('/admin/policies')).data;
    expect(org.fields).toHaveLength(37);
    expect(Object.keys(org.sources)).toHaveLength(37);
    const put = (await api.put<Org>('/admin/policies', { policy: { beat: { maxStopsPerDay: 20 } }, reason: 'unit test', version: org.version })).data;
    expect(put.policy).toEqual({ beat: { maxStopsPerDay: 20 } });
    expect(put.sources['beat.maxStopsPerDay']).toBe('ORG');
    expect(put.sources['visit.radiusM']).toBe('DEFAULT');
    expect((await fail(api.put('/admin/policies', { policy: {}, reason: 'unit test', version: org.version }))).details).toMatchObject({ reason: 'VERSION_CONFLICT' });
    const roles = (await api.get<Role[]>('/admin/roles')).data;
    const ro = (await api.get<{ policy: unknown; version: number }>(`/admin/roles/${roles.find((r) => r.key === 'UNIT_FIELD')!.id}/policy-overrides`)).data;
    expect(ro).toEqual({ policy: {}, version: 0 });
  });

  it('navigation: nested items carry permissionKeys and moduleKey; an unknown surface is 400; no portal key → []', async () => {
    const nav = (await api.get<{ key: string; permissionKeys: string[]; moduleKey: string | null; children: { permissionKeys: string[] }[] }[]>('/me/navigation', { query: { surface: 'WEB_ORG' } })).data;
    expect(nav.length).toBeGreaterThan(0);
    expect(nav[0]).toHaveProperty('permissionKeys');
    expect(nav[0]).toHaveProperty('moduleKey');
    expect((await fail(api.get('/me/navigation', { query: { surface: 'NOPE' } }))).code).toBe('VALIDATION_FAILED');
    expect((await api.get<unknown[]>('/me/navigation', { query: { surface: 'MOBILE_TAB' } })).data).toEqual([]);
  });

  it('effective policy reports a source for every field, USER for a personal override', async () => {
    const ws = getWs('ten_nova');
    const u = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const doc = (await api.get<{ version: number }>(`/admin/users/${u.id}/policy-overrides`)).data;
    await api.put(`/admin/users/${u.id}/policy-overrides`, { policy: { visit: { radiusM: 321 } }, reason: 'unit test', version: doc.version });
    const eff = (await api.get<{ effective: Record<string, Record<string, unknown>>; sources: Record<string, string> }>(`/admin/users/${u.id}/effective-policy`)).data;
    expect(eff.effective.visit.radiusM).toBe(321);
    expect(eff.sources['visit.radiusM']).toBe('USER');
    expect(Object.keys(eff.sources).length).toBeGreaterThan(20);
    const bad = await fail(api.put(`/admin/users/${u.id}/policy-overrides`, { policy: { visit: { radiusM: 'far' } }, reason: 'unit test', version: doc.version + 1 }));
    expect(bad.code).toBe('VALIDATION_FAILED');
  });

  it('a caller without the permission gets FORBIDDEN with the permission named', async () => {
    const ws = getWs('ten_nova');
    const field = ws.employees.find((e) => e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin') && e.id !== caller.userId)!;
    const saved = caller;
    caller = { tenantId: 'ten_nova', userId: field.id };
    try {
      const denied = await fail(api.get('/admin/roles/matrix'));
      expect(denied.code).toBe('FORBIDDEN');
      expect(denied.details).toMatchObject({ permission: 'role.record.view' });
      const nav = (await api.get<{ children: { route: string | null }[] }[]>('/me/navigation', { query: { surface: 'WEB_ORG' } })).data;
      expect(nav.flatMap((g) => g.children.map((c) => c.route))).not.toContain('/org/roles');
    } finally {
      caller = saved;
    }
  });
});
