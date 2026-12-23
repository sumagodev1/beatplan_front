/**
 * Demo clock. All mock data is generated relative to a stored "demo date" so the
 * prototype stays internally consistent across days; the time of day is the real
 * local time. Resetting demo data moves the demo date to the real today.
 */
const DEMO_DATE_KEY = 'beatplan.v2.demoDate';

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function readDemoDate(): string {
  try {
    const stored = localStorage.getItem(DEMO_DATE_KEY);
    if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored;
    const today = toISODate(new Date());
    localStorage.setItem(DEMO_DATE_KEY, today);
    return today;
  } catch {
    return toISODate(new Date());
  }
}

let demoDate = readDemoDate();

export function getDemoDate(): string {
  return demoDate;
}

export function resetDemoDate() {
  demoDate = toISODate(new Date());
  try {
    localStorage.setItem(DEMO_DATE_KEY, demoDate);
  } catch {
    /* ignore */
  }
}

/** Current instant on the demo date (real time of day). */
export function now(): Date {
  const real = new Date();
  const [y, m, d] = demoDate.split('-').map(Number);
  return new Date(y, m - 1, d, real.getHours(), real.getMinutes(), real.getSeconds(), real.getMilliseconds());
}

export function nowISO(): string {
  return now().toISOString();
}

export function todayISO(): string {
  return demoDate;
}

export function parseDate(dateISO: string): Date {
  const [y, m, d] = dateISO.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(dateISO: string, n: number): string {
  const d = parseDate(dateISO);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

export function addMonths(dateISO: string, n: number): string {
  const d = parseDate(dateISO);
  d.setMonth(d.getMonth() + n);
  return toISODate(d);
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseDate(toISO).getTime() - parseDate(fromISO).getTime()) / 86400000);
}

/** ISO timestamp for a local date + HH:mm. */
export function atTime(dateISO: string, hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = parseDate(dateISO);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
}

export function minutesBetween(aISO: string, bISO: string): number {
  return Math.round((new Date(bISO).getTime() - new Date(aISO).getTime()) / 60000);
}

export function localDateOf(iso: string): string {
  return toISODate(new Date(iso));
}

export function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Monday of the week containing the date. */
export function startOfWeek(dateISO: string): string {
  const d = parseDate(dateISO);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return toISODate(d);
}

export function startOfMonth(dateISO: string): string {
  return dateISO.slice(0, 8) + '01';
}

export function endOfMonth(dateISO: string): string {
  const d = parseDate(startOfMonth(dateISO));
  d.setMonth(d.getMonth() + 1);
  d.setDate(0);
  return toISODate(d);
}

export function dateRange(fromISO: string, toISO: string): string[] {
  const out: string[] = [];
  let cur = fromISO;
  let guard = 0;
  while (cur <= toISO && guard < 400) {
    out.push(cur);
    cur = addDays(cur, 1);
    guard++;
  }
  return out;
}

export function dayOfWeek(dateISO: string): number {
  return parseDate(dateISO).getDay();
}

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const shortDateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' });

export function fmtDate(value?: string | null): string {
  if (!value) return '—';
  return dateFmt.format(value.length === 10 ? parseDate(value) : new Date(value));
}

export function fmtShortDate(value?: string | null): string {
  if (!value) return '—';
  return shortDateFmt.format(value.length === 10 ? parseDate(value) : new Date(value));
}

export function fmtWeekday(value: string): string {
  return weekdayFmt.format(value.length === 10 ? parseDate(value) : new Date(value));
}

export function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  return timeFmt.format(new Date(iso));
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  return `${fmtShortDate(iso)}, ${fmtTime(iso)}`;
}

export function fmtMonth(value: string): string {
  return monthFmt.format(parseDate(value.length === 7 ? value + '-01' : value));
}

export function relativeTime(iso?: string | null, ref: Date = now()): string {
  if (!iso) return '—';
  const diffSec = Math.round((ref.getTime() - new Date(iso).getTime()) / 1000);
  const abs = Math.abs(diffSec);
  const future = diffSec < 0;
  const wrap = (s: string) => (future ? `in ${s}` : `${s} ago`);
  if (abs < 45) return future ? 'in a moment' : 'just now';
  if (abs < 3600) return wrap(`${Math.round(abs / 60)} min`);
  if (abs < 86400) return wrap(`${Math.round(abs / 3600)} h`);
  if (abs < 86400 * 30) return wrap(`${Math.round(abs / 86400)} d`);
  return fmtDate(iso);
}

export function fmtDuration(minutes?: number | null): string {
  if (minutes === undefined || minutes === null || Number.isNaN(minutes)) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/* ---------------- organization calendar day (review M3) ---------------- */
let workspaceTimeZone: string | null = null;
let serverTimeZone: string | null = null;
/** The organization's IANA time zone from the workspace localization (mock / sample data); `null` = the browser's. */
export function setOrgTimeZone(tz: string | null | undefined) {
  workspaceTimeZone = tz && isTimeZone(tz) ? tz : null;
}
/**
 * Phase 6 review H1: the tenant time zone the server sends with `/auth/me` — it wins over the workspace setting, so
 * the web evaluates `today` on the same calendar day as the server. `null` on sign-out.
 */
export function setServerTimeZone(tz: string | null | undefined) {
  serverTimeZone = tz && isTimeZone(tz) ? tz : null;
}
export const getOrgTimeZone = () => serverTimeZone ?? workspaceTimeZone;
function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
/** YYYY-MM-DD of `now` in the organization's time zone (the server's "today" for effective dates and quotas). */
export function orgDayOf(now: Date = new Date(), tz: string | null = getOrgTimeZone()): string {
  if (!tz) return toISODate(now);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const v = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')}`;
}

/**
 * Phase 9 review H1: the instant of a wall-clock time on a calendar day in the organization's time zone (not the
 * browser's). `hhmm` is `HH:mm` (seconds optional). Without an org time zone the browser's zone is used.
 * DST-safe: the offset is taken at the guessed instant and re-checked once.
 */
export function orgLocalToInstant(date: string, hhmm: string, tz: string | null = getOrgTimeZone()): string {
  const [h = 0, m = 0, sec = 0] = hhmm.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  if (!tz) return new Date(y, mo - 1, d, h, m, sec).toISOString();
  const wall = Date.UTC(y, mo - 1, d, h, m, sec);
  const offsetAt = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
    const v = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
    return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second')) - t;
  };
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return new Date(t).toISOString();
}
/**
 * `HH:mm` of a time value for a time input: a wall-clock time (`09:30`, `09:30:00`) is kept; an instant
 * (`2026-12-22T04:00:00.000Z`) is converted to the organization's time zone. Anything else is ''.
 */
export function orgHHmm(value: string | null | undefined, tz: string | null = getOrgTimeZone()): string {
  if (!value) return '';
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(value)) return value.slice(0, 5);
  const at = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(at.getTime())) return '';
  if (!tz) return hhmm(value);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(at);
  const v = (k: string) => (parts.find((p) => p.type === k)?.value ?? '00').padStart(2, '0');
  return `${v('hour') === '24' ? '00' : v('hour')}:${v('minute')}`;
}
/** `YYYY-MM-DDTHH:mm` (a datetime-local value) → the instant in the organization's time zone. */
export function orgDateTimeLocalToInstant(value: string, tz: string | null = getOrgTimeZone()): string {
  const [date, time = '00:00'] = value.split('T');
  return orgLocalToInstant(date, time, tz);
}
