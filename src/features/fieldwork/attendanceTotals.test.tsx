/**
 * Review H1 #2 (backend 1b2980a): attendance totals count each day once. The view adds up (worked + absent + leave +
 * off = days), an older server without the new numbers falls back without claiming a sum, a day with two status
 * codes says both in text, and the register / My attendance screens show it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { invalidateStudio } from '@/features/studio/hooks';
import { api, pageOf, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';
import { attendanceTotalsView, otherStatusCodes } from './attendanceTotals';
import { myAttendanceSchema, registerRowSchema } from './schemas';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  return { ...real, attendanceApi: { ...real.attendanceApi, register: (...a: never[]) => fw.register(...a) } };
});
const { RegisterPanel } = await import('./Attendance');

const OLD = { present: 2, absent: 1, late: 3, earlyExit: 0, halfDay: 0, leave: 2, weeklyOff: 1, holiday: 0, onDuty: 1, workedMinutes: 600 };
// Late every working day of a week: no day is PRESENT, six are worked.
const LATE_WEEK = { present: 0, absent: 0, late: 6, earlyExit: 0, halfDay: 0, leave: 0, weeklyOff: 1, holiday: 0, onDuty: 0, workedMinutes: 3090, attended: 6, halfDayLeave: 0, workedOnOffDay: 0 };
// Half-day leave worked, a day closed under the minimum hours, full leave not worked, the weekly off worked.
const MIXED_WEEK = { present: 0, absent: 1, late: 0, earlyExit: 0, halfDay: 0, leave: 1, weeklyOff: 0, holiday: 0, onDuty: 5, workedMinutes: 2300, attended: 5, halfDayLeave: 1, workedOnOffDay: 1 };

describe('attendanceTotalsView', () => {
  it('late every day: worked 6 although present is 0; the row adds up to 7 days', () => {
    const v = attendanceTotalsView(LATE_WEEK);
    expect([v.worked, v.absent, v.leave, v.off, v.days, v.late]).toEqual([6, 0, 0, 1, 7, 6]);
    expect(v.legacy).toBe(false);
  });
  it('half-day leave worked, a closed day under the minimum, the weekly off worked: each day once', () => {
    const v = attendanceTotalsView(MIXED_WEEK);
    expect([v.worked, v.absent, v.leave, v.off, v.days, v.halfDayLeave, v.workedOnOffDay]).toEqual([5, 1, 1, 0, 7, 1, 1]);
  });
  it('an older server without the new numbers: the old figure, no sum, unknown details', () => {
    const parsed = registerRowSchema.parse({ userId: 'u', userName: 'A', employeeCode: null, nodeName: null, days: [], totals: OLD });
    const v = attendanceTotalsView(parsed.totals);
    expect([v.worked, v.days, v.halfDayLeave, v.workedOnOffDay, v.legacy]).toEqual([3, null, null, null, true]);
    expect(myAttendanceSchema.safeParse({ userId: 'u', from: '2026-12-01', to: '2026-12-31', days: [], totals: OLD }).success).toBe(true);
  });
  it('§13.B0: the leave total in days from the server, its half days as a count; an older server shows the day count', () => {
    const v = attendanceTotalsView({ ...MIXED_WEEK, leave: 2, absent: 0, attended: 5, leaveDays: 1.5, halfDayLeaveNotWorked: 1 });
    expect([v.leave, v.leaveDays, v.halfDayLeaveNotWorked, v.days]).toEqual([2, 1.5, 1, 7]);
    const old = attendanceTotalsView(registerRowSchema.parse({ userId: 'u', userName: 'A', employeeCode: null, nodeName: null, days: [], totals: MIXED_WEEK }).totals);
    expect([old.leave, old.leaveDays, old.halfDayLeaveNotWorked]).toEqual([1, 1, 0]);
  });
  it('half days of absence: the sum in words is in days like the tiles; the hint stays when halves add up to a whole day', () => {
    // one half-day leave without work: ½ leave + ½ absent, one day
    const one = attendanceTotalsView({ ...MIXED_WEEK, absent: 1, absentDays: 1.5, leave: 1, leaveDays: 0.5, halfDayLeaveNotWorked: 1 });
    expect([one.sum, one.absentHalves]).toEqual([{ absent: 1.5, leave: 0.5 }, true]);
    expect(one.worked + one.sum.absent + one.sum.leave + one.off).toBe(one.days);
    // a worked half day closed absent (½ absent) and one not worked (½ absent): absent 1 = absentDays 1, halves all the same
    const even = attendanceTotalsView({ ...MIXED_WEEK, absent: 1, absentDays: 1, leave: 1, leaveDays: 1, halfDayLeaveNotWorked: 1 });
    expect([even.absentDays === even.absent, even.absentHalves]).toEqual([true, true]);
    // no halves; and a server that does not send the days: the counts, no hint
    expect(attendanceTotalsView({ ...MIXED_WEEK, absentDays: 1, leaveDays: 1, halfDayLeaveNotWorked: 0 }).absentHalves).toBe(false);
    const before = attendanceTotalsView({ ...MIXED_WEEK, leaveDays: 0.5, halfDayLeaveNotWorked: 1 });
    expect([before.sum, before.absentHalves]).toEqual([{ absent: 1, leave: 1 }, false]);
  });
  it('other status codes: the primary once, duplicates dropped, server order kept', () => {
    expect(otherStatusCodes('PRESENT', ['PRESENT', 'LEAVE'])).toEqual(['LEAVE']);
    expect(otherStatusCodes('ABSENT', ['ABSENT', 'LATE', 'LATE'])).toEqual(['LATE']);
    expect(otherStatusCodes('LATE', [])).toEqual([]);
    expect(otherStatusCodes(null, ['WEEKLY_OFF'])).toEqual(['WEEKLY_OFF']);
  });
});

const mv = (code: string, en: string, metadata: Record<string, unknown> = {}) => ({ id: code, code, labels: { en }, color: null, metadata, parentValueId: null, parentCode: null, sortOrder: 1 });
const MASTERS: Record<string, unknown[]> = {
  attendance_status: [
    mv('PRESENT', 'Present', { kind: 'PRESENT' }),
    mv('LEAVE', 'Leave', { kind: 'LEAVE' }),
    mv('LATE', 'Late', { kind: 'LATE' }),
    mv('WEEKLY_OFF', 'Weekly off', { kind: 'WEEKLY_OFF' }),
  ],
};
const day = (date: string, statusCode: string, statusCodes: string[]) => ({
  date,
  dayId: `d-${date}`,
  statusCode,
  statusCodes,
  checkInAt: null,
  checkOutAt: null,
  workedMinutes: 480,
  lateMinutes: null,
  flags: [],
  correctionPending: false,
  leaveTypeCode: null,
});

describe('register screen', () => {
  beforeEach(() => {
    stubBrowser();
    resetApis();
    invalidateStudio();
    api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: MASTERS[key] ?? [] })) as never);
  });
  const rowOf = (totals: Record<string, number>, days: ReturnType<typeof day>[]) => ({ userId: 'u1', userName: 'Asha', employeeCode: null, nodeName: null, days, totals });

  it('a day with two codes reads both, in text and to a screen reader; the totals add up', async () => {
    fw.register = vi.fn((q: { from: string }) => Promise.resolve(pageOf([rowOf(MIXED_WEEK, [day(`${q.from.slice(0, 8)}02`, 'PRESENT', ['PRESENT', 'LEAVE'])])]))) as unknown as Fn;
    renderScreen(<RegisterPanel />);
    const grid = await screen.findByTestId('p9-att-grid');
    const cell = await within(grid).findByTestId('p9-att-cell');
    expect(cell.getAttribute('aria-label')).toMatch(/Present · also Leave/);
    expect(within(cell).getByTestId('p10-att-also').textContent).toBeTruthy();
    const n = (k: string) => Number(within(grid).getByTestId(`p9-reg-${k}`).textContent);
    expect(n('worked') + n('absent') + n('leave') + n('off')).toBe(n('days'));
    expect([n('days'), n('halfDayLeave'), n('workedOnOffDay')]).toEqual([7, 1, 1]);
    expect(screen.getByTestId('p10-att-sum-rule')).toHaveTextContent('Worked + Absent + Leave + Off = Days');
    // The header names each column in full for a screen reader.
    expect(within(grid).getByRole('columnheader', { name: /Days with a status/ })).toBeInTheDocument();
  });
  it('§13.B0: the Leave column shows the leave in days with its half days named, singular and plural; Days still counts each day once', async () => {
    const HALVES_WEEK = { ...MIXED_WEEK, absent: 0, leave: 2, leaveDays: 1.5, halfDayLeaveNotWorked: 1 };
    fw.register = vi.fn(() =>
      Promise.resolve(
        pageOf([
          rowOf(HALVES_WEEK, []),
          { ...rowOf({ ...HALVES_WEEK, leave: 3, leaveDays: 2, halfDayLeaveNotWorked: 2, attended: 4 }, []), userId: 'u2', userName: 'Ravi' },
          { ...rowOf(MIXED_WEEK, []), userId: 'u3', userName: 'Meena' },
        ]),
      ),
    ) as unknown as Fn;
    renderScreen(<RegisterPanel />);
    const grid = await screen.findByTestId('p9-att-grid');
    const row = async (name: string) => (await within(grid).findByRole('rowheader', { name })).closest('tr')!;
    const asha = await row('Asha');
    expect(within(asha).getByTestId('p9-reg-leave')).toHaveTextContent(/^1\.5incl\. 1 half day$/);
    expect(within(asha).getByTestId('p9-reg-days')).toHaveTextContent('7');
    expect(within(await row('Ravi')).getByTestId('p9-reg-leave-half')).toHaveTextContent('incl. 2 half days');
    // No half days: the plain figure, no hint.
    const meena = await row('Meena');
    expect(within(meena).getByTestId('p9-reg-leave')).toHaveTextContent(/^1$/);
    expect(within(meena).queryByTestId('p9-reg-leave-half')).toBeNull();
    expect(within(grid).getByRole('columnheader', { name: /in days \(a half-day leave without work counts ½\)/ })).toBeInTheDocument();
  });
  it('an older server: the worked column keeps the old figure, the sum and details show a dash', async () => {
    fw.register = vi.fn(() => Promise.resolve(pageOf([rowOf(OLD, [])]))) as unknown as Fn;
    renderScreen(<RegisterPanel />);
    const grid = await screen.findByTestId('p9-att-grid');
    await waitFor(() => expect(within(grid).getByTestId('p9-reg-worked')).toHaveTextContent('3'));
    expect(within(grid).getByTestId('p9-reg-days')).toHaveTextContent('—');
    expect(within(grid).getByTestId('p9-reg-workedOnOffDay')).toHaveTextContent('—');
  });
});
