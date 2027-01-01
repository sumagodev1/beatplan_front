/**
 * Attendance corrections of a night shift (P11-B182; the phone's rule P11-M130): a shift belongs to the day on which it
 * began, so a time after midnight lies on the day after the chosen date. Pure, so the form and its hints agree.
 */
import { addDays, orgDayOf, orgHHmm } from '@/lib/time';

const HHMM = /^\d{2}:\d{2}$/;

export interface NightInput {
  /** The day being corrected. */
  date: string;
  /** The day's shift, as HH:mm or as instants; nothing on a day off. */
  shift?: { start: string | null; end: string | null } | null;
  /** The check-in the day already has (an instant), when only the check-out is asked for. */
  ownCheckInAt?: string | null;
  /** The entered times (HH:mm; empty = not asked for). */
  inAt: string;
  outAt: string;
}

/** The shift that began on one of my days; none on a weekly off or a holiday. */
export function shiftOfDay(d: { shift: { start: string; end: string } | null; expectedStart: string; expectedEnd: string; nonWorking: unknown }): { start: string; end: string } | null {
  return d.shift ? { start: d.shift.start, end: d.shift.end } : d.nonWorking ? null : { start: d.expectedStart, end: d.expectedEnd };
}

/** The dates the entered times lie on: the chosen date or the one after it. */
export function correctionDates({ date, shift, ownCheckInAt, inAt, outAt }: NightInput): { in: string; out: string } {
  const start = orgHHmm(shift?.start);
  const end = orgHHmm(shift?.end);
  const overnight = HHMM.test(start) && HHMM.test(end) && end <= start;
  const own = ownCheckInAt ? { day: orgDayOf(new Date(ownCheckInAt)), at: orgHHmm(ownCheckInAt) } : null;
  // the day's own check-in shows that its work began in the morning of the chosen date: a time before the shift's end
  // is that morning, not the night after
  const beganInTheMorning = own !== null && own.day === date && own.at < end;
  const inNext = overnight && HHMM.test(inAt) && inAt < end && !beganInTheMorning;
  // the check-out follows the check-in: the entered one, else the day's own
  const inIsNext = HHMM.test(inAt) ? inNext : own !== null && own.day > date;
  const inTime = HHMM.test(inAt) ? inAt : (own?.at ?? null);
  // the server takes a check-in only on its own calendar day, or after midnight on the day the shift began: one from the
  // evening before stands on that day, so it is never the own check-in here. If it ever is, the work ended on this day
  const cameBefore = !HHMM.test(inAt) && own !== null && own.day < date;
  const outNext = HHMM.test(outAt) && !cameBefore && (inIsNext || (inTime !== null ? outAt <= inTime : overnight && outAt < start));
  const next = addDays(date, 1);
  return { in: inNext ? next : date, out: outNext ? next : date };
}
