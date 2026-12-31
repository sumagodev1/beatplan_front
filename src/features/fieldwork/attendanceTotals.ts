/**
 * Review H1 #2 (backend 1b2980a): attendance totals count each day with a status once — worked + absent + leave + off
 * (weekly off and holiday) = days. Late, worked with half-day leave and worked on a day off are details of those days,
 * never added to the sum. An older server without `attended` falls back to what the screens showed before (present +
 * on duty) and no sum is claimed, because its leave / off counts may include a worked day.
 */
export interface AttendanceTotalsIn {
  present: number;
  absent: number;
  late: number;
  leave: number;
  weeklyOff: number;
  holiday: number;
  onDuty: number;
  workedMinutes: number;
  attended?: number | null;
  halfDayLeave?: number | null;
  workedOnOffDay?: number | null;
  /** Phase 11 §13.B0: the `leave` days counted in days (a half-day leave without work is 0.5). */
  leaveDays?: number | null;
  /** Phase 11 §13.B0: how many of the `leave` days were such halves. */
  halfDayLeaveNotWorked?: number | null;
  /** B4b (P11-B94): absence in days (a half day 0.5). */
  absentDays?: number | null;
}

export interface AttendanceTotalsView {
  worked: number;
  absent: number;
  /** The absence total to show (B4b `absentDays`, e.g. 1.5); the day count from an older server without it. */
  absentDays: number;
  /** The number of leave days (each day once) — what the sum adds. */
  leave: number;
  /** The leave total to show (§13.B0 `leaveDays`, e.g. 1.5); the day count from an older server without it. */
  leaveDays: number;
  /** Of the leave days, how many were a half-day leave without work (0 from an older server). */
  halfDayLeaveNotWorked: number;
  off: number;
  /** What the sum in words says: both in days, as shown; the day counts from a server that does not send both. */
  sum: { absent: number; leave: number };
  /** Half days are in the absence total (also when two of them add up to a whole number). */
  absentHalves: boolean;
  /** worked + absent + leave + off; null for an older server (its numbers do not add up). */
  days: number | null;
  late: number;
  /** null for an older server (unknown). */
  halfDayLeave: number | null;
  workedOnOffDay: number | null;
  workedMinutes: number;
  legacy: boolean;
}

export function attendanceTotalsView(t: AttendanceTotalsIn): AttendanceTotalsView {
  const off = t.weeklyOff + t.holiday;
  const legacy = typeof t.attended !== 'number';
  const worked = legacy ? t.present + t.onDuty : (t.attended as number);
  return {
    worked,
    absent: t.absent,
    absentDays: t.absentDays ?? t.absent,
    // every half-day leave without work leaves half a day of absence (P11-B94)
    absentHalves: t.absentDays != null && (t.absentDays !== t.absent || (t.halfDayLeaveNotWorked ?? 0) > 0),
    leave: t.leave,
    leaveDays: t.leaveDays ?? t.leave,
    halfDayLeaveNotWorked: t.halfDayLeaveNotWorked ?? 0,
    off,
    sum: t.absentDays != null && t.leaveDays != null ? { absent: t.absentDays, leave: t.leaveDays } : { absent: t.absent, leave: t.leave },
    days: legacy ? null : worked + t.absent + t.leave + off,
    late: t.late,
    halfDayLeave: legacy ? null : (t.halfDayLeave ?? 0),
    workedOnOffDay: legacy ? null : (t.workedOnOffDay ?? 0),
    workedMinutes: t.workedMinutes,
    legacy,
  };
}

/** The status codes of a day other than its primary one, once each, in the server's order. */
export function otherStatusCodes(primary: string | null, codes: readonly string[]): string[] {
  return [...new Set(codes)].filter((c) => c !== primary);
}
