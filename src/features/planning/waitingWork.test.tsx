/**
 * §11.10 moved work never disappears (web): the exceptions view "Waiting for a plan" (GET /admin/carry-forwards
 * ?waiting=true), creating the receiver's weekly plan from it, the builder's waiting callout, and plan approval titles
 * with the period in words (no raw ISO week / month codes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { t, tn } from '@/i18n';
import { ApiError } from '@/api/errors';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { useToasts } from '@/store/toast';
import { api, emptyPlan, expectErrorWithRetry, grant, pageOf, renderScreen, resetApis, serverError, stubBrowser, today } from './screenStates.helpers';
import { humanTitle, periodFromCode, periodFromData } from '@/features/approvals/period';
import { waitingForPlan } from './WaitingWork';
import type { CarryRecord } from './schemas';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const { default: ExceptionsPage } = await import('./Exceptions');
const { default: PlanBuilderPage } = await import('./PlanBuilder');

const rec = (id: string, over: Partial<CarryRecord> = {}): CarryRecord => ({
  id,
  originItemId: `o-${id}`,
  fromItemId: `f-${id}`,
  fromVisitId: null,
  pendingRequestId: null,
  pendingAction: null,
  version: 1,
  toItemId: null,
  exceptionId: null,
  decision: 'REASSIGN',
  customerId: `c-${id}`,
  customerName: `Shop ${id}`,
  originalUserId: 'u-from',
  originalUserName: 'Asha Rao',
  originalDate: today(),
  originalWeek: null,
  newUserId: 'u-owner',
  newUserName: 'Ravi K',
  newDate: today(),
  newWeek: null,
  reasonCode: null,
  remark: null,
  chainCount: 1,
  actorUserId: 'u1',
  at: `${today()}T08:00:00.000Z`,
  ...over,
});

beforeEach(() => {
  stubBrowser();
  resetApis();
  invalidateStudio();
  useSession.setState({ userId: 'u1' });
  useToasts.setState({ items: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe('period titles (§11.10 B5)', () => {
  const fmt = { period: (k: string | null | undefined, a: string, b: string) => `${k}:${a}..${b}` };
  it('reads ISO week / month / day codes back to spans', () => {
    expect(periodFromCode('2027-W01')).toEqual({ kind: 'WEEK', start: '2027-01-04', end: '2027-01-10' });
    expect(periodFromCode('2026-W53')).toEqual({ kind: 'WEEK', start: '2026-12-28', end: '2027-01-03' });
    expect(periodFromCode('2027-02')).toEqual({ kind: 'MONTH', start: '2027-02-01', end: '2027-02-28' });
    expect(periodFromCode('2027-01-04')).toEqual({ kind: 'DAY', start: '2027-01-04', end: '2027-01-04' });
    expect(periodFromCode('Week one')).toBeNull();
    expect(periodFromCode('2027-W60')).toBeNull();
  });
  it('replaces the trailing code of plan / plan change titles; the snapshot period wins; other entities untouched', () => {
    expect(humanTitle('Ravi K · 2027-W01', 'plan', fmt)).toBe('Ravi K · WEEK:2027-01-04..2027-01-10');
    expect(humanTitle('2027-01', 'plan', fmt)).toBe('MONTH:2027-01-01..2027-01-31');
    // An organization whose week starts on Sunday: the snapshot's exact dates are used.
    const data = { kind: 'WEEK', periodStart: '2027-01-03', periodEnd: '2027-01-09', periodLabel: '2027-W01' };
    expect(humanTitle('Ravi K · 2027-W01', 'plan', fmt, data)).toBe('Ravi K · WEEK:2027-01-03..2027-01-09');
    expect(humanTitle('Ravi K · 2027-W01', 'plan_change', fmt, { planKind: 'WEEK', periodStart: '2027-01-03', periodEnd: '2027-01-09', periodLabel: '2027-W01' })).toBe(
      'Ravi K · WEEK:2027-01-03..2027-01-09',
    );
    expect(humanTitle('Asset · 2027-01', 'asset', fmt)).toBe('Asset · 2027-01');
    expect(humanTitle('Ravi K · Q1', 'plan', fmt)).toBe('Ravi K · Q1');
    expect(periodFromData({ kind: 'X', periodStart: '2027-01-01' })).toBeNull();
  });
});

describe('waiting work: rules', () => {
  it('the builder shows work moved to the weekly plan owner, still waiting, due up to the week end', () => {
    const plan = { kind: 'WEEK' as const, ownerUserId: 'u-owner', periodEnd: '2027-01-10' };
    const rows = [rec('a', { newDate: '2027-01-05' }), rec('b', { newDate: '2027-01-12' }), rec('c', { newUserId: 'u-other' }), rec('d', { toItemId: 'x' }), rec('e', { newDate: '2026-12-30' })];
    expect(waitingForPlan(plan, rows).map((r) => r.id)).toEqual(['a', 'e']);
    expect(waitingForPlan({ ...plan, kind: 'MONTH' }, rows)).toEqual([]);
  });
});

describe('exceptions: waiting for a plan', () => {
  const open = () => {
    const router = createMemoryRouter(
      [
        { path: '/org/exceptions', element: <ExceptionsPage /> },
        { path: '/org/beat-plans/:id', element: <p data-testid="opened-plan">plan</p> },
      ],
      { initialEntries: ['/org/exceptions?view=waiting'] },
    );
    render(<RouterProvider router={router} />);
    return router;
  };

  it('lists waiting work with its count; creating the receiver’s weekly plan opens it', async () => {
    grant('exception.record.view', 'exception.record.action', 'plan.record.create', 'plan.record.view');
    api.carryForwards.mockResolvedValue(pageOf([rec('a')]));
    api.plansCreate.mockResolvedValue({ ...emptyPlan(), id: 'week-new' });
    const router = open();
    expect(await screen.findByTestId('p8-waiting')).toBeInTheDocument();
    expect(await screen.findByText('Shop a')).toBeInTheDocument();
    expect(screen.getByText(t('p8.waiting.decision.REASSIGN'))).toBeInTheDocument();
    expect(api.carryForwards).toHaveBeenCalledWith(expect.objectContaining({ waiting: true }));
    fireEvent.click(screen.getByTestId('p8-waiting-create'));
    await waitFor(() => expect(api.plansCreate).toHaveBeenCalledWith({ kind: 'WEEK', date: today(), ownerUserId: 'u-owner' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/org/beat-plans/week-new'));
    expect(useToasts.getState().items.some((x) => x.title === t('p8.waiting.created', { name: 'Ravi K' }))).toBe(true);
  });

  it('a plan of that week already exists (DUPLICATE): opens it instead', async () => {
    grant('exception.record.view', 'plan.record.create', 'plan.record.view');
    api.carryForwards.mockResolvedValue(pageOf([rec('a')]));
    api.plansCreate.mockRejectedValue(new ApiError({ code: 'DUPLICATE', message: 'exists', status: 409, details: { existingId: 'week-old' } }));
    const router = open();
    fireEvent.click(await screen.findByTestId('p8-waiting-create'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/org/beat-plans/week-old'));
  });

  it('without plan.record.create there is no create button; empty and error states', async () => {
    grant('exception.record.view');
    api.carryForwards.mockResolvedValue(pageOf([rec('a')]));
    open();
    expect(await screen.findByText('Shop a')).toBeInTheDocument();
    expect(screen.queryByTestId('p8-waiting-create')).toBeNull();
  });

  it('empty', async () => {
    grant('exception.record.view');
    open();
    expect(await screen.findByText(t('p8.waiting.empty'))).toBeInTheDocument();
  });

  it('error with retry', async () => {
    grant('exception.record.view');
    api.carryForwards.mockRejectedValue(serverError());
    open();
    await expectErrorWithRetry(api.carryForwards, t('common.retry'));
  });
});

describe('plan builder: waiting work and the kept day', () => {
  it('shows the work moved to the owner that still waits for this week', async () => {
    grant('plan.record.view', 'exception.record.view');
    api.plansGet.mockResolvedValue({ ...emptyPlan(), ownerUserId: 'u-owner', ownerName: 'Ravi K' });
    api.carryForwards.mockResolvedValue(pageOf([rec('a'), rec('b', { newUserId: 'u-other' })]));
    renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });
    const box = await screen.findByTestId('p8-builder-waiting');
    expect(box).toHaveTextContent('Shop a');
    expect(box).not.toHaveTextContent('Shop b');
    expect(screen.getByText(tn('p8.waiting.builderTitle', 1, { name: 'Ravi K' }))).toBeInTheDocument();
    expect(api.carryForwards).toHaveBeenCalledWith(expect.objectContaining({ waiting: true, userId: 'u-owner' }));
  });
});
