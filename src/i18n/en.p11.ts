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
  // §13.B0 dates: a year outside the server's range (DATE_MIN_YEAR / DATE_MAX_YEAR, read from its answer)
  'err.field.yearRange': 'Check the year: use a year from {min} to {max}.',
  'p7.import.rowError.DATE_OUT_OF_RANGE': 'Check the year of this date: use a year from {min} to {max}.',
  'p11.import.dateOutOfRange': 'Check the year of this date: it is outside the years that can be saved.',
  'err.checkMarkedFields': 'Check the marked fields above.',
  // §13.B0: a date of the address outside the server's year range (a filter link, a typed address)
  'p11.addressDate.title': 'These dates in the address cannot be shown',
  'p11.addressDate.title.one': 'This date in the address cannot be shown',
  'p11.addressDate.body': 'The address asks for {dates}. Use a year from {min} to {max}: change the dates in the filters, or show the list without them.',
  'p11.addressDate.body.one': 'The address asks for {dates}. Use a year from {min} to {max}: change the date in the filter, or show the list without it.',
  'p11.addressDate.clear': 'Show without these dates',
  'p11.addressDate.clear.one': 'Show without this date',
  // §13.B1 Policy Center: target shortfall notice (organization, node and role layers)
  'rbac.policy.section.targets': 'Targets',
  'rbac.policy.f.targets.shortfallNotify': 'Tell people when a target falls behind',
  'rbac.policy.h.targets.shortfallNotify': 'The owner of a published target and their manager get one notice per period when it falls behind the time already passed.',
  'rbac.policy.f.targets.shortfallPoints': 'Behind by more than (percentage points of the elapsed time)',
  'rbac.policy.h.targets.shortfallPoints': 'Example: with 60 % of the working days passed and 20 points, a notice goes out below 40 % achieved.',
  'rbac.policy.f.targets.shortfallFromElapsedPct': 'Check from this share of the period onwards',
  'rbac.policy.h.targets.shortfallFromElapsedPct': 'Share of the working days of the month or week that must have passed before anybody is told.',
  // A second leave request for the same half of a day (beatplan_back 3480b87)
  'err.CONFLICT.OVERLAPPING_LEAVE': 'You already have leave on these days. Change the dates or withdraw the other request.',
  'err.CONFLICT.OVERLAPPING_LEAVE.MORNING': 'You already have leave for the morning of {date}. Ask for the afternoon, or change the other request.',
  'err.CONFLICT.OVERLAPPING_LEAVE.AFTERNOON': 'You already have leave for the afternoon of {date}. Ask for the morning, or change the other request.',
  // §9 (v2.1): menu entries whose screen is not built yet
  'insights.notYet.title': 'Not available yet',
  'insights.notYet.body': 'This page is still being built. Your data is not affected.',
  'insights.notYet.home': 'Go to my start page',
  // §13.B1 menu entries (built-in labels; the server sends the same words)
  'insights.nav.exports': 'Exports',
  'insights.nav.calendar': 'Calendar',
  'insights.nav.map': 'Map',
  'insights.nav.dashboards': 'Dashboards',
  'insights.nav.kpis': 'KPI definitions',
  'insights.nav.teamCalendar': 'Team calendar',
  'insights.nav.teamMap': 'Team map',
  'insights.nav.myCalendar': 'My calendar',
} as const;
