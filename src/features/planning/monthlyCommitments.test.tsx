/**
 * P8-B5 monthly plan editor: commitments are a measure from the organization's target_type list + a value (+ an
 * optional share of the target), activities a title + date range; the editor compares what is committed with the
 * node's target and with the visits the weekly plans already hold; field problems are worded by error code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from '@/i18n';
import { ApiError } from '@/api/errors';
import { invalidateStudio } from '@/features/studio/hooks';
import { platformErrorView } from '@/features/platform/errors';
import { useSession } from '@/store/session';
import { api, emptyPlan, grant, periodOf, renderScreen, resetApis, stubBrowser } from './screenStates.helpers';
import { activityIssues, commitmentIssues, commitmentRows, committedByMetric, shareOptions } from './MonthlyCommitments';
import { editBodyOf, type Draft } from './PlanBuilder';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const { default: PlanBuilderPage } = await import('./PlanBuilder');

const type = (code: string, unit: string, kpiKey: string | null) => ({ code, labels: { en: code }, unit, aggregation: 'SUM', kpiKey });
const master = (code: string, en: string, unit: string, kpiKey: string) => ({
  id: code,
  code,
  labels: { en },
  color: null,
  metadata: { unit, aggregation: 'SUM', kpiKey },
  parentValueId: null,
  parentCode: null,
  sortOrder: 1,
});

function monthPlan(items: unknown[] = []) {
  const m = periodOf('MONTH');
  return {
    ...emptyPlan(),
    kind: 'MONTH' as const,
    periodId: m.id,
    periodStart: m.startDate,
    periodEnd: m.endDate,
    nodeId: 'n-west',
    nodeName: 'West zone',
    ownerUserId: null,
    ownerName: null,
    editable: true,
    items,
  };
}
const commitment = (id: string, metricCode: string, value: number) => ({
  id,
  planId: 'plan-1',
  itemType: 'COMMITMENT',
  userId: null,
  userName: null,
  customerId: null,
  customerCode: null,
  customerName: null,
  customerLat: null,
  customerLng: null,
  beatId: null,
  beatCode: null,
  date: null,
  endDate: null,
  sequence: 1,
  timeFrom: null,
  timeTo: null,
  purposeCode: null,
  priorityCode: null,
  expectedOutcome: null,
  taskRef: null,
  targetRef: null,
  metricCode,
  value,
  title: null,
  source: 'MANUAL',
  originItemId: null,
  sourceItemId: null,
  state: 'PLANNED',
  visitId: null,
  visitStatus: null,
  origin: null,
  version: 1,
});

beforeEach(() => {
  stubBrowser();
  resetApis();
  invalidateStudio();
  useSession.setState({ userId: 'u1' });
  api.masterValues.mockResolvedValue({ values: [master('VISIT', 'Visits', 'COUNT', 'completed_visits'), master('SALES', 'Sales', 'CURRENCY', 'sales_value')] });
});
afterEach(() => vi.unstubAllGlobals());

describe('pure rules', () => {
  it('sums commitments per measure, leaving cancelled lines out', () => {
    const m = committedByMetric([
      { itemType: 'COMMITMENT', metricCode: 'VISIT', value: 60, state: 'PLANNED' },
      { itemType: 'COMMITMENT', metricCode: 'VISIT', value: 40, state: null },
      { itemType: 'COMMITMENT', metricCode: 'VISIT', value: 99, state: 'CANCELLED' },
      { itemType: 'ACTIVITY', metricCode: null, value: null, state: null },
    ]);
    expect([...m]).toEqual([['VISIT', 100]]);
  });
  it('compares with the target, and with the weekly plans only for the measure the visits count', () => {
    const rows = commitmentRows(
      new Map([
        ['VISIT', 100],
        ['SALES', 9000],
      ]),
      [
        { typeCode: 'VISIT', type: type('VISIT', 'COUNT', 'completed_visits'), target: 90, planned: 120, actual: 0, gap: 90, achievementPct: 0 },
        { typeCode: 'SALES', type: type('SALES', 'CURRENCY', 'sales_value'), target: 10000, planned: 9000, actual: 0, gap: 10000, achievementPct: 0 },
        { typeCode: 'COLLECTION', type: type('COLLECTION', 'CURRENCY', 'collection_value'), target: 500, planned: null, actual: 0, gap: 500, achievementPct: 0 },
      ],
      () => undefined,
    );
    expect(rows.find((r) => r.code === 'VISIT')).toMatchObject({ committed: 100, target: 90, weekly: 120, overTarget: true, weeklyOver: true });
    expect(rows.find((r) => r.code === 'SALES')).toMatchObject({ committed: 9000, target: 10000, weekly: null, overTarget: false, weeklyOver: false });
    expect(rows.find((r) => r.code === 'COLLECTION')).toMatchObject({ committed: null, target: 500 });
  });
  it('words problems by error code', () => {
    expect(commitmentIssues({ metricCode: null, value: null })).toEqual({ metricCode: t('err.field.REQUIRED.items.metricCode'), value: t('err.field.REQUIRED.items.value') });
    expect(commitmentIssues({ metricCode: 'VISIT', value: -1 }).value).toBe(t('err.field.OUT_OF_RANGE.items.value'));
    expect(commitmentIssues({ metricCode: 'VISIT', value: 0 })).toEqual({});
    const p = { start: '2027-01-01', end: '2027-01-31' };
    expect(activityIssues({ title: ' ', from: '2027-01-05', to: '' }, p).title).toBe(t('err.field.REQUIRED.items.title'));
    expect(activityIssues({ title: 'Launch', from: '2026-12-31', to: '' }, p).from).toBe(t('err.field.OUTSIDE_PERIOD.items.date', p));
    expect(activityIssues({ title: 'Launch', from: '2027-01-10', to: '2027-01-05' }, p).to).toBe(t('err.field.OUTSIDE_PERIOD.items.endDate', p));
    expect(activityIssues({ title: 'Launch', from: '2027-01-10', to: '2027-01-20' }, p)).toEqual({});
  });
  it('server item issues and the weekly-over-commitment refusal are translated', () => {
    const v = platformErrorView(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'items.0.metricCode', code: 'REQUIRED', message: 'REQUIRED' }] }));
    expect(v.fields?.['items.0.metricCode']).toBe(t('err.field.REQUIRED.items.metricCode'));
    const e = platformErrorView(new ApiError({ code: 'EXCEEDS_PARENT', message: 'x', status: 409, details: { metricCode: 'VISIT', nodeId: 'n', parentValue: 100, allocated: 112, remaining: -12 } }));
    expect(e.message).toBe(t('err.EXCEEDS_PARENT.metric', { allocated: '112', parent: '100', over: '12' }));
  });
  it('a week across a month end names the month it is about (P11-C75); other dates as a range', () => {
    const d = { metricCode: 'VISIT', nodeId: 'n', parentValue: 40, allocated: 42, remaining: -2 };
    const month = platformErrorView(new ApiError({ code: 'EXCEEDS_PARENT', message: 'x', status: 409, details: { ...d, periodStart: '2027-01-01', periodEnd: '2027-01-31' } }));
    expect(month.message).toBe('For January 2027, this plans 42 where the level above allows 40 (2 over). Lower it, or ask for the level above to change first.');
    const range = platformErrorView(new ApiError({ code: 'EXCEEDS_PARENT', message: 'x', status: 409, details: { ...d, periodStart: '2027-01-04', periodEnd: '2027-01-31' } }));
    expect(range.message).toMatch(/^For \S.* – \S.*, this plans 42/);
    const broken = platformErrorView(new ApiError({ code: 'EXCEEDS_PARENT', message: 'x', status: 409, details: { ...d, periodStart: 'soon', periodEnd: null } }));
    expect(broken.message).toBe(t('err.EXCEEDS_PARENT.metric', { allocated: '42', parent: '40', over: '2' }));
  });
  it('offers the whole target or a share under the plan node', () => {
    const target = {
      id: 't1',
      nodeId: 'n-root',
      allocations: [
        { id: 'a-west', parentAllocationId: null, nodeId: 'n-west', nodeName: 'West zone', userId: null, userName: null },
        { id: 'a-pune', parentAllocationId: 'a-west', nodeId: 'n-pune', nodeName: 'Pune', userId: null, userName: null },
        { id: 'a-asha', parentAllocationId: 'a-west', nodeId: null, nodeName: null, userId: 'u', userName: 'Asha' },
        { id: 'a-east', parentAllocationId: null, nodeId: 'n-east', nodeName: 'East', userId: null, userName: null },
      ],
    } as never;
    expect(shareOptions(target, 'n-west', 'West zone')).toEqual([
      { value: 'a-west', label: t('p8.commit.forWhole', { name: 'West zone' }) },
      { value: 'a-pune', label: 'Pune' },
      { value: 'a-asha', label: 'Asha' },
    ]);
    expect(shareOptions(target, 'n-other', 'Other')).toEqual([]);
  });
  it('a whole-month commitment is sent without a day; an activity with its range', () => {
    const base = {
      key: 'k',
      source: 'MANUAL',
      state: null,
      carryCount: 0,
      origin: null,
      visitStatus: null,
      customerId: null,
      customerName: null,
      customerCode: null,
      lat: null,
      lng: null,
      beatId: null,
      timeFrom: null,
      timeTo: null,
      purposeCode: null,
      priorityCode: null,
      expectedOutcome: null,
      sequence: 1,
    } as const;
    const c: Draft = { ...base, key: 'c', itemType: 'COMMITMENT', title: null, date: '2027-01-01', hasDate: false, endDate: null, metricCode: 'VISIT', value: 120, targetRef: 'a-west' };
    const a: Draft = { ...base, key: 'a', itemType: 'ACTIVITY', title: 'Launch', date: '2027-01-05', hasDate: true, endDate: '2027-01-12', metricCode: null, value: null, targetRef: null };
    const body = editBodyOf(3, [], [c, a], 'Month plan');
    expect(body.add).toEqual([
      expect.objectContaining({ itemType: 'COMMITMENT', date: null, metricCode: 'VISIT', value: 120, targetRef: 'a-west' }),
      expect.objectContaining({ itemType: 'ACTIVITY', title: 'Launch', date: '2027-01-05', endDate: '2027-01-12' }),
    ]);
    expect(body.sequences).toEqual([]);
  });
});

describe('monthly plan editor', () => {
  const open = () => renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });

  it('shows commitments against the target and the weekly plans, and adds a commitment and an activity', async () => {
    grant('plan.record.view', 'plan.record.edit', 'target.record.view');
    api.plansGet.mockResolvedValue(monthPlan([commitment('i1', 'VISIT', 100)]));
    api.targetsAchievement.mockResolvedValue({
      ...(await import('./screenStates.helpers')).emptyAchievement(),
      subjectKind: 'NODE',
      items: [{ typeCode: 'VISIT', type: type('VISIT', 'COUNT', 'completed_visits'), target: 90, planned: 120, actual: 10, gap: 80, achievementPct: 11 }],
    });
    open();
    const row = await screen.findByTestId('p8-commit-row-VISIT');
    expect(within(row).getByTestId('p8-commit-committed')).toHaveTextContent('100');
    expect(within(row).getByTestId('p8-commit-target')).toHaveTextContent('90');
    expect(within(row).getByTestId('p8-commit-weekly')).toHaveTextContent('120');
    expect(within(row).getByTestId('p8-commit-over-target')).toBeInTheDocument();
    expect(within(row).getByTestId('p8-commit-weekly-over')).toBeInTheDocument();
    expect(api.targetsAchievement).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n-west' }));
    // No calendar / visit candidates on a monthly plan.
    expect(screen.queryByTestId('p8-builder-calendar')).toBeNull();

    // Empty form: both problems by code, nothing added.
    fireEvent.click(screen.getByTestId('p8-commitment-add'));
    expect(await screen.findByText(t('err.field.REQUIRED.items.metricCode'))).toBeInTheDocument();
    expect(screen.getByText(t('err.field.REQUIRED.items.value'))).toBeInTheDocument();

    await waitFor(() => expect(screen.getByTestId('p8-commitment-metric').querySelectorAll('option').length).toBeGreaterThan(1));
    fireEvent.change(screen.getByTestId('p8-commitment-metric'), { target: { value: 'SALES' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: t('p8.commit.value') }), { target: { value: '25000' } });
    fireEvent.click(screen.getByTestId('p8-commitment-add'));
    expect(await screen.findByTestId('p8-commitment-2')).toHaveTextContent('Sales');
    expect(await screen.findByTestId('p8-commit-row-SALES')).toBeInTheDocument();
    expect(screen.getByTestId('p8-builder-dirty')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('p8-activity-title'), { target: { value: 'Monsoon campaign' } });
    fireEvent.click(screen.getByTestId('p8-activity-add'));
    expect(await screen.findByTestId('p8-activity-1')).toHaveTextContent('Monsoon campaign');
  });

  it('submitting shows the commitments above the target from the impact; under policy BLOCK it says it will be refused', async () => {
    grant('plan.record.view', 'plan.record.edit', 'plan.record.submit');
    api.plansGet.mockResolvedValue({ ...monthPlan([commitment('i1', 'VISIT', 120)]), actions: [{ action: 'submit', to: 'SUBMITTED', labels: { en: 'Submit' }, reasonRequired: false }] });
    api.plansImpact.mockResolvedValue({
      ...(await import('./screenStates.helpers')).emptyImpact(),
      targetWarnings: [{ metricCode: 'VISIT', targetId: 't1', allocationId: 'a-west', parentValue: 100, allocated: 120, remaining: -20, blocking: true }],
    });
    open();
    fireEvent.click(await screen.findByTestId('p8-builder-submit'));
    const w = await screen.findByTestId('p8-impact-target-warnings');
    await waitFor(() => expect(w).toHaveTextContent('Visits'));
    expect(w).toHaveTextContent('120');
    expect(w).toHaveTextContent('100');
    expect(screen.getByText(t('p8.commit.overTargetBlocks'))).toBeInTheDocument();
  });

  it('server targetRef issues are worded by code', () => {
    for (const code of ['TARGET_MISMATCH', 'NOT_IN_SCOPE', 'NOT_FOUND'] as const) {
      const v = platformErrorView(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'items.0.targetRef', code, message: code }] }));
      expect(v.fields?.['items.0.targetRef']).toBe(t(`err.field.${code}.items.targetRef`));
    }
  });

  it('without target.record.view the comparison says so and asks nothing', async () => {
    grant('plan.record.view', 'plan.record.edit');
    api.plansGet.mockResolvedValue(monthPlan());
    open();
    expect(await screen.findByTestId('p8-commit-compare-none')).toBeInTheDocument();
    expect(screen.getByText(t('p8.commit.empty'))).toBeInTheDocument();
    expect(screen.getByText(t('p8.activity.empty'))).toBeInTheDocument();
    expect(api.targetsAchievement).not.toHaveBeenCalled();
  });
});
