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
}

export interface AttendanceTotalsView {
  worked: number;
  absent: number;
  leave: number;
  off: number;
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
    leave: t.leave,
    off,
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
