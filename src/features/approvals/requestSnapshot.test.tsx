/**
 * Review of 83b947a M3 and P11-C50: what the approver sees in the request drawer — a leave request's snapshot (no form)
 * with the balance at the time of the request, and a plan's load warnings above the decision buttons.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/api/errors';
import { MemoryRouter } from 'react-router';
import { approvalsApi } from '@/features/studio/api';
import { approvalRequestDetailSchema } from '@/features/studio/schemas';
import { RequestDrawer } from './Inbox';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const detail = (entityKey: string, data: Record<string, unknown>, dataSource = 'SNAPSHOT') =>
  approvalRequestDetailSchema.parse({
    id: 'req-1',
    title: 'Asha',
    entityKey,
    recordId: 'rec-1',
    action: entityKey === 'plan' ? 'submit' : 'request',
    fromState: 'PENDING',
    toState: 'APPROVED',
    status: 'PENDING',
    requester: { id: 'u-asha', name: 'Asha' },
    ruleKey: entityKey === 'plan' ? 'plan_weekly_manager' : 'leave_manager',
    step: { index: 0, count: 1, mode: 'ANY', dueAt: null, overdue: false },
    mine: { via: 'REPORTING_LINE', delegatedFrom: null },
    version: 1,
    createdAt: '2026-12-28T06:00:00Z',
    updatedAt: '2026-12-28T06:00:00Z',
    ruleVersion: 1,
    comment: null,
    decidedAt: null,
    record: { id: 'rec-1', entityKey, title: 'Asha', dataSource, data, stateKey: 'PENDING', version: 1, formKey: entityKey, formVersion: 1 },
    form: { key: entityKey, version: 1, schema: null },
    workflow: { key: entityKey, version: 1 },
    steps: [],
    history: [],
    can: { approve: true, reject: true, return: false, delegate: false, comment: false, cancel: false },
  });
const open = (d: ReturnType<typeof detail>) => {
  vi.spyOn(approvalsApi, 'request').mockResolvedValue(d);
  render(
    <MemoryRouter>
      <RequestDrawer id="req-1" onClose={() => undefined} onChanged={() => undefined} />
    </MemoryRouter>,
  );
};

describe('request drawer', () => {
  const leave = {
    userId: 'u-asha',
    typeCode: 'CASUAL',
    fromDate: '2027-01-04',
    toDate: '2027-01-05',
    periodStart: '2027-01-04',
    periodEnd: '2027-01-05',
    days: 2,
    reason: 'family',
    plannedVisits: 3,
    balanceAfter: 2,
    balanceAvailable: 4,
  };
  it('a leave request without a form: the balance at the time of the request, and the visits on those days', async () => {
    open(detail('leave_request', { ...leave, balanceExpected: true, balanceParts: [{ year: 2027, requested: 2, posted: -1, accrual: 1, carryForward: 4, available: 4 }] }));
    const snap = await screen.findByTestId('ai-leave-snapshot');
    expect(snap).toHaveTextContent('At the time of the request:');
    expect(within(snap).getByTestId('ai-leave-available')).toHaveTextContent('4');
    expect(within(snap).getByTestId('ai-leave-after')).toHaveTextContent('2');
    expect(within(snap).getByTestId('ai-leave-expected')).toHaveTextContent(
      'The balance after this request counts days that are not on the balance yet:Leave year 2027: 2 days of this request, -1 day on the balance',
    );
    expect(snap).toHaveTextContent('3 planned');
    expect(screen.queryByText(/form is not available/i)).toBeNull();
  });
  it("a request over two leave years, all posted: the years with the snapshot's own start month (§13.L1)", async () => {
    const parts = [
      { year: 2026, requested: 1, posted: 4, accrual: 0, carryForward: 0, available: 4 },
      { year: 2027, requested: 1, posted: 0, accrual: 0, carryForward: 0, available: 0 },
    ];
    open(detail('leave_request', { ...leave, fromDate: '2027-03-31', toDate: '2027-04-01', balanceExpected: false, balanceParts: parts, yearStartMonth: 4 }));
    const box = await screen.findByTestId('ai-leave-expected');
    expect(box).toHaveTextContent('This request has days in more than one leave year:');
    expect(box).toHaveTextContent('Leave year 2026–2027: 1 day of this request, 4 days on the balance.');
    expect(box).toHaveTextContent('Leave year 2027–2028: 1 day of this request, 0 days on the balance.');
  });
  it('an older snapshot without parts or start month: no parts', async () => {
    open(detail('leave_request', { ...leave, balanceExpected: false }));
    await screen.findByTestId('ai-leave-snapshot');
    expect(screen.queryByTestId('ai-leave-expected')).toBeNull();
  });
  it('an attendance correction: the times before and after, the reason; a time after midnight has its date', async () => {
    open(
      detail('attendance_correction', {
        userId: 'u-asha',
        date: '2026-12-28',
        kind: 'WRONG_TIME',
        reasonCode: 'WRONG_TIME',
        remark: 'Phone was off',
        original: { checkInAt: '2026-12-28T16:30:00.000Z', checkOutAt: '2026-12-28T21:30:00.000Z', statusCode: 'PRESENT', workTypeCode: null },
        requested: { checkInAt: null, checkOutAt: '2026-12-29T00:35:00.000Z', workTypeCode: null },
      }),
    );
    const snap = await screen.findByTestId('ai-correction-snapshot');
    expect(snap).toHaveTextContent('Wrong time');
    expect(snap).toHaveTextContent(/Check-in\s*10:00 PM\s*Check-out/);
    expect(snap.textContent).toMatch(/29.*2026.*03:00 AM → .*29.*2026.*06:05 AM/);
    expect(snap).toHaveTextContent('Phone was off');
    expect(screen.queryByText(/form is not available/i)).toBeNull();
  });
  it('a leave request the approver may not read: no figures', async () => {
    open(detail('leave_request', {}, 'HIDDEN'));
    expect(await screen.findByTestId('ai-record-hidden')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-leave-snapshot')).toBeNull();
  });
  it('a plan with work others gave: the warnings stand above the decision buttons', async () => {
    open(
      detail('plan', {
        kind: 'WEEK',
        periodStart: '2027-01-04',
        periodEnd: '2027-01-10',
        warnings: [
          {
            code: 'CAPACITY_EXCEEDED',
            date: '2027-01-05',
            planned: 10,
            max: 8,
            customers: [
              { id: 'c1', name: 'Om Traders' },
              { id: 'c2', name: 'Sai Agencies' },
            ],
          },
          { code: 'SOMETHING_NEW', date: '2027-01-06', planned: null, max: null, customers: [] },
        ],
      }),
    );
    const list = await screen.findByTestId('ai-plan-warnings');
    const lines = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(lines[0]).toMatch(/^On .+: 10 \S+, limit 8\. 2 of them were given by others: Om Traders, Sai Agencies\.$/);
    expect(lines[1]).toMatch(/one more point needs checking \(code SOMETHING_NEW\)/);
    const buttons = screen.getByTestId('ai-actions');
    expect(list.compareDocumentPosition(buttons) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('a plan without warnings: no callout', async () => {
    open(detail('plan', { kind: 'WEEK', periodStart: '2027-01-04', periodEnd: '2027-01-10' }));
    await screen.findByTestId('ai-actions');
    expect(screen.queryByTestId('ai-plan-warnings')).toBeNull();
  });
  it('P11-C65: approving a move whose receiver left says so, keeps the request open and offers to reject it', async () => {
    const act = vi.spyOn(approvalsApi, 'act').mockRejectedValue(
      new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'RECEIVER_NOT_AVAILABLE', userId: 'u-ravi', why: 'INACTIVE' } }),
    );
    open(detail('plan', { kind: 'WEEK', periodStart: '2027-01-04', periodEnd: '2027-01-10' }));
    fireEvent.click(await screen.findByTestId('ai-approve'));
    fireEvent.click(await screen.findByTestId('ai-confirm'));
    const dialog = await screen.findByTestId('ai-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent(/no longer active.*stays open and nothing was moved/));
    expect(act).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('ai-reject-instead'));
    // the reject dialog: a reason is required before it can be sent
    expect(await screen.findByRole('dialog', { name: /^Reject / })).toBeInTheDocument();
    expect(screen.getByTestId('ai-confirm')).toBeDisabled();
  });
});
