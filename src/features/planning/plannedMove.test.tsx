/**
 * §11.9 P8-B4 planned moves on the web (reassign / reschedule still-planned work, preview, approval-pending state) and
 * the Phase 8 screen-state gaps: week closure without a week period, "my" screens without an identity, a failed
 * exception count, and a server 403 shown as the permission-denied state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t, tn } from '@/i18n';
import { ApiError } from '@/api/errors';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { useToasts } from '@/store/toast';
import { api, emptyImpact, emptyPlan, grant, pageOf, renderScreen, resetApis, serverError, stubBrowser, today } from './screenStates.helpers';
import { isMovable, landingDay, pendingMoveIds } from './PlannedMove';
import type { PlanItem } from './schemas';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const planningApi = await import('./api');
const moveItems = vi.fn();
(planningApi.plansApi as unknown as { moveItems: typeof moveItems }).moveItems = moveItems;
const { default: PlanBuilderPage } = await import('./PlanBuilder');
const { default: PlansPage, MyPlansPage } = await import('./Plans');
const { MyTargetsPage } = await import('./Targets');
const { default: ExceptionsPage } = await import('./Exceptions');
const { default: WeekClosurePage } = await import('./WeekClosure');

const forbidden = () => new ApiError({ code: 'FORBIDDEN', message: 'no', status: 403, details: { permission: 'plan.record.view' } });

function visit(id: string, date: string, over: Partial<PlanItem> = {}) {
  return {
    id,
    planId: 'plan-1',
    itemType: 'VISIT',
    userId: 'u-owner',
    userName: 'Asha Rao',
    customerId: `c-${id}`,
    customerCode: null,
    customerName: `Shop ${id}`,
    customerLat: null,
    customerLng: null,
    beatId: null,
    beatCode: null,
    date,
    endDate: null,
    sequence: 1,
    timeFrom: null,
    timeTo: null,
    purposeCode: null,
    priorityCode: null,
    expectedOutcome: null,
    taskRef: null,
    targetRef: null,
    metricCode: null,
    value: null,
    title: null,
    source: 'GENERATED',
    originItemId: null,
    sourceItemId: null,
    state: 'PLANNED',
    visitId: null,
    visitStatus: null,
    origin: null,
    version: 1,
    ...over,
  } as PlanItem;
}
const exRow = (planItemId: string, approvalRequestId: string | null, status = 'OPEN') => ({
  availableActions: [],
  id: `ex-${planItemId}`,
  kind: 'PLANNED_MOVE',
  status,
  userId: 'u-owner',
  userName: 'Asha Rao',
  customerId: null,
  customerName: null,
  visitId: null,
  planItemId,
  date: today(),
  reasonCode: 'ROUTE',
  remark: null,
  ownerUserId: 'u1',
  ownerName: null,
  escalationLevel: 0,
  source: 'USER',
  replanningEventId: null,
  carryForwardCount: 0,
  pendingAction: null,
  approvalRequestId,
  lastAction: null,
  version: 1,
  createdAt: `${today()}T08:00:00.000Z`,
  updatedAt: `${today()}T08:00:00.000Z`,
});

beforeEach(() => {
  stubBrowser();
  resetApis();
  invalidateStudio();
  moveItems.mockReset();
  useSession.setState({ userId: 'u1' });
  useToasts.setState({ items: [] });
  api.masterValues.mockResolvedValue({ values: [{ id: 'r', code: 'ROUTE', labels: { en: 'Route change' }, color: null, metadata: {}, parentValueId: null, parentCode: null, sortOrder: 1 }] });
});
afterEach(() => vi.unstubAllGlobals());

describe('planned moves: rules', () => {
  it('movable = a still-PLANNED visit from today on with no move waiting', () => {
    const d = today();
    expect(isMovable(visit('a', d), d)).toBe(true);
    expect(isMovable(visit('a', '2000-01-01'), d)).toBe(false);
    expect(isMovable(visit('a', d, { state: 'EXECUTED' }), d)).toBe(false);
    expect(isMovable(visit('a', d, { itemType: 'ACTIVITY' }), d)).toBe(false);
    expect(isMovable(visit('a', d), d, new Set(['a']), 'a')).toBe(false);
  });
  it('a daily item waits when its weekly item has a pending move; actioned moves do not count', () => {
    const plan = { items: [visit('d1', today(), { sourceItemId: 'w1' }), visit('d2', today())] };
    expect([...pendingMoveIds(plan, [exRow('w1', 'apr-1'), exRow('d2', null), exRow('x', 'apr-2', 'ACTIONED')])]).toEqual(['d1']);
  });
  it('lands on the chosen day; a reassignment keeps the day (today when it has passed)', () => {
    expect(landingDay('RESCHEDULE', { date: '2027-01-04' }, '2027-01-06', '2027-01-05')).toBe('2027-01-06');
    expect(landingDay('REASSIGN', { date: '2027-01-07' }, '', '2027-01-05')).toBe('2027-01-07');
    expect(landingDay('REASSIGN', { date: '2027-01-02' }, '', '2027-01-05')).toBe('2027-01-05');
  });
});

describe('planned moves in the plan builder', () => {
  const open = () => renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });
  const lockedPlan = (items: PlanItem[]) => ({ ...emptyPlan(), status: 'APPROVED', statusCategory: 'IN_PROGRESS', locked: true, lockedReason: 'APPROVED', items });

  it('moves one visit: validation by code, preview of the receiving day, then POST …/items/move with a reason', async () => {
    grant('plan.record.view', 'exception.record.action', 'exception.record.view');
    const p = lockedPlan([visit('i1', today())]);
    api.plansGet.mockResolvedValue(p);
    api.plansList.mockResolvedValue(pageOf([{ ...p, id: 'week-1' }]));
    api.plansImpact.mockResolvedValue({ ...emptyImpact('week-1'), days: [{ date: today(), planned: 3, capacity: 8, working: true, reason: null }] });
    moveItems.mockResolvedValue({ moved: [exRow('i1', null, 'ACTIONED')], plan: p });
    open();
    fireEvent.click(await screen.findByTestId('p8-item-planned-move-1'));
    // Reschedule needs a day and a reason.
    fireEvent.click(screen.getByTestId('p8-move-preview'));
    expect(await screen.findByText(t('err.field.REQUIRED.move.date'))).toBeInTheDocument();
    expect(screen.getByText(t('err.field.REQUIRED.move.reason'))).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('p8-move-date'), { target: { value: today() } });
    fireEvent.change(screen.getByTestId('p8-move-remark'), { target: { value: 'Shop closed in the morning' } });
    fireEvent.click(screen.getByTestId('p8-move-preview'));
    // Same day, same person: nothing lands elsewhere.
    expect(await screen.findByText(t('p8.move.sameDays'))).toBeInTheDocument();
    const tomorrow = new Date(`${today()}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const d2 = tomorrow.toISOString().slice(0, 10);
    api.plansImpact.mockResolvedValue({ ...emptyImpact('week-1'), days: [{ date: d2, planned: 8, capacity: 8, working: true, reason: null }] });
    fireEvent.change(screen.getByTestId('p8-move-date'), { target: { value: d2 } });
    fireEvent.click(screen.getByTestId('p8-move-preview'));
    const day = await screen.findByTestId('p8-move-impact-day');
    expect(day).toHaveTextContent(t('p8.move.impactLoad', { n: 9, max: 8 }));
    expect(day.className).toContain('text-red-700');
    fireEvent.click(screen.getByTestId('p8-move-confirm'));
    await waitFor(() => expect(moveItems).toHaveBeenCalledTimes(1));
    const [planId, body, key] = moveItems.mock.calls[0];
    expect(planId).toBe('plan-1');
    expect(body).toEqual({ version: 1, action: 'RESCHEDULE', itemIds: ['i1'], date: d2, reason: 'Shop closed in the morning' });
    expect(typeof key).toBe('string');
    await waitFor(() => expect(useToasts.getState().items.some((x) => x.title === tn('p8.move.done', 1))).toBe(true));
  });

  it('moves the whole remaining plan to another person; a move routed for approval says it waits', async () => {
    grant('plan.record.view', 'exception.record.action');
    const p = lockedPlan([visit('i1', today()), visit('i2', today())]);
    api.plansGet.mockResolvedValue(p);
    moveItems.mockResolvedValue({ moved: [exRow('i1', 'apr-1'), exRow('i2', 'apr-1')], plan: p });
    api.orgUsers.mockResolvedValue(pageOf([{ id: 'u-2', name: 'Ravi K', fullName: 'Ravi K', email: null, status: 'ACTIVE' }], 50));
    open();
    fireEvent.click(await screen.findByTestId('p8-builder-move-all'));
    expect(screen.getByTestId('p8-move-count')).toHaveTextContent(tn('p8.move.remaining', 2, { from: '' }).split(' ')[0]);
    fireEvent.change(screen.getByTestId('p8-move-action'), { target: { value: 'REASSIGN' } });
    fireEvent.click(screen.getByTestId('p8-move-preview'));
    expect(await screen.findByText(t('err.field.REQUIRED.move.userId', { employee: 'x' }).split('x')[0], { exact: false })).toBeInTheDocument();
    expect(api.plansList).not.toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: 'u-2' }));
  });

  it('rescheduling the whole remaining plan sends no item ids; moves routed for approval say they wait', async () => {
    grant('plan.record.view', 'exception.record.action');
    const p = lockedPlan([visit('i1', today()), visit('i2', today())]);
    api.plansGet.mockResolvedValue(p);
    moveItems.mockResolvedValue({ moved: [exRow('i1', 'apr-1'), exRow('i2', 'apr-1')], plan: p });
    open();
    fireEvent.click(await screen.findByTestId('p8-builder-move-all'));
    fireEvent.change(screen.getByTestId('p8-move-date'), { target: { value: today() } });
    fireEvent.change(screen.getByTestId('p8-move-remark'), { target: { value: 'Route change' } });
    fireEvent.click(screen.getByTestId('p8-move-preview'));
    expect(await screen.findByTestId('p8-move-approval-note')).toHaveTextContent(t('p8.move.approvalMaybe'));
    fireEvent.click(screen.getByTestId('p8-move-confirm'));
    await waitFor(() => expect(moveItems).toHaveBeenCalledTimes(1));
    expect(moveItems.mock.calls[0][1]).toEqual({ version: 1, action: 'RESCHEDULE', date: today(), reason: 'Route change' });
    await waitFor(() => expect(useToasts.getState().items.some((x) => x.tone === 'info' && x.title === tn('p8.move.waiting', 2))).toBe(true));
  });

  it('a pending move shows on the item and the plan, and that item offers no move', async () => {
    grant('plan.record.view', 'exception.record.action', 'exception.record.view');
    api.plansGet.mockResolvedValue(lockedPlan([visit('i1', today()), visit('i2', today())]));
    api.exceptionsList.mockResolvedValue(pageOf([exRow('i1', 'apr-1')]));
    open();
    expect(await screen.findByTestId('p8-builder-moves-pending')).toHaveTextContent(tn('p8.move.pendingN', 1));
    expect(api.exceptionsList).toHaveBeenCalledWith(expect.objectContaining({ kind: 'PLANNED_MOVE', status: 'OPEN', userId: 'u-owner' }));
    const first = screen.getByTestId('p8-item-1');
    expect(within(first).getByTestId('p8-item-move-pending')).toBeInTheDocument();
    expect(within(first).queryByTestId('p8-item-planned-move-1')).toBeNull();
    expect(within(screen.getByTestId('p8-item-2')).getByTestId('p8-item-planned-move-2')).toBeInTheDocument();
  });

  it('without exception.record.action nothing offers a move', async () => {
    grant('plan.record.view');
    api.plansGet.mockResolvedValue(lockedPlan([visit('i1', today())]));
    open();
    await screen.findByTestId('p8-item-1');
    expect(screen.queryByTestId('p8-builder-move-all')).toBeNull();
    expect(screen.queryByTestId('p8-item-planned-move-1')).toBeNull();
    expect(api.exceptionsList).not.toHaveBeenCalled();
  });
});

describe('screen-state gaps', () => {
  it('week closure without a week period shows the empty state, not a spinner', async () => {
    grant('plan.record.view');
    api.periodsList.mockResolvedValue([]);
    renderScreen(<WeekClosurePage />, { path: '/org/week-closure' });
    expect(await screen.findByText(t('p8.period.noneHere'))).toBeInTheDocument();
    expect(api.closureSummary).not.toHaveBeenCalled();
  });

  it('my plans and my targets without an identity say so and ask nothing', async () => {
    useSession.setState({ userId: '' });
    grant('plan.record.view', 'target.record.view');
    renderScreen(<MyPlansPage />, { path: '/me/beat-plan' });
    expect(await screen.findByTestId('p8-me-no-user')).toHaveTextContent(t('p8.me.noUser'));
    expect(api.plansList).not.toHaveBeenCalled();
  });
  it('my targets without an identity', async () => {
    useSession.setState({ userId: '' });
    grant('target.record.view');
    renderScreen(<MyTargetsPage />, { path: '/me/targets' });
    expect(await screen.findByTestId('p8-me-no-user')).toHaveTextContent(t('p8.me.noUser'));
    expect(api.targetsAchievement).not.toHaveBeenCalled();
  });

  it('a failed exception count is visible with a retry', async () => {
    grant('exception.record.view');
    api.openExceptionCounts.mockRejectedValueOnce(serverError());
    renderScreen(<ExceptionsPage />, { path: '/org/exceptions' });
    expect(await screen.findByTestId('p8-exc-counts-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('p8-exc-counts-retry'));
    await waitFor(() => expect(api.openExceptionCounts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('p8-exc-counts-error')).toBeNull());
  });

  it('a 403 from the server shows the permission-denied state (no retry)', async () => {
    grant('plan.record.view');
    api.plansList.mockRejectedValue(forbidden());
    renderScreen(<PlansPage />, { path: '/org/beat-plans' });
    expect(await screen.findByTestId('denied-state')).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.queryByRole('button', { name: t('common.retry') })).toBeNull();
  });
  it('a 403 on the plan builder too', async () => {
    grant('plan.record.view');
    api.plansGet.mockRejectedValue(forbidden());
    renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });
    expect(await screen.findByTestId('denied-state')).toBeInTheDocument();
  });
});
