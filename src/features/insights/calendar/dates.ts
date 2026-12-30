/** Phase 11 W7: a calendar date from the address (yyyy-mm-dd) is taken only when that day exists (no 2027-02-31). */
import { addDays } from '@/lib/time';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isDate = (d: string | null): d is string => !!d && DATE_RE.test(d) && addDays(`${d.slice(0, 7)}-01`, Number(d.slice(8)) - 1) === d;
