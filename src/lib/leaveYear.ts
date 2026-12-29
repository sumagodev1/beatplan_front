/**
 * Review of 83b947a S5: one wording for a leave year everywhere. A leave year that starts after January spans two
 * calendar years and is said "2026–2027" (server `leaveYearOf`: the year it starts in). The start month comes from the
 * organization policy (`leave.yearStartMonth`) when the person may read it, or from `GET /me/leave`; it is remembered
 * per organization for wordings outside a screen (error texts). Unknown: the bare year, never a guessed span or date.
 */
import { t } from '@/i18n';
import { useSession } from '@/store/session';

const known = new Map<string, number>();
const tenant = () => useSession.getState().tenantId || '';

export function rememberLeaveStartMonth(m: unknown) {
  if (typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 12) known.set(tenant(), m);
}
/** The leave year's start month of the signed-in organization, when known. */
export const knownLeaveStartMonth = (): number | null => known.get(tenant()) ?? null;

/** "2027" or "2026–2027". */
export function leaveYearLabel(year: number, startMonth: number | null = knownLeaveStartMonth()): string {
  return startMonth && startMonth > 1 ? t('p11.leaveYear.span', { from: year, to: year + 1 }) : String(year);
}

/** The leave year a day falls in (the year it starts in); the calendar year while the start month is unknown. */
export function leaveYearOf(day: string, startMonth: number | null): number {
  const y = Number(day.slice(0, 4));
  return startMonth && Number(day.slice(5, 7)) < startMonth ? y - 1 : y;
}

/** Tests: forget what earlier screens said. */
export function resetLeaveYearMemory() {
  known.clear();
}
