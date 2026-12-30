/**
 * Phase 9 backend review head (§11.12) — web wiring: H5 "Correct this day" (on behalf, filer never decides), M15 leave
 * row `actions[]`, M3 INSUFFICIENT_BALANCE, M5 MAX on item adjustments, EW "My attendance" on GET /me/attendance,
 * policy activate, apply-leave server preview, `notTrackingReason` words and "My leave" denied for admins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { hasMessage, t } from '@/i18n';
import { ApiError } from '@/api/errors';
import { platformErrorView } from '@/features/platform/errors';
import { orgDayOf, orgLocalToInstant } from '@/lib/time';
import { useConfirmStore } from '@/store/toast';
import { useSession } from '@/store/session';
import { invalidateStudio } from '@/features/studio/hooks';
import { invalidateRbacCache } from '@/features/rbac/hooks';
import { rbacApi } from '@/features/rbac/api';
import { resetLeaveYearMemory } from '@/lib/leaveYear';
import { api, grant, pageOf, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';
import { NOT_TRACKING_REASONS, type ClaimDetail, type CorrectionRow, type LeaveRequest } from './schemas';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);

vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  const wrap = (group: string, methods: string[]) => ({ ...real[group], ...Object.fromEntries(methods.map((m) => [m, (...a: never[]) => fw[`${group}.${m}`](...a)])) });
  return {
    ...real,
    attendanceApi: wrap('attendanceApi', ['day', 'myDay', 'mine', 'requestCorrection', 'corrections']),
    leaveApi: wrap('leaveApi', ['requests', 'adjust', 'balances', 'preview', 'mine', 'cancel']),
    expensesApi: wrap('expensesApi', ['policies', 'activatePolicy', 'transition']),
  };
});

const { DayDrawer, CorrectionsPanel, MyAttendancePage } = await import('./Attendance');
const { AdjustDialog, ApplyDialog, BalancesPanel, RequestsPanel, MyLeavePage } = await import('./Leave');
const { ExpensesPage, ClaimActionDialog } = await import('./Expenses');

const mv = (code: string, en: string, metadata: Record<string, unknown> = {}) => ({ id: code, code, labels: { en }, color: null, metadata, parentValueId: null, parentCode: null, sortOrder: 1 });
const MASTERS: Record<string, unknown[]> = {
  attendance_status: [mv('PRESENT', 'Present', { kind: 'PRESENT' }), mv('ABSENT', 'Absent', { kind: 'ABSENT' })],
  attendance_correction_reason: [mv('FORGOT', 'Forgot to mark')],
  leave_type: [mv('CASUAL', 'Casual', { allowNegative: false })],
  expense_type: [mv('FOOD', 'Food')],
  work_type: [mv('FIELD', 'Field work')],
};
const answer = (ok: boolean) => useConfirmStore.getState().close(ok ? '' : false);
const ME = 'me-1';

beforeEach(() => {
  resetLeaveYearMemory();
  stubBrowser();
  resetApis();
  for (const k of Object.keys(fw)) delete fw[k];
  useSession.setState({ userId: ME });
  api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: MASTERS[key] ?? [] })) as never);
});
afterEach(() => {
  invalidateStudio();
  invalidateRbacCache();
  resetLeaveYearMemory();
  if (useConfirmStore.getState().open) answer(false);
});

const correction = (over: Partial<CorrectionRow> = {}): CorrectionRow => ({
  id: 'c1',
  userId: 'u2',
  userName: 'Asha',
  date: '2026-12-21',
  dayId: 'd1',
  kind: 'MISSED_CHECK_OUT',
  requested: { checkInAt: null, checkOutAt: '2026-12-21T13:00:00Z', workTypeCode: null },
  original: { checkInAt: '2026-12-21T04:00:00Z', checkOutAt: null, workTypeCode: null, statusCode: 'PRESENT' },
  reasonCode: 'FORGOT',
  reasonLabels: { en: 'Forgot to mark' },
  remark: null,
  evidenceFileIds: [],
  status: 'PENDING',
  statusLabels: { en: 'Pending' },
  approvalRequestId: null,
  requestedBy: 'u2',
  requestedByName: 'Asha',
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  decisionComment: null,
  version: 1,
  createdAt: '2026-12-22T05:00:00Z',
  ...over,
});
const detail = (userId: string, userName: string) => ({
  day: {
    id: 'd1',
    date: '2026-12-21',
    checkInAt: '2026-12-21T04:00:00Z',
    checkInLat: null,
    checkInLng: null,
    checkOutAt: null,
    checkOutLat: null,
    checkOutLng: null,
    version: 2,
    statusCode: 'PRESENT',
    statusCodes: ['PRESENT'],
    statusLabels: { en: 'Present' },
    workTypeCode: 'FIELD',
    shiftCode: 'GENERAL',
    // UI review H4: the server sends instants (as the mock now does)
    expectedStart: orgLocalToInstant('2026-12-21', '09:30'),
    expectedEnd: orgLocalToInstant('2026-12-21', '18:30'),
    lateMinutes: null,
    earlyExitMinutes: null,
    workedMinutes: null,
    breakMinutes: 0,
    onBreakSince: null,
    checkInAccuracyM: null,
    checkOutAccuracyM: null,
    checkInGeofence: null,
    checkOutGeofence: null,
    selfieFileId: null,
    flags: [],
    autoCheckedOut: false,
    clientCheckInAt: null,
    clientCheckOutAt: null,
    source: 'APP',
    leaveTypeCode: null,
  },
  userId,
  userName,
  events: [],
  corrections: [],
  selfie: null,
  visits: { planned: 0, completed: 0 },
});

describe('H5: "Correct this day" in the day drawer', () => {
  it('an approver files on behalf (userId, fixed date, shift times) and then cannot decide it', async () => {
    grant('att.record.view', 'att.correction.approve');
    fw['attendanceApi.day'] = vi.fn(() => Promise.resolve(detail('u2', 'Asha'))) as unknown as Fn;
    fw['attendanceApi.requestCorrection'] = vi.fn(() => Promise.resolve(correction({ id: 'c-onbehalf' }))) as unknown as Fn;
    renderScreen(<DayDrawer id="d1" onClose={() => undefined} />);
    fireEvent.click(await screen.findByTestId('p9-att-correct-day'));
    expect(await screen.findByTestId('p9-corr-onbehalf')).toHaveTextContent('Asha');
    expect(screen.getByLabelText(new RegExp(`^${t('p9.date')}`))).toBeDisabled();
    expect(screen.getByTestId('p9-att-day')).toHaveTextContent('09:30 – 18:30');
    expect((screen.getByLabelText(new RegExp(`^${t('p9.att.checkOut')}`)) as HTMLInputElement).value).toBe('18:30');
    fireEvent.change(screen.getByTestId('p9-corr-reason'), { target: { value: 'FORGOT' } });
    // an empty time blocks Send (a cut instant once counted as filled)
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.att.checkOut')}`)), { target: { value: '' } });
    expect(screen.getByTestId('p9-corr-send')).toBeDisabled();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.att.checkOut')}`)), { target: { value: '18:30' } });
    fireEvent.click(screen.getByTestId('p9-corr-send'));
    await waitFor(() => expect(fw['attendanceApi.requestCorrection']).toHaveBeenCalled());
    const body = (fw['attendanceApi.requestCorrection'].mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(body).toMatchObject({ userId: 'u2', date: '2026-12-21', kind: 'MISSED_CHECK_OUT', reasonCode: 'FORGOT' });

    // §11.12: the server names the filer — my on-behalf filing shows "Filed by" and no Approve / Reject; another
    // pending row (filed by the person) keeps them.
    fw['attendanceApi.corrections'] = vi.fn(() =>
      Promise.resolve(
        pageOf([
          correction({ id: 'c-onbehalf', requestedBy: ME, requestedByName: 'Me Admin' }),
          correction({ id: 'c-other', userId: 'u3', userName: 'Ravi', requestedBy: 'u3', requestedByName: 'Ravi' }),
        ]),
      ),
    ) as unknown as Fn;
    renderScreen(<CorrectionsPanel canDecide />);
    await waitFor(() => expect(screen.getAllByTestId('p9-corr-approve')).toHaveLength(1));
    expect(screen.getAllByTestId('p9-corr-filed-by')).toHaveLength(1);
    expect(screen.getByTestId('p9-corr-filed-by')).toHaveTextContent('Me Admin');
  });
  it('without approve (and not my day) there is no button; my own day needs the request key', async () => {
    grant('att.record.view');
    fw['attendanceApi.day'] = vi.fn(() => Promise.resolve(detail('u2', 'Asha'))) as unknown as Fn;
    renderScreen(<DayDrawer id="d1" onClose={() => undefined} />);
    expect(await screen.findByTestId('p9-att-day')).toBeInTheDocument();
    expect(screen.queryByTestId('p9-att-correct-day')).toBeNull();
  });
});

describe('EW: My attendance on GET /me/attendance', () => {
  const myDay = (date: string, over: Record<string, unknown> = {}) => ({
    date,
    dayId: `d-${date}`,
    statusCode: 'PRESENT',
    statusCodes: ['PRESENT'],
    checkInAt: `${date}T04:00:00Z`,
    checkOutAt: `${date}T13:00:00Z`,
    workedMinutes: 540,
    lateMinutes: null,
    flags: [],
    correctionPending: false,
    leaveTypeCode: null,
    nonWorking: null,
    shift: { code: 'GENERAL', start: '09:30', end: '18:30', graceMinutes: 15 },
    expectedStart: orgLocalToInstant(date, '09:30'),
    expectedEnd: orgLocalToInstant(date, '18:30'),
    ...over,
  });
  it('shows my days, a weekly off in words and correction defaults from the shift', async () => {
    grant('att.record.mark', 'att.correction.request');
    fw['attendanceApi.mine'] = vi.fn(() =>
      Promise.resolve({
        userId: ME,
        from: '2026-12-01',
        to: '2026-12-22',
        days: [
          myDay('2026-12-20', { dayId: null, statusCode: null, statusCodes: [], checkInAt: null, checkOutAt: null, workedMinutes: null, nonWorking: { kind: 'WEEKLY_OFF', label: null }, shift: null }),
          myDay('2026-12-21'),
        ],
        totals: { present: 1, absent: 0, late: 0, earlyExit: 0, halfDay: 0, leave: 0, weeklyOff: 1, holiday: 0, onDuty: 0, workedMinutes: 540, attended: 1, halfDayLeave: 0, workedOnOffDay: 0 },
      }),
    ) as unknown as Fn;
    fw['attendanceApi.corrections'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    renderScreen(<MyAttendancePage />, { path: '/me/attendance' });
    expect(await screen.findByText(t('p9.nonWorking.WEEKLY_OFF'))).toBeInTheDocument();
    expect(screen.getByTestId('p9-my-att-totals')).toBeInTheDocument();
    expect(fw['attendanceApi.mine']).toHaveBeenCalledWith(expect.objectContaining({ from: expect.stringMatching(/-01$/) }));
    // Only the worked day offers a correction; the dialog starts from that day's shift.
    const correct = screen.getAllByTestId('p9-my-day-correct');
    expect(correct).toHaveLength(1);
    fireEvent.click(correct[0]);
    expect(((await screen.findByLabelText(new RegExp(`^${t('p9.att.checkOut')}`))) as HTMLInputElement).value).toBe('18:30');
    expect(screen.getByLabelText(new RegExp(`^${t('p9.date')}`))).toHaveValue('2026-12-21');
  });
  it('is denied without any of the my-attendance keys', async () => {
    grant('leave.request.approve');
    renderScreen(<MyAttendancePage />, { path: '/me/attendance' });
    expect(await screen.findByTestId('denied-state')).toBeInTheDocument();
  });
});

describe('M15: leave rows show only the server actions', () => {
  const leave = (id: string, actions: LeaveRequest['actions']): LeaveRequest => ({
    id,
    userId: `u-${id}`,
    userName: `Person ${id}`,
    typeCode: 'CASUAL',
    typeLabels: { en: 'Casual' },
    fromDate: '2026-12-28',
    toDate: '2026-12-28',
    fromHalf: null,
    toHalf: null,
    days: 1,
    status: 'PENDING',
    statusLabels: { en: 'Pending' },
    reason: 'x',
    documentFileId: null,
    approvalRequestId: null,
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    decisionComment: null,
    balance: null,
    impact: { plannedVisits: 0, replanningEventId: null },
    version: 1,
    createdAt: '2026-12-22T00:00:00Z',
    actions,
  });
  it('DIRECT → buttons (reasonRequired drives the comment), INBOX → approvals link, none → nothing', async () => {
    grant('leave.request.approve');
    fw['leaveApi.requests'] = vi.fn(() =>
      Promise.resolve(
        pageOf([
          leave('a', [
            { action: 'APPROVE', via: 'DIRECT', reasonRequired: true },
            { action: 'REJECT', via: 'DIRECT', reasonRequired: true },
          ]),
          leave('b', [{ action: 'APPROVE', via: 'INBOX', reasonRequired: false }]),
          leave('c', []),
        ]),
      ),
    ) as unknown as Fn;
    renderScreen(<RequestsPanel canDecide />, { path: '/org/leave' });
    expect(await screen.findAllByTestId('p9-leave-approve')).toHaveLength(1);
    expect(screen.getAllByTestId('p9-leave-reject')).toHaveLength(1);
    expect(screen.getByTestId('p9-leave-inbox')).toHaveAttribute('href', '/org/approvals');
    fireEvent.click(screen.getByTestId('p9-leave-approve'));
    expect(await screen.findByTestId('p9-decide-confirm')).toBeDisabled();
  });
});

describe('§13.L1 leave in the next leave year', () => {
  const part = { year: 2027, requested: 2, posted: -1, accrual: 1, carryForward: 4, available: 4 };
  it('the preview says which days are not on the balance yet', async () => {
    grant('leave.request.create');
    fw['leaveApi.preview'] = vi.fn(() =>
      Promise.resolve({ days: 2, dayList: [], available: 4, afterApproval: 2, plannedVisits: 0, documentRequired: false, overlapping: null, expected: true, parts: [part] }),
    ) as unknown as Fn;
    renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(await screen.findByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
    expect(await screen.findByTestId('leave-expected')).toHaveTextContent(
      'This counts days that are not on the balance yet:Leave year 2027: 2 days of this request, -1 day on the balance, 1 day still to be added monthly, 4 days carried over from the year before.',
    );
  });
  it('the approver sees the same parts, not a minus', async () => {
    grant('leave.request.approve');
    const row: LeaveRequest = {
      id: 'x',
      userId: 'u-x',
      userName: 'Asha',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      fromDate: '2027-01-04',
      toDate: '2027-01-05',
      fromHalf: null,
      toHalf: null,
      days: 2,
      status: 'PENDING',
      statusLabels: { en: 'Pending' },
      reason: 'x',
      documentFileId: null,
      approvalRequestId: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      balance: { available: 4, afterApproval: 2, expected: true, parts: [{ ...part, accrual: 0 }] },
      impact: { plannedVisits: 0, replanningEventId: null },
      version: 1,
      createdAt: '2026-12-22T00:00:00Z',
      actions: [{ action: 'APPROVE', via: 'DIRECT', reasonRequired: false }],
    };
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([row]))) as unknown as Fn;
    renderScreen(<RequestsPanel canDecide />, { path: '/org/leave' });
    fireEvent.click(await screen.findByTestId('p9-leave-approve'));
    const parts = await screen.findByTestId('leave-decide-expected');
    expect(parts).toHaveTextContent('Leave year 2027: 2 days of this request, -1 day on the balance, 4 days carried over from the year before, 4 days left after this request.');
    expect(parts).not.toHaveTextContent('added monthly');
  });
  it("the admin's balances of the coming year: when the monthly days come, only for types that accrue", async () => {
    grant('leave.balance.manage');
    invalidateStudio(); // the leave types of earlier tests are cached
    api.masterValues.mockImplementation(((key: string) =>
      Promise.resolve({ values: key === 'leave_type' ? [mv('CASUAL', 'Casual', { accrualPerMonth: 1 }), mv('UNPAID', 'Unpaid', { accrualPerMonth: 0 })] : (MASTERS[key] ?? []) })) as never);
    fw['leaveApi.balances'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    renderScreen(<BalancesPanel canAdjust />, { path: '/org/leave' });
    const next = String(Number(orgDayOf().slice(0, 4)) + 1);
    fireEvent.change(await screen.findByRole('combobox', { name: t('p9.year') }), { target: { value: next } });
    // the start month is not readable for this person: no date rather than a guessed one (review of 83b947a S5)
    const hint = await screen.findByTestId('leave-year-ahead');
    expect(hint).toHaveTextContent(`Days for ${next} are added monthly once that leave year begins (Casual); days carried over come when the year before ends.`);
    fireEvent.change(screen.getByRole('combobox', { name: t('p9.year') }), { target: { value: next.replace(/\d$/, (d) => String(Number(d) - 1)) } });
    await waitFor(() => expect(screen.queryByTestId('leave-year-ahead')).toBeNull());
  });
  it('a leave year from April: the admin opens on the running leave year, says it as "2026–2027" and dates the coming one', async () => {
    grant('leave.balance.manage', 'org.profile.view');
    invalidateStudio();
    api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: key === 'leave_type' ? [mv('CASUAL', 'Casual', { accrualPerMonth: 1 })] : (MASTERS[key] ?? []) })) as never);
    const policy = vi.spyOn(rbacApi, 'orgPolicy').mockResolvedValue({ effective: { leave: { yearStartMonth: 4 } } } as never);
    fw['leaveApi.balances'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    renderScreen(<BalancesPanel canAdjust />, { path: '/org/leave' });
    const today = orgDayOf();
    const running = Number(today.slice(5, 7)) < 4 ? Number(today.slice(0, 4)) - 1 : Number(today.slice(0, 4));
    const year = await screen.findByRole('combobox', { name: t('p9.year') });
    await waitFor(() => expect(year).toHaveDisplayValue(`${running}–${running + 1}`));
    await waitFor(() => expect(fw['leaveApi.balances']).toHaveBeenLastCalledWith(expect.objectContaining({ year: running })));
    fireEvent.change(year, { target: { value: String(running + 1) } });
    const hint = await screen.findByTestId('leave-year-ahead');
    expect(hint).toHaveTextContent(`Days for ${running + 1}–${running + 2} are added monthly from`);
    expect(hint).toHaveTextContent(String(running + 1));
    policy.mockRestore();
  });
  it('the parts say the leave year as "2026–2027" once the start month is known', async () => {
    grant('leave.request.create');
    fw['leaveApi.mine'] = vi.fn(() => Promise.resolve({ year: 2026, balances: [], requests: [], types: [], policy: { allowNegative: false, backdateDays: 7, yearStartMonth: 4 } })) as unknown as Fn;
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    fw['leaveApi.preview'] = vi.fn(() =>
      Promise.resolve({ days: 2, dayList: [], available: 4, afterApproval: 2, plannedVisits: 0, documentRequired: false, overlapping: null, expected: true, parts: [part] }),
    ) as unknown as Fn;
    renderScreen(<MyLeavePage />, { path: '/me/leave' });
    expect(await screen.findByTestId('my-leave-year')).toHaveTextContent('Leave year 2026–2027');
    fireEvent.click(screen.getByTestId('p9-leave-apply'));
    fireEvent.change(await screen.findByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
    expect(await screen.findByTestId('leave-expected')).toHaveTextContent('Leave year 2027–2028: 2 days of this request, -1 day on the balance');
  });
  it('a year that gets no days by itself: ask the admin; a short balance with expected days says so', () => {
    resetLeaveYearMemory(); // start month unknown: the bare year
    const v = platformErrorView(
      new ApiError({ code: 'INSUFFICIENT_BALANCE', message: 'x', status: 409, details: { available: 0, requested: 1, year: 2028, typeCode: 'CASUAL', reason: 'YEAR_NOT_OPENED' } }),
    );
    expect(v.message).toBe('The leave year 2028 has no days yet, and none are added by themselves. Ask your admin to add the days for 2028.');
    const w = platformErrorView(new ApiError({ code: 'INSUFFICIENT_BALANCE', message: 'x', status: 409, details: { available: 1, requested: 2, year: 2027, expected: true, parts: [part] } }));
    expect(w.message).toBe('Not enough days, even counting the days still to be added: available 1, needed 2.');
  });
});

describe('M3 / M5: server refusals in words', () => {
  it('leave adjust: INSUFFICIENT_BALANCE shows the available figure', async () => {
    grant('leave.balance.manage');
    fw['leaveApi.adjust'] = vi.fn(() => Promise.reject(new ApiError({ code: 'INSUFFICIENT_BALANCE', message: 'x', status: 400, details: { available: 2, requested: 5 } }))) as unknown as Fn;
    const bal = { userId: 'u2', userName: 'Asha', typeCode: 'CASUAL', typeLabels: { en: 'Casual' }, year: 2026, opening: 0, accrued: 0, used: 0, pending: 0, adjusted: 0, available: 2 };
    renderScreen(<AdjustDialog balance={bal as never} year={2026} onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.leave.delta')}`)), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.reason')}`)), { target: { value: 'fix' } });
    fireEvent.click(screen.getByTestId('p9-leave-adjust-save'));
    expect(await screen.findByTestId('p9-leave-insufficient')).toHaveTextContent('2');
  });
  it('claim approve: MAX on itemAdjustments is explained', async () => {
    fw['expensesApi.transition'] = vi.fn(() =>
      Promise.reject(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'itemAdjustments.approvedAmount', code: 'MAX', params: { max: 100 } }] })),
    ) as unknown as Fn;
    const claim = { id: 'cl1', number: 'EXP-1', version: 1, currency: 'INR', items: [{ id: 'i1', amount: 100 }] } as unknown as ClaimDetail;
    const action = { action: 'approve', to: 'APPROVED', labels: { en: 'Approve' }, reasonRequired: false, allowsItemAdjustments: true };
    renderScreen(<ClaimActionDialog claim={claim} action={action} adjustments={[{ itemId: 'i1', approvedAmount: 150 }]} onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ok' } });
    fireEvent.click(screen.getByTestId('p9-claim-act-confirm'));
    expect(await screen.findByTestId('p9-claim-over-max')).toBeInTheDocument();
  });
});

describe('policy activate replaces "Use again"', () => {
  it('asks first, then switches the policy back on with its version', async () => {
    grant('exp.policy.manage');
    const pol = {
      id: 'p1',
      code: 'FOOD_CAP',
      name: 'Food cap',
      typeCode: 'FOOD',
      appliesTo: { roleIds: [], gradeCodes: [] },
      period: 'PER_DAY',
      capAmount: 500,
      ratePerKm: null,
      receiptRequiredAbove: null,
      distanceTolerancePct: 0,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      active: false,
      version: 4,
      updatedAt: '2026-01-01T00:00:00Z',
    };
    fw['expensesApi.policies'] = vi.fn(() => Promise.resolve([pol])) as unknown as Fn;
    fw['expensesApi.activatePolicy'] = vi.fn(() => Promise.resolve({ ...pol, active: true, version: 5 })) as unknown as Fn;
    renderScreen(<ExpensesPage policies />, { path: '/org/expenses/policies' });
    fireEvent.click(await screen.findByTestId('p9-policy-activate'));
    await waitFor(() => expect(useConfirmStore.getState().open?.title).toContain('Food cap'));
    answer(true);
    await waitFor(() => expect(fw['expensesApi.activatePolicy']).toHaveBeenCalledWith('p1', { version: 4 }));
    expect(screen.queryByTestId('p9-policy-reuse')).toBeNull();
  });
});

describe('apply leave: the server preview', () => {
  it('shows working days, balance after and blocks an overlapping request', async () => {
    grant('leave.request.create');
    fw['leaveApi.preview'] = vi.fn(() => Promise.resolve({ days: 2, dayList: [], available: 5, afterApproval: 3, plannedVisits: 1, documentRequired: false, overlapping: 'l-9' })) as unknown as Fn;
    renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(await screen.findByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
    expect(await screen.findByTestId('p9-leave-overlap')).toBeInTheDocument();
    expect(screen.getByTestId('p9-leave-span')).toHaveTextContent('2');
    expect(screen.getByTestId('p9-leave-available')).toHaveTextContent('5');
    fireEvent.change(screen.getByTestId('p9-leave-reason'), { target: { value: 'family' } });
    expect(screen.getByTestId('p9-leave-send')).toBeDisabled();
  });
});

describe('notTrackingReason and My leave', () => {
  it('every server reason has words', () => {
    for (const r of NOT_TRACKING_REASONS) expect(hasMessage(`p9.trk.why.${r}`)).toBe(true);
  });
  it("My leave shows my balances from /me/leave, never the managers' balance route (§13.B7a-3)", async () => {
    grant('leave.request.create');
    const bal = { userId: ME, userName: 'Me', typeCode: 'CASUAL', typeLabels: { en: 'Casual' }, year: 2026, opening: 2, accrued: 6, used: 1, pending: 1, adjusted: 0, available: 6, version: 3 };
    fw['leaveApi.mine'] = vi.fn(() => Promise.resolve({ year: 2026, balances: [bal], requests: [], types: [], policy: { allowNegative: false, backdateDays: 7, yearStartMonth: 4 } })) as unknown as Fn;
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    fw['leaveApi.balances'] = vi.fn(() => Promise.reject(new Error('not for me'))) as unknown as Fn;
    renderScreen(<MyLeavePage />, { path: '/me/leave' });
    const panel = await screen.findByTestId('p9-my-leave-balances');
    expect(await within(panel).findByText('Casual')).toBeInTheDocument();
    expect(screen.getByTestId('my-leave-year')).toHaveTextContent('Leave year 2026–2027');
    expect(fw['leaveApi.balances']).not.toHaveBeenCalled();
  });
  it('My leave: after cancelling a request the balances are read again (review of 83b947a M1)', async () => {
    grant('leave.request.create');
    let pending = 2;
    const bal = () => ({
      userId: ME,
      userName: 'Me',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      year: 2026,
      opening: 0,
      accrued: 12,
      used: 0,
      pending,
      adjusted: 0,
      available: 12 - pending,
      version: 1,
    });
    const row = {
      id: 'r1',
      userId: ME,
      userName: 'Me',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      fromDate: '2027-05-04',
      toDate: '2027-05-05',
      fromHalf: null,
      toHalf: null,
      days: 2,
      statusLabels: { en: 'Pending' },
      reason: 'x',
      documentFileId: null,
      approvalRequestId: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      balance: null,
      impact: { plannedVisits: 0, replanningEventId: null },
      version: 1,
      createdAt: '2026-12-22T00:00:00Z',
      actions: [],
    };
    fw['leaveApi.mine'] = vi.fn(() =>
      Promise.resolve({ year: 2026, balances: [bal()], requests: [], types: [], policy: { allowNegative: false, backdateDays: 0, yearStartMonth: 1 } }),
    ) as unknown as Fn;
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([{ ...row, status: pending ? 'PENDING' : 'CANCELLED' }]))) as unknown as Fn;
    fw['leaveApi.cancel'] = vi.fn(() => {
      pending = 0;
      return Promise.resolve(row);
    }) as unknown as Fn;
    renderScreen(<MyLeavePage />, { path: '/me/leave' });
    const box = await screen.findByTestId('p9-my-leave-balances');
    expect(await within(box).findByText('10')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('p9-leave-cancel'));
    fireEvent.click(await screen.findByTestId('p9-leave-cancel-confirm'));
    await waitFor(() => expect(fw['leaveApi.mine']).toHaveBeenCalledTimes(2));
    // accrued 12 and now available 12 (was 10)
    await waitFor(() => expect(within(box).getAllByText('12')).toHaveLength(2));
    expect(within(box).queryByText('10')).toBeNull();
  });
  it('My leave: an error of /me/leave can be retried', async () => {
    grant('leave.request.create');
    fw['leaveApi.mine'] = vi.fn(() => Promise.reject(new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 }))) as unknown as Fn;
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([]))) as unknown as Fn;
    renderScreen(<MyLeavePage />, { path: '/me/leave' });
    const panel = await screen.findByTestId('p9-my-leave-balances');
    fireEvent.click(await within(panel).findByRole('button', { name: /retry|try again/i }));
    await waitFor(() => expect(fw['leaveApi.mine']).toHaveBeenCalledTimes(2));
  });
  it('an admin without leave.request.create gets the denied state on My leave', async () => {
    grant('att.record.view', 'leave.request.approve');
    renderScreen(<MyLeavePage />, { path: '/me/leave' });
    expect(await screen.findByTestId('denied-state')).toBeInTheDocument();
    expect(screen.queryByTestId('p9-leave-apply')).toBeNull();
  });
});

describe('§13.L1 a request over two leave years (server 29dd712, 82ebd02)', () => {
  // Every day posted (no `expected`), but the second year alone is short.
  const parts = [
    { year: 2026, requested: 2, posted: 5, accrual: 0, carryForward: 0, available: 5 },
    { year: 2027, requested: 3, posted: 1, accrual: 0, carryForward: 0, available: 1 },
  ];
  const preview = (over: Record<string, unknown> = {}) =>
    (fw['leaveApi.preview'] = vi.fn(() =>
      Promise.resolve({ days: 5, dayList: [], available: 5, afterApproval: 3, plannedVisits: 0, documentRequired: false, overlapping: null, parts, ...over }),
    ) as unknown as Fn);
  /** GET /me/leave: whether the type may go below zero, as the person's own answer says it (review of e989cd4 S3). */
  const mine = (allowNegative: boolean) =>
    (fw['leaveApi.mine'] = vi.fn(() =>
      Promise.resolve({
        year: 2026,
        balances: [],
        requests: [],
        types: [{ code: 'CASUAL', labels: { en: 'Casual' }, halfDayAllowed: true, documentAfterDays: null, allowNegative, paid: true }],
        policy: { allowNegative: false, backdateDays: 7, yearStartMonth: 1 },
      }),
    ) as unknown as Fn);
  const apply = async () => {
    renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(await screen.findByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
    return screen.findByTestId('leave-expected');
  };
  it('parts without `expected` are shown as the years of the request, and the short year is marked', async () => {
    grant('leave.request.create');
    mine(false);
    preview();
    const box = await apply();
    expect(box).toHaveTextContent('This request has days in more than one leave year:');
    expect(box).not.toHaveTextContent('not on the balance yet');
    expect(box).toHaveTextContent('Leave year 2027: 3 days of this request, 1 day on the balance.');
    expect(await within(box).findAllByTestId('leave-expected-short')).toHaveLength(1);
    expect(within(box).getByTestId('leave-expected-short')).toHaveTextContent('2 days short in this year.');
  });
  it('a type that may go below zero (GET /me/leave) is never called short, also when the organization data says no', async () => {
    grant('leave.request.create');
    mine(true);
    preview();
    const box = await apply();
    expect(box).toHaveTextContent('Leave year 2027: 3 days of this request');
    await waitFor(() => expect(screen.getByTestId('leave-expected')).toHaveAttribute('data-negative', 'true'));
    expect(within(screen.getByTestId('leave-expected')).queryByTestId('leave-expected-short')).toBeNull();
  });
  it('without its own answer (GET /me/leave failed) no year is called short', async () => {
    grant('leave.request.create');
    fw['leaveApi.mine'] = vi.fn(() => Promise.reject(new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'x' }))) as unknown as Fn;
    preview();
    const box = await apply();
    await waitFor(() => expect(fw['leaveApi.mine']).toHaveBeenCalled());
    expect(box).toHaveAttribute('data-negative', 'unknown');
    expect(within(box).queryByTestId('leave-expected-short')).toBeNull();
  });
  it('one leave year and nothing expected: no parts', async () => {
    grant('leave.request.create');
    preview({ parts: [parts[0]] });
    renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.change(await screen.findByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
    await screen.findByTestId('p9-leave-span');
    expect(screen.queryByTestId('leave-expected')).toBeNull();
  });
  it("the refusal names the short year with the answer's own start month", () => {
    const v = platformErrorView(new ApiError({ status: 409, code: 'INSUFFICIENT_BALANCE', message: 'x', details: { available: 5, requested: 5, year: 2026, yearStartMonth: 4, parts } }));
    expect(v.message).toBe('Not enough days in the leave year 2027–2028: available 1, needed 3 in that year.');
    const opened = platformErrorView(new ApiError({ status: 409, code: 'INSUFFICIENT_BALANCE', message: 'x', details: { reason: 'YEAR_NOT_OPENED', year: 2027, yearStartMonth: 4 } }));
    expect(opened.message).toContain('2027–2028');
  });
  // review of e989cd4 (M1): a waiting request's own days are already held in `available` (server views())
  const waiting = (parts: unknown[], balance: object = {}): LeaveRequest =>
    ({
      id: 'x',
      userId: 'u-x',
      userName: 'Asha',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      fromDate: '2026-12-30',
      toDate: '2027-01-05',
      fromHalf: null,
      toHalf: null,
      days: 5,
      status: 'PENDING',
      statusLabels: { en: 'Pending' },
      reason: 'x',
      documentFileId: null,
      approvalRequestId: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      balance: { available: 3, afterApproval: 3, parts, ...balance },
      impact: { plannedVisits: 0, replanningEventId: null },
      version: 1,
      createdAt: '2026-12-22T00:00:00Z',
      actions: [{ action: 'APPROVE', via: 'DIRECT', reasonRequired: false }],
    }) as LeaveRequest;
  const decide = async (row: LeaveRequest) => {
    grant('leave.request.approve');
    fw['leaveApi.requests'] = vi.fn(() => Promise.resolve(pageOf([row]))) as unknown as Fn;
    renderScreen(<RequestsPanel canDecide />, { path: '/org/leave' });
    fireEvent.click(await screen.findByTestId('p9-leave-approve'));
    return screen.findByTestId('leave-decide-expected');
  };
  it('ZW1 a waiting request over two years with days left in each: not short, and what is left is said', async () => {
    const box = await decide(
      waiting([
        { year: 2026, requested: 2, posted: 3, accrual: 0, carryForward: 0, available: 3 },
        { year: 2027, requested: 3, posted: 1, accrual: 0, carryForward: 0, available: 1 },
      ]),
    );
    await waitFor(() => expect(box).toHaveAttribute('data-negative', 'false'));
    expect(within(box).queryAllByTestId('leave-decide-expected-short')).toHaveLength(0);
    expect(box).toHaveTextContent('Leave year 2027: 3 days of this request, 1 day on the balance, 1 day left after this request.');
  });
  it('ZW1b one waiting year with days still to come: not short', async () => {
    const box = await decide(waiting([{ year: 2027, requested: 4, posted: -4, accrual: 1, carryForward: 5, available: 2 }], { available: 2, afterApproval: 2, expected: true }));
    await waitFor(() => expect(box).toHaveAttribute('data-negative', 'false'));
    expect(within(box).queryAllByTestId('leave-decide-expected-short')).toHaveLength(0);
    expect(box).toHaveTextContent('2 days left after this request');
  });
  it('ZW1c a waiting year really below zero: short by what is missing', async () => {
    const box = await decide(
      waiting([
        { year: 2026, requested: 2, posted: 3, accrual: 0, carryForward: 0, available: 3 },
        { year: 2027, requested: 3, posted: -2, accrual: 0, carryForward: 0, available: -2 },
      ]),
    );
    expect(await within(box).findByTestId('leave-decide-expected-short')).toHaveTextContent('2 days short in this year.');
  });
  it('a type without its own setting and a policy this person may not read: no year is called short', async () => {
    invalidateStudio();
    api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: key === 'leave_type' ? [mv('CASUAL', 'Casual')] : (MASTERS[key] ?? []) })) as never);
    const box = await decide(
      waiting([
        { year: 2026, requested: 2, posted: 3, accrual: 0, carryForward: 0, available: 3 },
        { year: 2027, requested: 3, posted: -2, accrual: 0, carryForward: 0, available: -2 },
      ]),
    );
    await waitFor(() => expect(api.masterValues).toHaveBeenCalledWith('leave_type'));
    await waitFor(() => expect(box).toHaveAttribute('data-negative', 'unknown'));
    expect(within(box).queryAllByTestId('leave-decide-expected-short')).toHaveLength(0);
  });
  it('ZW3 a refusal with days still to come over two years names the short year', () => {
    const v = platformErrorView(
      new ApiError({
        status: 409,
        code: 'INSUFFICIENT_BALANCE',
        message: 'x',
        details: {
          available: 1,
          requested: 3,
          year: 2027,
          yearStartMonth: 1,
          expected: true,
          parts: [
            { year: 2026, requested: 2, posted: 9, accrual: 0, carryForward: 0, available: 9 },
            { year: 2027, requested: 3, posted: 0, accrual: 1, carryForward: 0, available: 1 },
          ],
        },
      }),
    );
    expect(v.message).toBe('Not enough days in the leave year 2027, even counting the days still to be added: available 1, needed 3 in that year.');
  });
  it('balance rows name the start month for someone who may not read the organization policy', async () => {
    grant('leave.balance.manage');
    const row = {
      userId: 'u1',
      userName: 'Asha',
      typeCode: 'CASUAL',
      typeLabels: { en: 'Casual' },
      year: 2026,
      yearStartMonth: 4,
      opening: 0,
      accrued: 6,
      used: 0,
      pending: 0,
      adjusted: 0,
      available: 6,
      version: 1,
    };
    fw['leaveApi.balances'] = vi.fn(() => Promise.resolve(pageOf([row]))) as unknown as Fn;
    renderScreen(<BalancesPanel canAdjust />, { path: '/org/leave' });
    const year = await screen.findByRole('combobox', { name: t('p9.year') });
    const today = orgDayOf();
    const running = Number(today.slice(5, 7)) < 4 ? Number(today.slice(0, 4)) - 1 : Number(today.slice(0, 4));
    await waitFor(() => expect(year).toHaveDisplayValue(`${running}–${running + 1}`));
  });
});
