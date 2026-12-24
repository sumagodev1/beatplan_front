/**
 * Phase 11 §13.B3a: the in-browser KPI mock through the HTTP client, every answer parsed with the screen's schemas —
 * list, catalogue, own KPI limit and rules, changed-only PATCH, scheduled change (409 → replaceScheduled), stale
 * version, IN_USE, restatement rules and the version history.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { addDays, orgDayOf } from '@/lib/time';
import { installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installInsightsMock, mockKpiNeedsDefinition, resetMockKpis } from '../mock';
import { kpiDefinitionSchema, kpiVersionSchema, measureCatalogueSchema } from './schemas';
import { draftOf, updateBodyOf } from './kpiModel';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: Record<string, unknown> & unknown[] }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: Record<string, unknown> & unknown[] };
  }
  throw new Error('expected the request to fail');
}
const list = async () => z.array(kpiDefinitionSchema).parse((await api.get('/admin/kpi-definitions')).data);
const one = async (code: string) => (await list()).find((k) => k.code === code)!;
const patch = async (code: string, body: unknown) => kpiDefinitionSchema.parse((await api.patch(`/admin/kpi-definitions/${code}`, body)).data);
const create = async (body: unknown) => kpiDefinitionSchema.parse((await api.post('/admin/kpi-definitions', body)).data);
const today = () => orgDayOf(new Date(), 'Asia/Kolkata');
let admin = '';

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
});
beforeEach(() => {
  resetMockKpis();
  caller = { tenantId: 'ten_nova', userId: admin };
});

describe('KPI definitions mock (§13.B3a)', () => {
  it('lists the seeded KPIs with derived fields and the catalogue with limits', async () => {
    const rows = await list();
    const att = rows.find((k) => k.code === 'attendance_pct')!;
    expect(att).toMatchObject({ standard: true, needsDefinition: false, unit: 'PERCENT', version: 1, direction: 'UP', thresholds: { good: 80, warn: 60 } });
    expect(att.formula?.kind).toBe('RATIO');
    expect(rows.find((k) => k.code === 'productivity_score')).toMatchObject({ active: false, formula: { kind: 'COMPOSITE' } });
    const cat = measureCatalogueSchema.parse((await api.get('/admin/kpi-definitions/measures')).data);
    expect(cat.limits).toMatchObject({ maxOwnKpis: 50, ownKpis: 0, maxParts: 10 });
    expect(cat.measures.some((m) => (m.grain as string) === 'TARGET')).toBe(false);
  });

  it('adds an own KPI, refuses a duplicate and checks the formula rules', async () => {
    const body = { code: 'x_done', labels: { en: 'Done' }, unit: 'COUNT', formula: { kind: 'SUM', numerator: { completed_visits: 1 } } };
    const k = await create(body);
    expect(k).toMatchObject({ code: 'x_done', standard: false, active: true, direction: 'NONE', formula: { scale: 1 } });
    expect((await fail(create(body))).code).toBe('DUPLICATE');
    const pct = await fail(create({ ...body, code: 'x_pct', unit: 'PERCENT' }));
    expect(pct.details).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'formula.kind', code: 'NOT_ALLOWED' })]));
    const mix = await fail(create({ ...body, code: 'x_mix', unit: 'PERCENT', formula: { kind: 'COMPOSITE', components: { attendance_pct: 40, visit_adherence_pct: 40 } } }));
    expect(mix.details).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SUM_NOT_100', params: { sum: 80 } })]));
    const th = await fail(create({ ...body, code: 'x_th', thresholds: { good: 1, warn: 2 } }));
    expect(th.details).toEqual([expect.objectContaining({ path: 'thresholds', code: 'NOT_ALLOWED' })]);
  });

  it('saves only what changed; a stale version is a 409 VERSION_CONFLICT', async () => {
    const row = await one('attendance_pct');
    const d = { ...draftOf(row, today()), labels: { en: 'Present days', hi: '', mr: '' } };
    const body = updateBodyOf(row, d)!;
    expect(body).toEqual({ version: row.version, labels: { en: 'Present days' } });
    const saved = await patch('attendance_pct', body);
    expect(saved).toMatchObject({ version: 2, definitionVersion: 1, labels: { en: 'Present days' } });
    const stale = await fail(patch('attendance_pct', body));
    expect(stale).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: 2 } });
  });

  it('a change for a later day waits; another change asks before it replaces it', async () => {
    const later = addDays(today(), 10);
    let row = await patch('attendance_pct', { version: 1, thresholds: { good: 90, warn: 70 }, effectiveFrom: later });
    expect(row).toMatchObject({ definitionVersion: 2, versionInForce: 1, effectiveFrom: later });
    const clash = await fail(patch('attendance_pct', { version: row.version, direction: 'DOWN', thresholds: null }));
    expect(clash).toMatchObject({ code: 'CONFLICT', details: { reason: 'SCHEDULED_CHANGE', version: 2, effectiveFrom: later } });
    // labels never need it
    row = await patch('attendance_pct', { version: row.version, sortOrder: 5 });
    row = await patch('attendance_pct', { version: row.version, direction: 'DOWN', thresholds: null, replaceScheduled: true });
    // the new version takes the row's next version (the order change raised it to 3)
    expect(row).toMatchObject({ direction: 'DOWN', thresholds: null, versionInForce: 4 });
    const versions = z.array(kpiVersionSchema).parse((await api.get('/admin/kpi-definitions/attendance_pct/versions')).data);
    expect(versions.map((v) => v.version)).toEqual([4, 2, 1]);
    expect(versions[0]).toMatchObject({ inForce: true, actor: { id: admin } });
  });

  it('refuses switching off a KPI a target type uses, and the restatement rules', async () => {
    const used = (await list()).find((k) => k.targetTypes.length && k.active)!;
    const off = await fail(patch(used.code, { version: used.version, active: false }));
    expect(off).toMatchObject({ code: 'CONFLICT', details: { reason: 'IN_USE', targetTypes: used.targetTypes } });
    const row = await one('attendance_pct');
    const noReason = await fail(patch('attendance_pct', { version: row.version, restateFrom: `${today().slice(0, 8)}02`, formula: row.formula }));
    expect(noReason.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'restateFrom', code: 'NOT_FIRST_OF_MONTH' }), expect.objectContaining({ path: 'reason', code: 'REQUIRED' })]),
    );
    const d = { ...draftOf(row, today()), when: 'RESTATE' as const, reason: 'Correction' };
    const body = updateBodyOf(row, d)!;
    expect(body).toMatchObject({ formula: expect.any(Object), direction: 'UP', thresholds: { good: 80, warn: 60 }, restateFrom: `${today().slice(0, 7)}-01`, reason: 'Correction' });
    expect(await patch('attendance_pct', body)).toMatchObject({ definitionVersion: 2 });
  });

  it('a KPI the upgrade could not translate is off and must be defined before it is switched on', async () => {
    mockKpiNeedsDefinition('ten_nova', 'completed_visits');
    const row = await one('completed_visits');
    expect(row).toMatchObject({ needsDefinition: true, active: false, formula: null });
    const on = await fail(patch('completed_visits', { version: row.version, active: true }));
    expect(on.details).toEqual([expect.objectContaining({ path: 'formula', code: 'REQUIRED' })]);
    const d = { ...draftOf(row, today()), active: true };
    expect(d.kind).toBe('SUM');
    expect(await patch('completed_visits', updateBodyOf(row, d)!)).toMatchObject({ needsDefinition: false, active: true });
  });
});

describe('review of e427812 on the mock', () => {
  const D = (n: number) => addDays(today(), n);
  it('a threshold saved today while a change is planned keeps today’s formula (whole rule sent) and takes the plan back', async () => {
    const { rulesOf } = await import('./kpiModel');
    await create({ code: 'x_p', labels: { en: 'P' }, unit: 'COUNT', formula: { kind: 'SUM', numerator: { completed_visits: 1 } }, direction: 'UP', thresholds: { good: 80, warn: 60 } });
    let r = await one('x_p');
    r = await patch('x_p', { version: r.version, formula: { kind: 'SUM', numerator: { planned_visits: 1 } }, effectiveFrom: D(8) });
    const versions = z.array(kpiVersionSchema).parse((await api.get('/admin/kpi-definitions/x_p/versions')).data);
    const rules = rulesOf(r, versions, today());
    const d = draftOf(r, today(), rules.inForce);
    expect(d.numerator).toEqual([{ key: 'completed_visits', weight: 1 }]);
    const ctx = { base: rules.inForce, planned: true };
    expect((await fail(api.patch('/admin/kpi-definitions/x_p', updateBodyOf(r, { ...d, good: 90 }, false, ctx)))).details).toMatchObject({ reason: 'SCHEDULED_CHANGE' });
    const after = await patch('x_p', updateBodyOf(r, { ...d, good: 90 }, true, ctx)!);
    expect([after.formula?.numerator, after.thresholds]).toEqual([{ completed_visits: 1 }, { good: 90, warn: 60 }]);
  });
  it('two planned changes are both listed; replaceScheduled with nothing waiting is 400 NOTHING_TO_CHANGE', async () => {
    const { rulesOf } = await import('./kpiModel');
    await create({ code: 'x_q', labels: { en: 'Q' }, unit: 'COUNT', formula: { kind: 'SUM', numerator: { completed_visits: 1 } }, direction: 'UP' });
    let r = await one('x_q');
    r = await patch('x_q', { version: r.version, formula: { kind: 'SUM', numerator: { planned_visits: 1 } }, effectiveFrom: D(8) });
    r = await patch('x_q', { version: r.version, formula: { kind: 'SUM', numerator: { missed_visits: 1 } }, effectiveFrom: D(38) });
    const versions = z.array(kpiVersionSchema).parse((await api.get('/admin/kpi-definitions/x_q/versions')).data);
    expect(rulesOf(r, versions, today()).planned.map((p) => p.from)).toEqual([D(8), D(38)]);
    r = await patch('x_q', { version: r.version, replaceScheduled: true });
    for (const more of [{}, { labels: { en: 'Renamed' } }])
      expect((await fail(api.patch('/admin/kpi-definitions/x_q', { version: r.version, replaceScheduled: true, ...more }))).details).toEqual([{ path: 'replaceScheduled', code: 'NOTHING_TO_CHANGE' }]);
  });
});
