/**
 * Phase 11 (PHASE11_CONTRACT §13) — web texts that come with the server's modules: B0 leave totals in days, the
 * 1900–2199 date range, the half-day choices of a leave request as the server reads them.
 */
export const enP11 = {
  // §13.B0 attendance totals: `leaveDays` with `halfDayLeaveNotWorked` as a hint
  'p11.att.inclHalfDays': 'incl. {n} half days',
  'p11.att.inclHalfDays.one': 'incl. {n} half day',
  // A leave request's half days as the server reads them (P11-W4)
  'p11.leave.dayPart': 'Part of the day',
  'p11.leave.morningOnly': 'Morning only',
  'p11.leave.afternoonOnly': 'Afternoon only',
  'p11.leave.fromAfternoon': 'From the afternoon',
  'p11.leave.untilNoon': 'Until noon',
  'p11.leave.firstDayAfternoon': 'first day from the afternoon',
  'p11.leave.lastDayMorning': 'last day until noon',
} as const;
