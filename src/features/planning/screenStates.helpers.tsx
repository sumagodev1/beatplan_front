/**
 * Shared harness of the Phase 8 screen-state tests (P8-S6: loading, empty, error with retry, permission denied).
 * The test files register the module mocks below with `vi.mock(path, async (orig) => (await import(helpers)).mockX(await orig()))`
 * so every API a screen loads is a `vi.fn` of `api` (reset to quiet defaults before each test) and permissions come
 * from the `granted` set. This module imports nothing from the application except leaf modules, so it is safe to load
 * from inside a mock factory.
 */
import type { ReactElement } from 'react';
import { expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ApiError } from '@/api/errors';
import { orgDayOf } from '@/lib/time';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fn = (): Fn => vi.fn<(...a: never[]) => Promise<unknown>>();

/** Every API call the Phase 8 screens make while loading. */
export const api = {
  periodsList: fn(),
  plansList: fn(),
  plansGet: fn(),
  plansImpact: fn(),
  changeRequestsList: fn(),
  targetsList: fn(),
  targetsGet: fn(),
  targetsAchievement: fn(),
  exceptionsList: fn(),
  carryForwards: fn(),
  plansCreate: fn(),
  replanList: fn(),
  replanGet: fn(),
  issuesList: fn(),
  issuesGet: fn(),
  closureSummary: fn(),
  closureList: fn(),
  planWorkflowStates: fn(),
  openExceptionCounts: fn(),
  masterValues: fn(),
  hierarchyNodes: fn(),
  orgUsers: fn(),
  customersGet: fn(),
};

/** Permission keys held by the signed-in user in the current test. */
export const granted = new Set<string>();
const view = {
  get perms() {
    return granted;
  },
  roles: [],
  scope: 'ORG' as const,
  isOrgAdmin: false,
  has: (k: string) => granted.has(k),
  any: (...keys: string[]) => keys.some((k) => granted.has(k)),
};
export function grant(...keys: string[]) {
  granted.clear();
  for (const k of keys) granted.add(k);
}

/* ---------------- dates and fixtures ---------------- */
export const shiftDay = (d: string, days: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + days);
  return x.toISOString().slice(0, 10);
};
export const today = () => orgDayOf();
/** A generated period of `kind` holding today. */
export function periodOf(kind: 'DAY' | 'WEEK' | 'MONTH', id = `${kind.toLowerCase()}-1`) {
  const d = today();
  const [from, to] = kind === 'DAY' ? [d, d] : kind === 'WEEK' ? [shiftDay(d, -3), shiftDay(d, 3)] : [shiftDay(d, -14), shiftDay(d, 14)];
  return { id, kind, startDate: from, endDate: to, parentId: null, status: 'OPEN' as const, label: id, closedAt: null, closedBy: null, version: 1 };
}
export const pageOf = <T,>(rows: T[] = [], pageSize = 25) => ({ rows, total: rows.length, page: 1, pageSize, hasMore: false });
export const serverError = () => new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 });
export const notFound = () => new ApiError({ code: 'NOT_FOUND', message: 'gone', status: 404 });
/** A request that never answers (the loading state stays). */
export const never = () => new Promise<never>(() => undefined);

const policy = { maxVisitsPerDay: 8, allowDuplicateVisits: false, carryForwardEscalateAfter: 3, reapproveOnEdit: true };
/** A weekly plan of today's week with no items (read-only unless the test grants edit keys). */
export function emptyPlan(id = 'plan-1') {
  const w = periodOf('WEEK');
  const at = `${today()}T08:00:00.000Z`;
  return {
    id,
    kind: 'WEEK' as const,
    periodId: w.id,
    periodStart: w.startDate,
    periodEnd: w.endDate,
    nodeId: null,
    nodeName: null,
    ownerUserId: 'u-owner',
    ownerName: 'Asha Rao',
    parentPlanId: null,
    title: 'Week plan',
    status: 'DRAFT',
    statusLabels: { en: 'Draft' },
    statusCategory: 'OPEN',
    workflowVersion: 1,
    locked: false,
    lockedReason: null,
    itemCount: 0,
    visitCount: 0,
    submittedAt: null,
    approvedAt: null,
    publishedAt: null,
    approvalRequestId: null,
    pendingApproval: false,
    version: 1,
    createdAt: at,
    updatedAt: at,
    notes: null,
    customData: {},
    items: [],
    actions: [],
    editable: false,
    changeRequests: [],
    versions: [],
    policy,
  };
}
export const emptyImpact = (planId = 'plan-1') => ({
  planId,
  ok: true,
  days: [],
  capacity: [],
  beatGaps: [] as { code: string; beatId: string | null; beatName: string | null }[],
  duplicates: [],
  nonWorkingConflicts: [],
  inactiveCustomers: [],
  policy,
  waitingCarryForwards: 0,
  targetWarnings: [],
});
export function emptyAchievement(kind: 'MONTH' | 'WEEK' = 'MONTH') {
  const p = periodOf(kind);
  return {
    periodId: p.id,
    periodKind: kind,
    periodStart: p.startDate,
    periodEnd: p.endDate,
    periodLabel: p.label,
    subjectKind: 'USER' as const,
    subjectId: 'u1',
    subjectName: 'Asha Rao',
    items: [],
    kpis: [],
    asOf: `${today()}T08:00:00.000Z`,
    frozen: false,
  };
}
const zeroFigures = {
  employees: 0,
  planned: 0,
  completed: 0,
  missed: 0,
  pending: 0,
  carriedForward: 0,
  rescheduled: 0,
  reassigned: 0,
  unplanned: 0,
  sales: 0,
  collection: 0,
  coveragePct: null,
  productivePct: null,
  adherencePct: null,
  target: null,
  achievementPct: null,
  gap: null,
};
export function emptyWeekSummary() {
  const w = periodOf('WEEK');
  return {
    periodId: w.id,
    periodStart: w.startDate,
    periodEnd: w.endDate,
    periodLabel: w.label,
    frozen: false,
    closure: null,
    totals: zeroFigures,
    nodes: [],
    employees: [],
    total: 0,
    page: 1,
    pageSize: 25,
  };
}
export const zeroExceptionCounts = { byKind: { MISSED: 0, PENDING: 0, ABSENCE: 0, PRESENT_NO_VISIT: 0, PLANNED_MOVE: 0 }, mine: 0, escalated: 0, total: 0 };

/** Quiet defaults: everything answers empty; tests override the call under test. */
export function resetApis() {
  for (const f of Object.values(api)) f.mockReset();
  api.periodsList.mockImplementation(async (...a: never[]) => {
    const q = (a[0] ?? {}) as { kind?: 'DAY' | 'WEEK' | 'MONTH' };
    return [periodOf(q.kind ?? 'WEEK')];
  });
  api.plansList.mockResolvedValue(pageOf());
  api.plansGet.mockImplementation(never);
  api.plansImpact.mockResolvedValue(emptyImpact());
  api.changeRequestsList.mockResolvedValue(pageOf());
  api.targetsList.mockResolvedValue(pageOf());
  api.targetsGet.mockImplementation(never);
  api.targetsAchievement.mockResolvedValue(emptyAchievement());
  api.exceptionsList.mockResolvedValue(pageOf());
  api.carryForwards.mockResolvedValue(pageOf());
  api.plansCreate.mockImplementation(never);
  api.replanList.mockResolvedValue(pageOf());
  api.replanGet.mockImplementation(never);
  api.issuesList.mockResolvedValue(pageOf());
  api.issuesGet.mockImplementation(never);
  api.closureSummary.mockResolvedValue(emptyWeekSummary());
  api.closureList.mockResolvedValue(pageOf());
  api.planWorkflowStates.mockResolvedValue([]);
  api.openExceptionCounts.mockResolvedValue(zeroExceptionCounts);
  api.masterValues.mockResolvedValue({ values: [] });
  api.hierarchyNodes.mockResolvedValue(pageOf([], 50));
  api.orgUsers.mockResolvedValue(pageOf([], 50));
  api.customersGet.mockImplementation(never);
}

/* ---------------- module mock factories ---------------- */
type Mod = Record<string, unknown>;
const call =
  (f: Fn) =>
  (...a: unknown[]) =>
    f(...(a as never[]));
const over = (m: Mod, key: string, methods: Record<string, Fn>) => ({ ...(m[key] as object), ...Object.fromEntries(Object.entries(methods).map(([k, f]) => [k, call(f)])) });

export const mockHooks = (real: Mod) => ({ ...real, usePerms: () => view });
export const mockPlanningApi = (real: Mod) => ({
  ...real,
  periodsApi: over(real, 'periodsApi', { list: api.periodsList }),
  plansApi: over(real, 'plansApi', { list: api.plansList, get: api.plansGet, impact: api.plansImpact, create: api.plansCreate }),
  changeRequestsApi: over(real, 'changeRequestsApi', { list: api.changeRequestsList }),
  targetsApi: over(real, 'targetsApi', { list: api.targetsList, get: api.targetsGet, achievement: api.targetsAchievement }),
  exceptionsApi: over(real, 'exceptionsApi', { list: api.exceptionsList, carryForwards: api.carryForwards }),
  replanApi: over(real, 'replanApi', { list: api.replanList, get: api.replanGet }),
  issuesApi: over(real, 'issuesApi', { list: api.issuesList, get: api.issuesGet }),
  closureApi: over(real, 'closureApi', { summary: api.closureSummary, list: api.closureList }),
});
export const mockAdapters = (real: Mod) => ({ ...real, planWorkflowStates: call(api.planWorkflowStates), openExceptionCounts: call(api.openExceptionCounts) });
export const mockStudioApi = (real: Mod) => ({ ...real, masterOptionsApi: over(real, 'masterOptionsApi', { values: api.masterValues }) });
export const mockHierarchyApi = (real: Mod) => ({ ...real, hierarchyApi: over(real, 'hierarchyApi', { nodes: api.hierarchyNodes }) });
export const mockPlatformApi = (real: Mod) => ({ ...real, orgAdminApi: over(real, 'orgAdminApi', { users: api.orgUsers }) });
export const mockOrgcoreApi = (real: Mod) => ({ ...real, customersApi: over(real, 'customersApi', { get: api.customersGet }) });

/* ---------------- rendering and state assertions ---------------- */
/** jsdom lacks ResizeObserver (the plan builder's map measures itself). */
export function stubBrowser() {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }
}

/** Renders a screen inside a data router (the plan builder's unsaved-changes guard needs one). */
export function renderScreen(element: ReactElement, { path = '/org/x', at }: { path?: string; at?: string } = {}) {
  const router = createMemoryRouter([{ path, element }], { initialEntries: [at ?? path] });
  return render(<RouterProvider router={router} />);
}

/** A loading state (spinner + `label`, i.e. t('common.loading')) is shown and nothing failed. */
export async function expectLoading(label: string) {
  const live = await screen.findAllByRole('status');
  expect(live.some((x) => x.textContent?.includes(label))).toBe(true);
  expect(screen.queryByTestId('error-state')).toBeNull();
  expect(screen.queryByTestId('denied-state')).toBeNull();
}
export function expectDenied() {
  expect(screen.getByTestId('denied-state')).toBeInTheDocument();
  expect(screen.queryByTestId('error-state')).toBeNull();
}
/** The error state is shown; its retry button asks `f` again. */
export async function expectErrorWithRetry(f: Fn, retryLabel: string) {
  const box = await screen.findByTestId('error-state');
  expect(box).toHaveAttribute('data-code', 'INTERNAL_ERROR');
  const before = f.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: retryLabel }));
  await waitFor(() => expect(f.mock.calls.length).toBeGreaterThan(before));
}
