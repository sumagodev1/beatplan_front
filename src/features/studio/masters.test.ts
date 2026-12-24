/**
 * Phase 6 web: the in-browser mock of PHASE6_CONTRACT §1 / §11.2 (masters + terminology) through the HTTP client,
 * every answer parsed with the screens' own zod schemas — the mock must be exactly as strict as the server.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock, mockRbacState } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installStudioMock, MASTER_CSV_HEADER, mockStudioState } from './mock';
import { parseCsv } from './csv';
import { deletedSchema, masterImportResultSchema, masterListDetailSchema, masterListSchema, masterValueSchema, terminologySchema } from './schemas';
import { MASTERS_SEED } from '@/api/generated/masters-seed';
import { withP7Masters } from '@/features/orgcore/seed';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installStudioMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
const R = 'unit test reason';
const M = '/admin/masters';

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
});
beforeEach(() => {
  mockStudioState().tenants = {};
});

describe('masters mock (§1)', () => {
  it('seeds the server default lists with their codes, system flags and counts', async () => {
    const lists = z.array(masterListSchema).parse((await api.get(M)).data);
    // Phase 7 lists the generated seed does not have yet are appended (src/features/orgcore/seed.ts).
    expect(lists.map((l) => l.key)).toEqual(withP7Masters(MASTERS_SEED.masters).map((l) => l.key));
    const missed = masterListDetailSchema.parse((await api.get(`${M}/missed_reason`)).data);
    expect(missed.isSystem).toBe(true);
    expect(missed.values.map((v) => v.code)).toEqual(MASTERS_SEED.masters.find((l) => l.key === 'missed_reason')!.values.map((v) => v.code));
    expect(missed.valueCount).toBe(missed.values.length);
    expect(missed.values.every((v) => v.isSystem)).toBe(true);
  });

  it('list create: key format, duplicate, retired key; update with version; system list cannot be deleted', async () => {
    expect(await fail(api.post(M, { key: 'Bad Key', labels: { en: 'x' }, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.post(M, { key: 'shelf_type', labels: { en: 'Shelf type' } }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const l = masterListDetailSchema.parse((await api.post(M, { key: 'shelf_type', labels: { en: 'Shelf type' }, reason: R })).data);
    expect(l).toMatchObject({ key: 'shelf_type', isSystem: false, allowCustom: false, values: [], version: 1 });
    expect(await fail(api.post(M, { key: 'shelf_type', labels: { en: 'x' }, reason: R }))).toMatchObject({ code: 'DUPLICATE', status: 409 });
    expect(await fail(api.patch(`${M}/shelf_type`, { labels: { en: 'Shelf' }, version: 9, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: 1 } });
    const u = masterListDetailSchema.parse((await api.patch(`${M}/shelf_type`, { labels: { en: 'Shelf' }, allowCustom: true, version: 1, reason: R })).data);
    expect(u).toMatchObject({ version: 2, allowCustom: true, labels: { en: 'Shelf' } });
    expect(deletedSchema.parse((await api.delete(`${M}/shelf_type`, { body: { version: 2, reason: R } })).data)).toMatchObject({ deleted: true });
    expect(await fail(api.post(M, { key: 'shelf_type', labels: { en: 'x' }, reason: R }))).toMatchObject({ code: 'DUPLICATE', details: { reason: 'KEY_RETIRED' } });
    const sys = masterListDetailSchema.parse((await api.get(`${M}/missed_reason`)).data);
    expect(await fail(api.delete(`${M}/missed_reason`, { body: { version: sys.version, reason: R } }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'SYSTEM_LIST' } });
  });

  it('values: add, duplicate code, deactivate, system value not deletable, revived code keeps its id, reorder', async () => {
    const add = async (code: string) => masterValueSchema.parse((await api.post(`${M}/visit_purpose/values`, { code, labels: { en: code }, reason: R })).data);
    const a = await add('DEMO');
    expect(a).toMatchObject({ code: 'DEMO', active: true, isSystem: false, listKey: 'visit_purpose' });
    expect(await fail(add('DEMO'))).toMatchObject({ code: 'DUPLICATE' });
    expect(await fail(api.post(`${M}/visit_purpose/values`, { code: 'X', labels: { en: 'x' }, color: 'red', reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const off = masterValueSchema.parse((await api.patch(`${M}/visit_purpose/values/${a.id}`, { active: false, version: a.version, reason: R })).data);
    expect(off.active).toBe(false);
    const activeOnly = z.array(masterValueSchema).parse((await api.get(`${M}/visit_purpose/values`, { query: { includeInactive: 'false' } })).data);
    expect(activeOnly.some((v) => v.id === a.id)).toBe(false);
    const sys = activeOnly[0];
    expect(await fail(api.delete(`${M}/visit_purpose/values/${sys.id}`, { body: { version: sys.version, reason: R } }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'SYSTEM_VALUE' } });
    await api.delete(`${M}/visit_purpose/values/${a.id}`, { body: { version: off.version, reason: R } });
    const again = await add('DEMO');
    expect(again.id).toBe(a.id);
    const all = z.array(masterValueSchema).parse((await api.get(`${M}/visit_purpose/values`)).data);
    const re = z.array(masterValueSchema).parse((await api.post(`${M}/visit_purpose/values/reorder`, { ids: [again.id], reason: R })).data);
    expect(re[0].id).toBe(again.id);
    expect(re).toHaveLength(all.length);
    expect(await fail(api.post(`${M}/visit_purpose/values/reorder`, { ids: [again.id, again.id], reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('CSV export → import round trip: dry run counts, row errors write nothing, then the import applies', async () => {
    const res = await api.get(`${M}/expense_type/values/export.csv`, { responseType: 'blob' });
    const file = res.data as { blob: Blob; filename: string };
    expect(file.filename).toBe('master-expense_type.csv');
    const text = (await file.blob.text()).replace(/^\uFEFF/, '');
    const table = parseCsv(text);
    expect(table[0]).toEqual(MASTER_CSV_HEADER);
    const csv = `${text.trim()}\nTOLL,Toll,,,,true,,,\nPARK,Parking,,,#zzz,true,,,\n`;
    const bad = masterImportResultSchema.parse((await api.post(`${M}/expense_type/values/import`, { csv, dryRun: false, reason: R })).data);
    expect(bad.dryRun).toBe(true);
    expect(bad.errors).toEqual([expect.objectContaining({ field: 'color', code: 'INVALID' })]);
    const good = `${text.trim()}\nTOLL,Toll,,,,true,,,\n`;
    const dry = masterImportResultSchema.parse((await api.post(`${M}/expense_type/values/import`, { csv: good, dryRun: true, reason: R })).data);
    expect(dry).toMatchObject({ dryRun: true, created: 1, updated: 0, errors: [] });
    const run = masterImportResultSchema.parse((await api.post(`${M}/expense_type/values/import`, { csv: good, dryRun: false, reason: R })).data);
    expect(run).toMatchObject({ dryRun: false, created: 1, unchanged: dry.unchanged });
    expect(await fail(api.post(`${M}/expense_type/values/import`, { csv: 'name\nx', reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: { reason: 'CSV_HEADER' } });
  });

  it('needs masters.list.manage to write (view-only is refused)', async () => {
    const st = mockRbacState().tenants[caller.tenantId];
    const role = st.roles.find((r) => r.key === 'ORG_ADMIN')!;
    const keys = role.permissionKeys;
    role.permissionKeys = keys.filter((k) => !['masters.list.manage'].includes(k));
    try {
      expect(await fail(api.post(M, { key: 'zz_list', labels: { en: 'x' }, reason: R }))).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    } finally {
      role.permissionKeys = keys;
    }
  });
});

describe('terminology mock (§1)', () => {
  it('catalogue + overrides + effective; PUT replaces the set with a version; unknown key refused', async () => {
    const t0 = terminologySchema.parse((await api.get('/admin/terminology')).data);
    expect(t0.terms.map((x) => x.key)).toEqual(MASTERS_SEED.terms.map((x) => x.key));
    const cust = t0.terms.find((x) => x.key === 'customer')!;
    expect(cust.defaultLabels.en).toBe('Customer');
    expect(await fail(api.put('/admin/terminology', { terms: { nope: { en: 'x' } }, version: t0.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const t1 = terminologySchema.parse((await api.put('/admin/terminology', { terms: { customer: { en: 'Doctor', hi: 'डॉक्टर' } }, version: t0.version, reason: R })).data);
    expect(t1.version).toBe(t0.version + 1);
    expect(t1.terms.find((x) => x.key === 'customer')).toMatchObject({ labels: { en: 'Doctor', hi: 'डॉक्टर' }, effective: { en: 'Doctor', hi: 'डॉक्टर', mr: 'ग्राहक' } });
    expect(await fail(api.put('/admin/terminology', { terms: {}, version: t0.version, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT' } });
    const t2 = terminologySchema.parse((await api.put('/admin/terminology', { terms: {}, version: t1.version, reason: R })).data);
    expect(t2.terms.find((x) => x.key === 'customer')!.labels).toBeNull();
  });
});
