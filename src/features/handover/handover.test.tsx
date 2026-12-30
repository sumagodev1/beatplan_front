/**
 * PHASE11 §2.4 (P11-C49, P11-C51, P11-C65) on the web: HANDED_OVER in words wherever a reason is shown, the 409
 * RECEIVER_NOT_AVAILABLE, the exit warnings (waiting moves, unsent work, no contact), the phones of the move summary
 * ("not known" is never 0, and 0 never means that nothing is left on the phone) and `notStored`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { errorMessage } from '@/features/platform/errors';
import { beatHistoryEntrySchema, customerAssignmentEntrySchema, employeeMoveResultSchema, type EmployeeMoveResult } from '@/features/orgcore/schemas';
import { originMoveSchema } from '@/features/planning/schemas';
import { reasonOf, reasonText, systemReasonText } from './systemReason';
import { notStoredText } from './moveTexts';

const names = vi.fn(async (ids: string[]) => ids.filter((id) => id === 'u7').map((id) => ({ id, name: 'Asha', employeeCode: null })));
vi.mock('@/features/studio/api', async (orig) => ({ ...(await orig<object>()), userNamesApi: { names: (ids: string[]) => names(ids) } }));
const { MoveSummary, moveWarningLines } = await import('@/features/orgcore/LifecycleWizards');

afterEach(cleanup);

describe('HANDED_OVER (P11-C65)', () => {
  it('the code has its own words; the typed text wins; an unknown code shows nothing', () => {
    expect(systemReasonText('HANDED_OVER')).toBe('Handed over (exit or transfer)');
    expect(reasonText(null, 'HANDED_OVER')).toBe('Handed over (exit or transfer)');
    expect(reasonText('Moved by hand', undefined)).toBe('Moved by hand');
    expect(reasonText(null, 'SOMETHING_NEW')).toBeNull();
    expect(reasonOf('HANDED_OVER')).toEqual({ reason: null, systemReason: 'HANDED_OVER' });
    expect(reasonOf('typed')).toEqual({ reason: 'typed' });
  });
  it('the schemas keep the field and never fail on it', () => {
    const a = customerAssignmentEntrySchema.parse({
      id: 'a1',
      userId: null,
      userName: null,
      territoryNodeId: null,
      territoryName: null,
      validFrom: '2027-01-04',
      validTo: null,
      reason: null,
      systemReason: 'HANDED_OVER',
    });
    expect(reasonText(a.reason, a.systemReason)).toBe('Handed over (exit or transfer)');
    const h = beatHistoryEntrySchema.parse({ id: 'h1', at: '2027-01-04T10:00:00Z', version: 2, action: 'REASSIGNED', changes: {}, reason: null, systemReason: 42, actorUserId: null, actorName: null });
    expect(h.systemReason).toBeUndefined();
    const m = originMoveSchema.parse({ action: 'REASSIGN', remark: null, systemReason: 'HANDED_OVER', at: '2027-01-04T10:00:00Z' });
    expect(reasonText(m.remark, m.systemReason)).toBe('Handed over (exit or transfer)');
  });
});

describe('RECEIVER_NOT_AVAILABLE (409)', () => {
  const conflict = (details: Record<string, unknown>) => new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details });
  it('says why, that the request stays open and what to do', () => {
    expect(errorMessage(conflict({ reason: 'RECEIVER_NOT_AVAILABLE', userId: 'u7', why: 'INACTIVE' }))).toMatch(/no longer active.*stays open.*reject it/);
    expect(errorMessage(conflict({ reason: 'RECEIVER_NOT_AVAILABLE', userId: 'u7', why: 'OUT_OF_SCOPE' }))).toMatch(/no longer in the range.*stays open/);
    // a bulk result has only the reason
    expect(errorMessage(conflict({ reason: 'RECEIVER_NOT_AVAILABLE' }))).toMatch(/can no longer take it.*stays open/);
  });
});

const snap = { status: 'ACTIVE', reporting: null, territories: [], team: null, calendarId: null };
const result = (more: Partial<EmployeeMoveResult>): EmployeeMoveResult =>
  employeeMoveResultSchema.parse({
    userId: 'u1',
    kind: 'EXIT',
    preview: true,
    effectiveFrom: '2027-01-04',
    before: snap,
    after: { ...snap, status: 'EXITED' },
    reassignments: [],
    approvalsRerouted: 0,
    revokedSessions: 0,
    revokedDevices: 0,
    warnings: [],
    historyId: null,
    ...more,
  });

describe('exit warnings (P11-C51, P11-C65)', () => {
  const nameOf = (id: string) => (id === 'u7' ? 'Asha' : undefined);
  it('MOVES_WAITING_FOR_PERSON lists the moves with day and person, and the ones not listed', () => {
    const w = {
      code: 'MOVES_WAITING_FOR_PERSON',
      params: {
        count: 3,
        moves: [
          { requestId: 'r1', date: '2027-01-06', fromUserId: 'u7' },
          { requestId: 'r2', date: null, fromUserId: 'u9' },
        ],
      },
    };
    const [line] = moveWarningLines([w], nameOf);
    expect(line).toMatch(/^3 moves of work to this person wait for approval\. .*refused.*Waiting: .*Asha, from someone,? and 1 more\.$/);
    expect(moveWarningLines([{ ...w, params: { count: 1, moves: [] } }], nameOf, true)[0]).toMatch(/^1 move of work to this person still waits for approval\. Approving it is now refused/);
    // one listed move reads as well as many (no "They are")
    expect(moveWarningLines([{ ...w, params: { count: 1, moves: [w.params.moves[0]] } }], nameOf)[0]).toMatch(/approving it is refused: reject it and choose somebody else\. Waiting: .+ from Asha\.$/);
  });
  it('UNSENT_WORK names only what is waiting and what happens to it', () => {
    const w = { code: 'UNSENT_WORK', params: { operations: 3, files: 0, oldestAt: '2027-01-03T08:00:00Z', reportedAt: '2027-01-04T09:00:00Z' } };
    const [cannot] = moveWarningLines([w], nameOf, false, 'CANNOT_BE_SENT');
    expect(cannot).toMatch(/^The phone reported 3 changes not sent yet, the oldest from .+\. Once this is saved, the phone can no longer send this work\.$/);
    expect(cannot).not.toMatch(/files/);
    expect(moveWarningLines([{ ...w, params: { ...w.params, operations: 1, files: 1 } }], nameOf, false, 'STILL_ACCEPTED')[0]).toMatch(/1 change and 1 file .* can still send this work/);
  });
  it('NO_CONTACT_SINCE_WORKING_DAY with and without any contact', () => {
    expect(moveWarningLines([{ code: 'NO_CONTACT_SINCE_WORKING_DAY', params: { lastContactAt: '2027-01-01T10:00:00Z', lastWorkingDay: '2027-01-03' } }], nameOf)[0]).toMatch(
      /^The phone’s last contact was on .+, before the last working day/,
    );
    expect(moveWarningLines([{ code: 'NO_CONTACT_SINCE_WORKING_DAY', params: { lastContactAt: null, lastWorkingDay: '2027-01-03' } }], nameOf)[0]).toMatch(/^The phone has never had contact/);
  });

  it('the summary shows the phones: not known is not 0, and 0 does not mean nothing is left', async () => {
    const contact = {
      lastContactAt: '2027-01-03T17:00:00Z',
      lastWorkReceivedAt: null,
      lastWorkingDay: '2027-01-03',
      devices: [
        { id: 'd1', platform: 'android', model: 'Pixel 7', status: 'ACTIVE', lastSeenAt: '2027-01-03T17:00:00Z', unsent: null },
        { id: 'd2', platform: 'ios', model: null, status: 'REVOKED', lastSeenAt: null, unsent: { operations: 0, files: 0, oldestAt: null, reportedAt: '2027-01-02T10:00:00Z' } },
        {
          id: 'd3',
          platform: 'android',
          model: 'A52',
          status: 'ACTIVE',
          lastSeenAt: '2027-01-02T10:00:00Z',
          unsent: { operations: 2, files: 1, oldestAt: '2027-01-02T09:00:00Z', reportedAt: '2027-01-02T10:00:00Z' },
        },
      ],
      unsentAfter: 'CANNOT_BE_SENT' as const,
    };
    render(
      <MemoryRouter>
        <MoveSummary r={result({ contact, warnings: [{ code: 'MOVES_WAITING_FOR_PERSON', params: { count: 1, moves: [{ requestId: 'r1', date: '2027-01-06', fromUserId: 'u7' }] } }] })} />
      </MemoryRouter>,
    );
    const phones = screen.getByTestId('handover-phones');
    expect(within(phones).getByRole('heading', { name: 'Phones' })).toBeInTheDocument();
    const unsent = within(phones)
      .getAllByTestId('handover-device-unsent')
      .map((x) => x.textContent);
    expect(unsent[0]).toMatch(/^Not known whether work is waiting/);
    expect(unsent[1]).toMatch(/^Nothing waiting in the send queue .*never sent are not counted\.$/);
    expect(unsent[2]).toMatch(/^2 changes and 1 file waiting to be sent/);
    expect(within(phones).getByText('Access ended')).toBeInTheDocument();
    expect(phones).toHaveTextContent('can no longer use the app');
    // the person who asked for the waiting move is named
    await waitFor(() => expect(screen.getByTestId('p7-life-warnings')).toHaveTextContent('from Asha'));
  });
  it('an older server without `contact` shows no phones block', () => {
    render(
      <MemoryRouter>
        <MoveSummary r={result({})} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('handover-phones')).toBeNull();
  });
  it('a person without a phone gets no sentence about work on a phone', () => {
    const contact = { lastContactAt: null, lastWorkReceivedAt: null, lastWorkingDay: '2027-01-03', devices: [], unsentAfter: 'CANNOT_BE_SENT' as const };
    render(
      <MemoryRouter>
        <MoveSummary r={result({ contact })} />
      </MemoryRouter>,
    );
    const phones = screen.getByTestId('handover-phones');
    expect(phones).toHaveTextContent('No phone was ever registered for this person.');
    expect(phones).not.toHaveTextContent('work still on a phone');
  });
  it('only an ended phone: nothing says its work can still be sent (review ZZ1)', () => {
    const contact = {
      lastContactAt: null,
      lastWorkReceivedAt: null,
      lastWorkingDay: '2027-01-03',
      devices: [{ id: 'd1', platform: 'android', model: null, status: 'REVOKED', lastSeenAt: null, unsent: null }],
      unsentAfter: 'STILL_ACCEPTED' as const,
    };
    render(
      <MemoryRouter>
        <MoveSummary r={result({ contact })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('handover-phones')).not.toHaveTextContent('work still on a phone');
  });
});

describe('notStored (P11-C49)', () => {
  it('names only known names and says an unknown one in words, never as sent', () => {
    expect(notStoredText([])).toBeNull();
    expect(notStoredText(['remark', '*', 'customData.*'])).toBe('Not stored: remark and a field this version does not know.');
    // a name that comes twice is not taken for an unknown one; known names in their words
    expect(notStoredText(['remark', 'remark'])).toBe('Not stored: remark.');
    expect(notStoredText(['remark', 'photo', '*'], (n) => ({ remark: 'Remarks' })[n])).toBe('Not stored: Remarks, photo, and a field this version does not know.');
  });
});
