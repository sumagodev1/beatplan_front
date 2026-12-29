/**
 * Phase 11 W2: the figures mock against the server's own answers for KPI-FIX (§2.10a, `src/api/generated/kpi-fix.json`,
 * step 1 = the numbers of §2.10). Every case the demo can ask in the same shape — the organization, a node as North,
 * A / B / C, the Manager of North, North's people, the targets — must give the server's values, reasons, bases and
 * `hiddenPeople`. A number the server changes fails here, so the mock can't drift from it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import FIX from '@/api/generated/kpi-fix.json';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { insightsApiFor } from './api';
import { installInsightsMock } from './mock';
import type { KpiSubject, KpiValue } from './types';

type Case = { name: string; as: string; path: string; status: number; request: Record<string, unknown>; response: Record<string, unknown> | null };
const STEP = (FIX as unknown as { steps: Record<string, Case[]> }).steps['1'];
const IDS = (FIX as unknown as { ids: Record<string, string> }).ids;
const caseOf = (name: string) => STEP.find((c) => c.name === name)!;

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = insightsApiFor(() => client);
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });

let admin = '';
let manager = '';
const people: Record<string, string> = {};
/** What the screen reads of a value; productivity_score is not in the typed numbers yet (BUILDING in the mock). */
const view = (v: KpiValue) => ({ code: v.code, value: v.value, reason: v.reason ?? null, numerator: v.numerator ?? null, denominator: v.denominator ?? null, hiddenPeople: v.hiddenPeople ?? false });
const SKIP = new Set(['productivity_score']);
const expected = (items: KpiValue[]) => items.filter((v) => !SKIP.has(v.code)).map(view);
const actual = (items: KpiValue[]) => items.filter((v) => !SKIP.has(v.code)).map(view);
/** The fixture's subject in the demo (see figuresMock.ts). */
function subjectOf(s: { kind: string; id?: string } | undefined): KpiSubject {
  if (!s) return { kind: 'ME' };
  if (s.kind === 'ORG') return { kind: 'ORG' };
  if (s.kind === 'NODE') return { kind: 'NODE', id: s.id! };
  const letter = Object.entries(IDS)
    .find(([, id]) => id === s.id)![0]
    .replace('user.', '');
  return { kind: 'USER', id: people[letter] };
}
const ask = (c: Case) => {
  const r = c.request as { codes: string[]; subject?: { kind: string; id?: string }; targetType?: string; compare?: 'PREVIOUS' };
  // the fixture asks with its own dates or week id; the mock's fixture week is LAST_WEEK of its today
  return {
    codes: r.codes,
    subject: r.subject?.kind === 'NODE' && r.subject.id !== IDS['node.North'] ? null : subjectOf(r.subject),
    period: { preset: 'LAST_WEEK' as const },
    ...(r.targetType ? { targetType: r.targetType } : {}),
  };
};

describe('figures mock = the server’s KPI-FIX answers (step 1)', () => {
  beforeAll(async () => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    useSession.setState({ tenantId: 'ten_nova' });
    admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
    manager = getWs('ten_nova').employees.find((e) => authzOf('ten_nova', e.id).scopesByPermission['dashboard.team.view']?.dataScope === 'REPORTING_SUBTREE')!.id;
    caller = { tenantId: 'ten_nova', userId: admin };
    const list = await api.breakdown({ codes: ['planned_visits'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    list.rows.forEach((r, i) => {
      if (r.key.kind === 'USER') people['ABC'[i]] = r.key.id;
    });
  });

  it.each(['values Org', 'values North', 'values A', 'values B', 'values C'])('%s', async (name) => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const c = caseOf(name);
    const q = ask(c);
    const a = await api.values({ ...q, subject: q.subject! });
    expect(actual(a.items)).toEqual(expected((c.response as { items: KpiValue[] }).items));
    expect(a.hiddenPeople ?? false).toBe((c.response as { hiddenPeople?: boolean }).hiddenPeople ?? false);
  });

  it.each(['target A SALES', 'target North SALES', 'target B VISIT', 'target A VISIT', 'target A NEW_CUSTOMER', 'target C SALES'])('%s', async (name) => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const c = caseOf(name);
    const q = ask(c);
    const a = await api.values({ ...q, subject: q.subject! });
    expect(actual(a.items)).toEqual(expected((c.response as { items: KpiValue[] }).items));
  });

  it('Manager North: my node (GPS figures without C, hiddenPeople)', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    const c = caseOf('Manager North: my node');
    const a = await api.values({ codes: (c.request as { codes: string[] }).codes, period: { preset: 'LAST_WEEK' } }); // no subject, as the fixture asks
    expect(actual(a.items)).toEqual(expected((c.response as { items: KpiValue[] }).items));
    expect(a.hiddenPeople).toBe(true);
  });

  it('North by person: rows and total', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const c = caseOf('North by person');
    const want = c.response as { rows: { values: KpiValue[] }[]; totals: KpiValue[] };
    const b = await api.breakdown({ codes: (c.request as { codes: string[] }).codes, subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    b.rows.forEach((r, i) => expect({ row: i, v: actual(r.values) }).toEqual({ row: i, v: expected(want.rows[i].values) }));
    expect(actual(b.totals)).toEqual(expected(want.totals));
  });

  it('the organization by child node: its top node is the fixture’s Root (values Root), the total is the same', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const codes = (caseOf('Root by child node').request as { codes: string[] }).codes;
    const b = await api.breakdown({ codes, subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'CHILD_NODES', tree: 'ORG_REPORTING' });
    const want = expected((caseOf('values Root').response as { items: KpiValue[] }).items.filter((v) => codes.includes(v.code)));
    expect(b.rows).toHaveLength(1);
    expect(actual(b.rows[0].values)).toEqual(want);
    expect(actual(b.totals)).toEqual(want);
    expect(b.hiddenPeople ?? false).toBe(false);
  });
});
