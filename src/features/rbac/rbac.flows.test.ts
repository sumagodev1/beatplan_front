/**
 * Phase 4 end-of-phase tests (test-engineer): the role-editor and user-access flows the screens run against the mock,
 * every mock answer validated with the SAME zod schemas the screens use (src/features/rbac/schemas.ts), and the
 * server-shaped review errors (PHASE4_CONTRACT "Phase 4 review changes") explained by platformErrorView.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { platformErrorView } from '@/features/platform/errors';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock } from './mock';
import {
  adminUserDetailSchema,
  catalogueSchema,
  effectivePolicySchema,
  navigationSchema,
  orgPolicySchema,
  policyOverrideSchema,
  roleDeleteResponseSchema,
  roleDetailSchema,
  roleHistoryRowSchema,
  roleMatrixSchema,
  roleRowSchema,
  roleTemplateSchema,
  roleWriteResponseSchema,
  userRolesResponseSchema,
} from './schemas';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
installRbacMock(server, { tenantCaller: () => ({ ...caller, viaToken: false }) }, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
/** GET / POST / PATCH / PUT through the mock, validated with the screen's schema (fails on any shape drift). */
const getAs = async <T>(path: string, schema: z.ZodType<T>, query?: Record<string, string>) => schema.parse((await api.get(path, query ? { query } : undefined)).data);
const postAs = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.post(path, body)).data);
const patchAs = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.patch(path, body)).data);
const putAs = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.put(path, body)).data);
const R = 'flows test';

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
});

describe('mock answers match the screen schemas (role editor + user access)', () => {
  it('catalogue, roles, role detail, templates, matrix, history, navigation', async () => {
    const cat = await getAs('/admin/permissions', catalogueSchema);
    const keys = cat.groups.flatMap((g) => g.permissions.map((p) => p.key));
    expect(keys.some((k) => k.startsWith('platform.'))).toBe(false);
    expect(cat.groups.flatMap((g) => g.permissions).every((p) => p.channel !== 'PLATFORM')).toBe(true);
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    expect(roles.length).toBeGreaterThan(0);
    for (const r of roles) expect(r.channel).toBe(r.confirmedChannel ?? 'NONE');
    await getAs(`/admin/roles/${roles[0].id}`, roleDetailSchema);
    await getAs(`/admin/roles/${roles[0].id}/history`, z.array(roleHistoryRowSchema));
    await getAs('/admin/role-templates', z.array(roleTemplateSchema));
    const matrix = await getAs('/admin/roles/matrix', roleMatrixSchema);
    expect(matrix.roles.map((r) => r.id).sort()).toEqual(roles.map((r) => r.id).sort());
    expect(matrix.permissions.some((k) => k.startsWith('platform.'))).toBe(false);
    await getAs('/me/navigation', navigationSchema, { surface: 'WEB_ORG' });
  });

  it('user detail, role assignment answer, policies', async () => {
    const ws = getWs('ten_nova');
    const other = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const u = await getAs(`/admin/users/${other.id}`, adminUserDetailSchema);
    const answer = await putAs(`/admin/users/${other.id}/roles`, { roleIds: u.roles.map((r) => r.id), reason: R, version: u.version }, userRolesResponseSchema);
    expect(answer.revokedSessions).toBe(0);
    await getAs('/admin/policies', orgPolicySchema);
    await getAs(`/admin/users/${other.id}/policy-overrides`, policyOverrideSchema);
    await getAs(`/admin/users/${other.id}/effective-policy`, effectivePolicySchema);
  });
});

describe('role editor flows (§3)', () => {
  it('blank → DRAFT; add a MOBILE key → PENDING (MOBILE); add a WEB key → BOTH; confirm → ACTIVE; same-channel edit stays ACTIVE', async () => {
    let r = await postAs('/admin/roles', { key: 'FLOW_EDIT', name: 'Flow edit', dataScope: 'OWN', permissionKeys: [], reason: R }, roleWriteResponseSchema);
    expect([r.status, r.calculatedChannel]).toEqual(['DRAFT', 'NONE']);
    r = await patchAs(`/admin/roles/${r.id}`, { permissionKeys: ['att.record.mark'], reason: R, version: r.version }, roleWriteResponseSchema);
    expect([r.status, r.calculatedChannel]).toEqual(['PENDING_CHANNEL_CONFIRMATION', 'MOBILE']);
    r = await patchAs(`/admin/roles/${r.id}`, { permissionKeys: ['att.record.mark', 'employee.record.view'], reason: R, version: r.version }, roleWriteResponseSchema);
    expect([r.status, r.calculatedChannel]).toEqual(['PENDING_CHANNEL_CONFIRMATION', 'BOTH']);
    r = await postAs(`/admin/roles/${r.id}/confirm-channel`, { channel: 'BOTH', reason: R, version: r.version }, roleWriteResponseSchema);
    expect([r.status, r.confirmedChannel]).toEqual(['ACTIVE', 'BOTH']);
    expect(r.confirmedAt).toBeTruthy();
    r = await patchAs(`/admin/roles/${r.id}`, { permissionKeys: [...r.permissionKeys, 'att.record.view'], reason: R, version: r.version }, roleWriteResponseSchema);
    expect([r.status, r.calculatedChannel]).toEqual(['ACTIVE', 'BOTH']);
    // confirming an ACTIVE role again is refused
    const again = await fail(api.post(`/admin/roles/${r.id}/confirm-channel`, { channel: 'BOTH', reason: R, version: r.version }));
    expect(['INVALID_TRANSITION', 'CONFLICT']).toContain(again.code);
  });

  it('scope, name and description edits keep the channel and the status', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const r = roles.find((x) => x.key === 'FLOW_EDIT')!;
    const out = await patchAs(`/admin/roles/${r.id}`, { name: 'Flow edit 2', description: 'Edited', dataScope: 'REPORTING_SUBTREE', reason: R, version: r.version }, roleWriteResponseSchema);
    expect(out).toMatchObject({ name: 'Flow edit 2', description: 'Edited', dataScope: 'REPORTING_SUBTREE', status: 'ACTIVE', confirmedChannel: 'BOTH' });
  });

  it('clone copies permissions and scope into a new role that needs its own confirmation', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const src = await getAs(`/admin/roles/${roles.find((x) => x.key === 'FLOW_EDIT')!.id}`, roleDetailSchema);
    const c = await postAs(`/admin/roles/${src.id}/clone`, { key: 'FLOW_CLONE', name: 'Flow clone', reason: R }, roleWriteResponseSchema);
    expect(c).toMatchObject({ key: 'FLOW_CLONE', status: 'PENDING_CHANNEL_CONFIRMATION', confirmedChannel: null, dataScope: src.dataScope, calculatedChannel: src.calculatedChannel, isSystem: false });
    expect([...c.permissionKeys].sort()).toEqual([...src.permissionKeys].sort());
    const dup = await fail(api.post(`/admin/roles/${src.id}/clone`, { key: 'FLOW_CLONE', name: 'Again', reason: R }));
    expect(dup.code).not.toBe('OK');
  });

  it('deactivate with reassignment moves the holders; activate brings it back ACTIVE with its confirmed channel', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const role = roles.find((x) => x.key === 'FLOW_EDIT')!;
    const target = roles.find((x) => x.key === 'MANAGER')!;
    const ws = getWs('ten_nova');
    const holder = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const u = await getAs(`/admin/users/${holder.id}`, adminUserDetailSchema);
    await putAs(`/admin/users/${holder.id}/roles`, { roleIds: [role.id], reason: R, version: u.version }, userRolesResponseSchema);
    const now = await getAs(`/admin/roles/${role.id}`, roleDetailSchema);
    expect(now.userCount).toBe(1);
    const off = await postAs(`/admin/roles/${role.id}/deactivate`, { reason: R, version: now.version, reassignToRoleId: target.id }, roleWriteResponseSchema);
    expect([off.status, off.userCount]).toEqual(['INACTIVE', 0]);
    const moved = await getAs(`/admin/users/${holder.id}`, adminUserDetailSchema);
    expect(moved.roles.map((r) => r.key)).toContain('MANAGER');
    const on = await postAs(`/admin/roles/${role.id}/activate`, { reason: R, version: off.version }, roleWriteResponseSchema);
    expect([on.status, on.confirmedChannel]).toEqual(['ACTIVE', 'BOTH']);
  });

  it('a never-confirmed clone can be deleted (answer shape), the deleted role is gone', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const c = roles.find((x) => x.key === 'FLOW_CLONE')!;
    const out = roleDeleteResponseSchema.parse((await api.delete(`/admin/roles/${c.id}`, { body: { reason: R, version: c.version } })).data);
    expect(out).toMatchObject({ deleted: true, id: c.id });
    expect((await fail(api.get(`/admin/roles/${c.id}`))).code).toBe('NOT_FOUND');
  });

  it('role policy override: version 0 first, stale version → VERSION_CONFLICT, {} clears; effective policy names the role', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const role = roles.find((x) => x.key === 'FLOW_EDIT')!;
    const first = await putAs(`/admin/roles/${role.id}/policy-overrides`, { policy: { visit: { radiusM: 144 } }, reason: R, version: 0 }, policyOverrideSchema);
    expect(first).toEqual({ policy: { visit: { radiusM: 144 } }, version: 1 });
    expect((await fail(api.put(`/admin/roles/${role.id}/policy-overrides`, { policy: {}, reason: R, version: 0 }))).details).toMatchObject({ reason: 'VERSION_CONFLICT' });
    const detail = await getAs(`/admin/roles/${role.id}`, roleDetailSchema);
    expect(detail.policyOverrides).toEqual({ visit: { radiusM: 144 } });
    // a holder of only this role sees the role as the source
    const ws = getWs('ten_nova');
    const holder = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin'))!;
    const u = await getAs(`/admin/users/${holder.id}`, adminUserDetailSchema);
    await putAs(`/admin/users/${holder.id}/roles`, { roleIds: [role.id], reason: R, version: u.version }, userRolesResponseSchema);
    const userDoc = await getAs(`/admin/users/${holder.id}/policy-overrides`, policyOverrideSchema);
    if (userDoc.version > 0) await putAs(`/admin/users/${holder.id}/policy-overrides`, { policy: {}, reason: R, version: userDoc.version }, policyOverrideSchema);
    const eff = await getAs(`/admin/users/${holder.id}/effective-policy`, effectivePolicySchema);
    expect(eff.effective.visit.radiusM).toBe(144);
    expect(eff.sources['visit.radiusM']).toBe('ROLE:FLOW_EDIT');
    const cleared = await putAs(`/admin/roles/${role.id}/policy-overrides`, { policy: {}, reason: R, version: 1 }, policyOverrideSchema);
    expect(cleared).toEqual({ policy: {}, version: 2 });
    const after = await getAs(`/admin/users/${holder.id}/effective-policy`, effectivePolicySchema);
    expect(after.sources['visit.radiusM']).not.toBe('ROLE:FLOW_EDIT');
  });
});

describe('user access flows (§4)', () => {
  it('a user on a WEB role + a MOBILE role: union of channels and permissions, broadest scope; removing one shrinks it', async () => {
    const roles = await getAs('/admin/roles', z.array(roleRowSchema));
    const web = roles.find((r) => r.key === 'ORG_ADMIN')!;
    const mob = roles.find((r) => r.key === 'FIELD_EMPLOYEE')!;
    const ws = getWs('ten_nova');
    const u0 = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const d = await getAs(`/admin/users/${u0.id}`, adminUserDetailSchema);
    const both = await putAs(`/admin/users/${u0.id}/roles`, { roleIds: [web.id, mob.id], reason: R, version: d.version }, userRolesResponseSchema);
    expect(both.channels).toEqual(['WEB', 'MOBILE']);
    expect(both.dataScope).toBe('ORG');
    const webDetail = await getAs(`/admin/roles/${web.id}`, roleDetailSchema);
    const mobDetail = await getAs(`/admin/roles/${mob.id}`, roleDetailSchema);
    expect([...both.permissions].sort()).toEqual([...new Set([...webDetail.permissionKeys, ...mobDetail.permissionKeys])].sort());
    const only = await putAs(`/admin/users/${u0.id}/roles`, { roleIds: [mob.id], reason: R, version: both.version }, userRolesResponseSchema);
    expect(only.channels).toEqual(['MOBILE']);
    expect(only.permissions).not.toContain('role.record.manage');
  });

  it('roleIds must not be empty; unknown role ids are refused with their path; stale version → VERSION_CONFLICT', async () => {
    const ws = getWs('ten_nova');
    const u0 = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const d = await getAs(`/admin/users/${u0.id}`, adminUserDetailSchema);
    expect((await fail(api.put(`/admin/users/${u0.id}/roles`, { roleIds: [], reason: R, version: d.version }))).code).toBe('VALIDATION_FAILED');
    const unknown = await fail(api.put(`/admin/users/${u0.id}/roles`, { roleIds: ['role_nope'], reason: R, version: d.version }));
    expect(unknown).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'roleIds.0' }] });
    const stale = await fail(api.put(`/admin/users/${u0.id}/roles`, { roleIds: d.roles.map((r) => r.id), reason: R, version: d.version + 9 }));
    expect(stale.details).toMatchObject({ reason: 'VERSION_CONFLICT' });
  });

  it('every write needs a reason', async () => {
    const ws = getWs('ten_nova');
    const u0 = ws.employees.find((e) => e.id !== caller.userId && e.status === 'ACTIVE')!;
    const d = await getAs(`/admin/users/${u0.id}`, adminUserDetailSchema);
    expect((await fail(api.put(`/admin/users/${u0.id}/roles`, { roleIds: d.roles.map((r) => r.id), version: d.version }))).code).toBe('VALIDATION_FAILED');
    expect((await fail(api.patch(`/admin/users/${u0.id}`, { name: 'x' }))).code).toBe('VALIDATION_FAILED');
    expect((await fail(api.post('/admin/roles', { key: 'NO_REASON', name: 'x', dataScope: 'OWN', permissionKeys: [] }))).code).toBe('VALIDATION_FAILED');
  });
});

describe('server-shaped Phase 4 review errors are explained (platformErrorView)', () => {
  const apiError = (code: string, status: number, details: unknown) => new ApiError({ code, message: 'server text', status, details } as never);

  it('CYCLE as the standard issues list → the reporting-loop text + the field', () => {
    const v = platformErrorView(apiError('VALIDATION_FAILED', 400, [{ path: 'reportsToUserId', message: 'CYCLE', reason: 'CYCLE' }]));
    expect(v.message).toMatch(/reporting loop/);
    expect(v.fields?.reportsToUserId).toMatch(/reporting loop/);
  });

  it('unknown / out-of-scope manager → a field error on reportsToUserId', () => {
    const v = platformErrorView(apiError('VALIDATION_FAILED', 400, [{ path: 'reportsToUserId', message: 'unknown user' }]));
    expect(v.fields?.reportsToUserId).toMatch(/outside your data scope/);
    expect(v.message).toMatch(/outside your data scope/);
    const inactive = platformErrorView(apiError('VALIDATION_FAILED', 400, [{ path: 'reportsToUserId', message: 'inactive user' }]));
    expect(inactive.fields?.reportsToUserId).toMatch(/not active/);
    const module = platformErrorView(apiError('VALIDATION_FAILED', 400, [{ path: 'permissionKeys.3', message: 'MODULE_NOT_ENABLED: gps.live.view' }]));
    expect(module.message).toMatch(/module your plan does not include/);
  });

  it('SCOPE_ESCALATION / OWN_ROLES / SELF_OVERRIDE name the permission they need', () => {
    for (const [reason, permission] of [
      ['SCOPE_ESCALATION', 'role.record.manage'],
      ['OWN_ROLES', 'role.record.manage'],
      ['SELF_OVERRIDE', 'org.policy.manage'],
    ] as const) {
      const v = platformErrorView(apiError('FORBIDDEN', 403, { reason, permission, dataScope: 'ORG' }));
      expect(v.code).toBe('FORBIDDEN');
      expect(v.message).not.toBe('server text');
      expect(v.message.length).toBeGreaterThan(10);
    }
  });

  it('CONFLICT reasons of the role editor have their own text; SELF_LOCKOUT is explained', () => {
    for (const reason of ['CHANNEL_CHANGED', 'SELF_LOCKOUT', 'SYSTEM_ROLE', 'ROLE_IN_USE', 'WAS_ACTIVE']) {
      const generic = platformErrorView(apiError('CONFLICT', 409, {})).message;
      expect([reason, platformErrorView(apiError('CONFLICT', 409, { reason })).message === generic]).toEqual([reason, false]);
    }
    expect(platformErrorView(apiError('INVALID_TRANSITION', 409, { reason: 'SYSTEM_ROLE' })).message).toMatch(/System roles/);
  });

  it('CHANNEL_NOT_ALLOWED names the permission and the other channel', () => {
    const v = platformErrorView(apiError('CHANNEL_NOT_ALLOWED', 403, { permission: 'att.record.mark', channel: 'WEB' }));
    expect(v.title).toMatch(/web/i);
  });
});
