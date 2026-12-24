/**
 * Phase 9 UI review (docs/generated/PHASE9_UI_REVIEW.md) — web tests for the fixed items: H1 sparse register rows
 * drawn by date (one Tab stop), H2 own leave cancel, H3 confirmations (policy deactivate, channel off), H4 the
 * correction impact, M3 leave adjustment preview, M4 apply-leave date error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from '@/i18n';
import { useConfirmStore } from '@/store/toast';
import { invalidateStudio } from '@/features/studio/hooks';
import { api, grant, pageOf, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';
import { registerRowSchema, type CorrectionRow, type LeaveRequest } from './schemas';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);

vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  const wrap = (group: string, methods: string[]) => ({ ...real[group], ...Object.fromEntries(methods.map((m) => [m, (...a: never[]) => fw[`${group}.${m}`](...a)])) });
  return {
    ...real,
    attendanceApi: wrap('attendanceApi', ['register', 'day']),
    leaveApi: wrap('leaveApi', ['cancel', 'balances']),
    expensesApi: wrap('expensesApi', ['policies', 'deactivatePolicy']),
    notifyAdminApi: wrap('notifyAdminApi', ['channels', 'events', 'updateChannel']),
  };
});

const { RegisterPanel, CorrectionImpact } = await import('./Attendance');
const { AdjustDialog, ApplyDialog, CancelLeaveDialog } = await import('./Leave');
const { ExpensesPage } = await import('./Expenses');
const { NotificationSettingsPage } = await import('./Notifications');

const mv = (code: string, en: string, metadata: Record<string, unknown> = {}) => ({ id: code, code, labels: { en }, color: null, metadata, parentValueId: null, parentCode: null, sortOrder: 1 });
const MASTERS: Record<string, unknown[]> = {
  attendance_status: [mv('PRESENT', 'Present', { kind: 'PRESENT' }), mv('ABSENT', 'Absent', { kind: 'ABSENT' })],
  leave_type: [mv('CASUAL', 'Casual', { allowNegative: false })],
  expense_type: [mv('FOOD', 'Food')],
  work_type: [mv('FIELD', 'Field work')],
};
const day = (date: string, statusCode: string) => ({
  date,
  dayId: `d-${date}`,
  statusCode,
  statusCodes: [],
  checkInAt: null,
  checkOutAt: null,
  workedMinutes: 480,
  lateMinutes: null,
  flags: [],
  correctionPending: false,
  leaveTypeCode: null,
});
const answer = (ok: boolean) => useConfirmStore.getState().close(ok ? '' : false);

beforeEach(() => {
  stubBrowser();
  resetApis();
  for (const k of Object.keys(fw)) delete fw[k];
  api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: MASTERS[key] ?? [] })) as never);
});
afterEach(() => {
  invalidateStudio();
  if (useConfirmStore.getState().open) answer(false);
});

describe('H1 register: the server sends only recorded days', () => {
  it('parses a sparse row (contract)', () => {
    const row = registerRowSchema.parse({
      userId: 'u1',
      userName: 'A',
      employeeCode: null,
      nodeName: null,
      days: [day('2026-12-03', 'PRESENT')],
      totals: { present: 1, absent: 0, late: 0, earlyExit: 0, halfDay: 0, leave: 0, weeklyOff: 0, holiday: 0, onDuty: 0, workedMinutes: 480, attended: 1, halfDayLeave: 0, workedOnOffDay: 0 },
    });
    expect(row.days).toHaveLength(1);
  });
  it('draws each recorded day under its own date and keeps one Tab stop for the grid', async () => {
    fw['attendanceApi.register'] = vi.fn((q: { from: string }) =>
      Promise.resolve(
        pageOf([
          {
            userId: 'u1',
            userName: 'Asha',
            employeeCode: null,
            nodeName: null,
            days: [day(`${q.from.slice(0, 8)}03`, 'PRESENT'), day(`${q.from.slice(0, 8)}10`, 'ABSENT')],
            totals: { present: 1, absent: 1, late: 0, earlyExit: 0, halfDay: 0, leave: 0, weeklyOff: 0, holiday: 0, onDuty: 0, workedMinutes: 480, attended: 1, halfDayLeave: 0, workedOnOffDay: 0 },
          },
        ]),
      ),
    ) as unknown as Fn;
    renderScreen(<RegisterPanel />);
    const grid = await screen.findByTestId('p9-att-grid');
    await waitFor(() => expect(within(grid).getAllByTestId('p9-att-cell')).toHaveLength(2));
    const row = within(grid).getAllByRole('row')[1];
    const cells = within(row).getAllByRole('gridcell');
    expect(cells.length).toBeGreaterThanOrEqual(28);
    // Day 3 and day 10 hold the records; day 1 is empty; the totals stay in their own columns.
    expect(within(cells[2]).getByRole('button').getAttribute('aria-label')).toContain('Present');
    expect(within(cells[9]).getByRole('button').getAttribute('aria-label')).toContain('Absent');
    expect(within(cells[0]).getByRole('button')).toHaveAttribute('data-testid', 'p9-att-cell-empty');
    // Roving tab index: one focusable cell; the arrow key moves it.
    const tabbable = within(grid)
      .getAllByRole('button')
      .filter((b) => b.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    fireEvent.keyDown(tabbable[0], { key: 'ArrowRight' });
    await waitFor(() => expect(within(cells[1]).getByRole('button').tabIndex).toBe(0));
    expect(screen.getByTestId('p9-att-legend')).toHaveTextContent('Present');
  });
});

describe('H2 cancelling your own leave', () => {
  const leave = (status: string): LeaveRequest =>
    ({
      id: 'l1',
      userId: 'u1',
      userName: 'Asha',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      fromDate: '2027-01-04',
      toDate: '2027-01-05',
      fromHalf: null,
      toHalf: null,
      days: 2,
      status,
      statusLabels: { en: status },
      reason: 'Trip',
      documentFileId: null,
      approvalRequestId: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      balance: null,
      impact: { plannedVisits: 0, replanningEventId: null },
      version: 3,
      createdAt: '2026-12-20T10:00:00Z',
    }) as LeaveRequest;
  it('restates the request and uses "Cancel leave" / "Keep request", never Approve', async () => {
    fw['leaveApi.cancel'] = vi.fn(() => Promise.resolve(leave('CANCELLED'))) as unknown as Fn;
    const done = vi.fn();
    renderScreen(<CancelLeaveDialog row={leave('APPROVED')} typeLabel="Casual" onClose={() => undefined} onDone={done} />);
    expect(screen.getByTestId('p9-leave-cancel-summary')).toHaveTextContent('Casual');
    expect(screen.getByTestId('p9-leave-cancel-summary')).toHaveTextContent('2 days');
    expect(screen.getByText(/gives the 2 days back/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('p9.approve') })).toBeNull();
    expect(screen.getByTestId('p9-leave-keep')).toHaveTextContent(t('p9.leave.keepRequest'));
    fireEvent.click(screen.getByTestId('p9-leave-cancel-confirm'));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(fw['leaveApi.cancel']).toHaveBeenCalledWith('l1', { version: 3 });
  });
});

describe('H3 org-wide changes ask first', () => {
  const policy = {
    id: 'p1',
    code: 'FOOD_CAP',
    name: 'Food cap',
    typeCode: 'FOOD',
    appliesTo: { gradeCodes: [] },
    period: 'PER_DAY',
    capAmount: 500,
    ratePerKm: null,
    receiptRequiredAbove: null,
    distanceTolerancePct: null,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    active: true,
    version: 2,
    updatedAt: '2026-01-01T00:00:00Z',
  };
  it('policy deactivate: nothing happens when the admin keeps it; deactivates after confirming', async () => {
    grant('exp.policy.manage');
    fw['expensesApi.policies'] = vi.fn(() => Promise.resolve([policy])) as unknown as Fn;
    fw['expensesApi.deactivatePolicy'] = vi.fn(() => Promise.resolve({ ...policy, active: false })) as unknown as Fn;
    renderScreen(<ExpensesPage policies />, { path: '/org/expenses/policies' });
    fireEvent.click(await screen.findByTestId('p9-policy-deactivate'));
    await waitFor(() => expect(useConfirmStore.getState().open?.title).toContain('Food cap'));
    expect(useConfirmStore.getState().open?.tone).toBe('danger');
    answer(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(fw['expensesApi.deactivatePolicy']).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('p9-policy-deactivate'));
    await waitFor(() => expect(useConfirmStore.getState().open).not.toBeNull());
    answer(true);
    await waitFor(() => expect(fw['expensesApi.deactivatePolicy']).toHaveBeenCalledWith('p1', { version: 2 }));
  });
  it('channel off says it stops for everyone and asks first', async () => {
    grant('notify.channel.manage');
    fw['notifyAdminApi.channels'] = vi.fn(() => Promise.resolve([{ channel: 'SMS', provider: 'MOCK_SMS', enabled: true, configured: true, version: 1 }])) as unknown as Fn;
    fw['notifyAdminApi.events'] = vi.fn(() => Promise.resolve([])) as unknown as Fn;
    fw['notifyAdminApi.updateChannel'] = vi.fn(() => Promise.resolve({ channel: 'SMS', provider: 'MOCK_SMS', enabled: false, configured: true, version: 2 })) as unknown as Fn;
    renderScreen(<NotificationSettingsPage />, { path: '/org/notifications/settings', at: '/org/notifications/settings?tab=channels' });
    expect(await screen.findByText(t('p9.provider.MOCK_SMS'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(useConfirmStore.getState().open?.message).toContain('In-app notifications keep working'));
    answer(true);
    await waitFor(() => expect(fw['notifyAdminApi.updateChannel']).toHaveBeenCalledWith('SMS', { enabled: false, version: 1 }));
  });
});

describe('H4 the correction approval shows what changes', () => {
  it('original → requested times, worked before → after and the reason', async () => {
    const row = {
      id: 'c1',
      userId: 'u2',
      userName: 'Rohan',
      date: '2026-12-18',
      dayId: null,
      kind: 'MISSED_CHECK_OUT',
      requested: { checkInAt: null, checkOutAt: '2026-12-18T12:30:00.000Z', workTypeCode: null },
      original: { checkInAt: '2026-12-18T04:00:00.000Z', checkOutAt: null, workTypeCode: null, statusCode: 'PRESENT' },
      reasonCode: 'FORGOT_CHECK_OUT',
      reasonLabels: { en: 'Forgot to check out' },
      remark: 'Battery died',
      evidenceFileIds: [],
      status: 'PENDING',
      statusLabels: { en: 'Pending' },
      approvalRequestId: null,
      requestedBy: 'u2',
      requestedByName: 'Rohan',
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      version: 1,
      createdAt: '2026-12-19T00:00:00Z',
    } as CorrectionRow;
    renderScreen(<CorrectionImpact row={row} />);
    const box = screen.getByTestId('p9-corr-impact');
    expect(box).toHaveTextContent('→');
    expect(box).toHaveTextContent('Forgot to check out — Battery died');
    expect(box).toHaveTextContent(t('p9.fmt.hm', { h: 8, m: '30' }));
  });
});

describe('M3 / M4 leave dialogs', () => {
  const bal = { userId: 'u1', userName: 'Asha', typeCode: 'CASUAL', typeLabels: { en: 'Casual' }, year: 2026, opening: 0, accrued: 7, used: 0, pending: 0, adjusted: 0, available: 7, version: 1 };
  it('adjustment shows available → after and blocks a negative balance the type does not allow', async () => {
    renderScreen(<AdjustDialog balance={bal} year={2026} onClose={() => undefined} onDone={() => undefined} />);
    await screen.findByText(t('p9.leave.availableNow', { n: '7' }));
    fireEvent.change(screen.getAllByLabelText(new RegExp(`^${t('p9.leave.delta')}`))[0], { target: { value: '-50' } });
    expect(await screen.findByTestId('p9-leave-adjust-preview')).toHaveTextContent('7 → after -50 = -43');
    expect(screen.getByText(t('p9.leave.negativeBlocked'))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.reason')}`)), { target: { value: 'Fix' } });
    expect(screen.getByTestId('p9-leave-adjust-save')).toBeDisabled();
  });
  it('apply shows an inline error when To is before From', async () => {
    renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.from')}`)), { target: { value: '2027-01-10' } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.to')}`)), { target: { value: '2027-01-08' } });
    expect(await screen.findByText(t('p9.leave.toBeforeFrom'))).toBeInTheDocument();
    expect(screen.getByTestId('p9-leave-send')).toBeDisabled();
  });
});
