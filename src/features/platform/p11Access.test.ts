/**
 * Phase 11 §13.B1 (beatplan_back faa4eb9) on the web: the plan limit `export_rows_per_month` in the mock catalogue and
 * plans (and in a browser workspace saved before it existed), the words of the new policy option and fields, and a
 * second half-day leave for the same half named with its day.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createMockServer } from '@/api';
import { saveJSON } from '@/store/persist';
import { optionLabel, fieldLabel, sectionLabel, fieldHint } from '@/features/rbac/policyText';
import { installPlatformMock, mockPlatformState, resetMockPlatform } from './mock';
import { platformErrorView } from './errors';

const SA = { id: 'pu1', name: 'SA', roles: ['SUPER_ADMIN'] };
type Plan = { key: string; entitlements: { featureKey: string; kind: string; enabled: boolean; limitValue: number | null }[] };

function setup(persist = false) {
  const server = createMockServer();
  installPlatformMock(server, { platformCaller: () => SA, adminTenant: () => '' }, { persist });
  return async <T>(path: string) => ((await (await server.fetch(`/api/v1${path}`, { method: 'GET' })).json()) as { data: T }).data;
}
const limitOf = (plans: Plan[], key: string) => plans.find((p) => p.key === key)?.entitlements.find((e) => e.featureKey === 'export_rows_per_month');

describe('plan limit export_rows_per_month', () => {
  beforeEach(() => resetMockPlatform());
  it('is a LIMIT of the catalogue in rows, with the plan values of the server seed', async () => {
    const get = setup();
    const features = await get<{ key: string; kind: string; unit: string | null; labels: { en: string } }[]>('/platform/features');
    expect(features.find((f) => f.key === 'export_rows_per_month')).toMatchObject({ kind: 'LIMIT', unit: 'rows', labels: { en: 'Export rows per month' } });
    const plans = await get<Plan[]>('/platform/plans');
    expect([limitOf(plans, 'STARTER')?.limitValue, limitOf(plans, 'GROWTH')?.limitValue, limitOf(plans, 'PROFESSIONAL')?.limitValue, limitOf(plans, 'ENTERPRISE')?.limitValue]).toEqual([1_000_000, 10_000_000, 50_000_000, null]);
  });
  it('a workspace saved before the limit existed gains it like an upgraded database: seed plans their value, an added plan 1 000 000', async () => {
    setup(); // a fresh state to copy
    const old = structuredClone(mockPlatformState());
    old.features = old.features.filter((f) => f.key !== 'export_rows_per_month');
    for (const p of old.plans) p.entitlements = p.entitlements.filter((e) => e.featureKey !== 'export_rows_per_month');
    old.plans.push({ ...structuredClone(old.plans[0]), id: 'plan_custom', key: 'CUSTOM' });
    saveJSON('mockPlatform', old);
    const get = setup(true);
    const plans = await get<Plan[]>('/platform/plans');
    expect(limitOf(plans, 'GROWTH')).toMatchObject({ kind: 'LIMIT', enabled: true, limitValue: 10_000_000 });
    expect(limitOf(plans, 'CUSTOM')).toMatchObject({ kind: 'LIMIT', enabled: true, limitValue: 1_000_000 });
    const features = await get<{ key: string }[]>('/platform/features');
    expect(features.filter((f) => f.key === 'export_rows_per_month')).toHaveLength(1);
  });
});

describe('Policy Center words for §13.B1', () => {
  it('the new productive-rule option and the target shortfall fields have words, not codes', () => {
    expect(optionLabel('visit.productiveRule', 'OUTCOME_OR_FORM_OR_TASK')).toBe('It has a productive outcome, a submitted report or a task done');
    expect(sectionLabel('targets')).toBe('Targets');
    for (const path of ['targets.shortfallNotify', 'targets.shortfallPoints', 'targets.shortfallFromElapsedPct']) {
      expect(fieldLabel({ path, label: path, labels: { en: path } })).not.toBe(path);
      expect(fieldHint(path)).toBeTruthy();
    }
  });
});

describe('a second leave for the same half of a day (beatplan_back 3480b87)', () => {
  const clash = (details: Record<string, unknown>) => platformErrorView(new ApiError({ code: 'CONFLICT', status: 409, message: 'x', details: { reason: 'OVERLAPPING_LEAVE', requestId: 'l1', ...details } }));
  it('names the day and the half; a whole-day clash keeps the general words', () => {
    expect(clash({ date: '2027-01-12', part: 'MORNING' }).message).toMatch(/^You already have leave for the morning of .*2027.*Ask for the afternoon/);
    expect(clash({ date: '2027-01-12', part: 'AFTERNOON' }).message).toMatch(/afternoon of .*2027.*Ask for the morning/);
    expect(clash({ date: '2027-01-12', part: 'FULL' }).message).toBe('You already have leave on these days. Change the dates or withdraw the other request.');
    expect(clash({}).message).toBe('You already have leave on these days. Change the dates or withdraw the other request.');
  });
});
