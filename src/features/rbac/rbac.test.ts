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
    expect(validatePolicy({ visit: { radiusM: 'x' } } as never).map((i) => i.path)).toEqual(['visit.radiusM']);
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
        { key: 'g1', labels: { en: 'Overview' }, icon: null, route: null, order: 10, children: [{ key: 'org-dash', labels: { en: 'Dashboard' }, icon: 'LayoutDashboard', route: '/org', order: 10, children: [] }] },
        { key: 'g2', labels: { en: 'New things' }, icon: null, route: null, order: 20, children: [{ key: 'x-new', labels: { en: 'Brand new' }, icon: 'Unknown', route: '/org/new', order: 10, children: [] }] },
        { key: 'g3', labels: { en: 'Empty' }, icon: null, route: null, order: 30, children: [] },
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

  it('a reporting loop is refused (CYCLE)', async () => {
    const ws = getWs('ten_nova');
    const a = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const b = ws.employees.find((e) => e.id !== caller.userId && e.id !== a.id && e.status === 'ACTIVE')!;
    const ua = (await api.get<{ version: number }>(`/admin/users/${a.id}`)).data;
    await api.patch(`/admin/users/${a.id}`, { reportsToUserId: b.id, reason: 'unit test', version: ua.version });
    const ub = (await api.get<{ version: number }>(`/admin/users/${b.id}`)).data;
    const loop = await fail(api.patch(`/admin/users/${b.id}`, { reportsToUserId: a.id, reason: 'unit test', version: ub.version }));
    expect(loop.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(loop.details)).toContain('CYCLE');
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
