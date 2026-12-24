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

/*
 * Display of dates and instants. A calendar day (`YYYY-MM-DD`) is shown as written — it has no time zone. An instant
 * (`2026-12-24T04:30:00Z`) is shown on the organization's clock (getOrgTimeZone; the browser's only when no
 * organization zone is known), so a screen never shows a time from the browser's own zone next to one from the
 * organization's (Phase 10 review, live screens).
 */
const fmtOpts = {
  date: { day: '2-digit', month: 'short', year: 'numeric' },
  short: { day: '2-digit', month: 'short' },
  weekday: { weekday: 'short', day: '2-digit', month: 'short' },
  time: { hour: '2-digit', minute: '2-digit', hour12: true },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const displayFmts = new Map<string, Intl.DateTimeFormat>();
function displayFmt(kind: keyof typeof fmtOpts, zone: string | undefined): Intl.DateTimeFormat {
  const key = `${kind}|${zone ?? ''}`;
  let f = displayFmts.get(key);
  if (!f) displayFmts.set(key, (f = new Intl.DateTimeFormat('en-IN', { ...fmtOpts[kind], timeZone: zone })));
  return f;
}
/** Formats a day as written, or an instant in the organization's zone; '—' when the value is not a date. */
function display(kind: keyof typeof fmtOpts, value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return displayFmt(kind, 'UTC').format(new Date(Date.UTC(y, m - 1, d)));
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? '—' : displayFmt(kind, getDisplayTimeZone() ?? undefined).format(at);
}
const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function fmtDate(value?: string | null): string {
  if (!value) return '—';
  return display('date', value);
}

export function fmtShortDate(value?: string | null): string {
  if (!value) return '—';
  return display('short', value);
}

export function fmtWeekday(value: string): string {
  return display('weekday', value);
}

export function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  return display('time', iso);
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  return `${fmtShortDate(iso)}, ${fmtTime(iso)}`;
}

export function fmtMonth(value: string): string {
  const [y, m] = value.slice(0, 7).split('-').map(Number);
  return monthFmt.format(new Date(Date.UTC(y, m - 1, 1)));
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
/**
 * The platform's clock: the backend's JOBS_TIMEZONE (default Asia/Kolkata), which jobs, usage, maintenance windows and
 * platform exports go by. The API does not publish it yet (docs/GAPS.md); this is that default.
 */
export const PLATFORM_TIME_ZONE = 'Asia/Kolkata';
/** The Super Admin portal (/sa): platform-wide screens, never on one organization's clock. */
const onPlatformScreens = () => typeof window !== 'undefined' && /^\/sa(\/|$)/.test(window.location.pathname);
/**
 * The zone instants are shown in (fmtDateTime, fmtTime, …): the platform's clock on the Super Admin screens — also
 * when an organization session is open in the same tab — and the organization's clock everywhere else.
 */
export const getDisplayTimeZone = () => (onPlatformScreens() ? PLATFORM_TIME_ZONE : getOrgTimeZone());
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

/*
 * Phase 10 review (merge blocker): a datetime-local input shows and takes a wall-clock time on the ORGANIZATION's clock;
 * the stored value is an instant with an offset. The pair below is the only conversion between the two — fill, save,
 * min and max all go through it. An empty or invalid value is '' / null (never "now", never a shifted time).
 */
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const pad2 = (n: number) => String(n).padStart(2, '0');
/**
 * An instant (`2026-12-24T04:30:00.000Z`, `…+05:30`) → the datetime-local value on the organization's clock
 * (`2026-12-24T10:00`; `…T10:00:15` when the instant has seconds, so a field shown with seconds keeps them).
 * Anything that is not an instant with an offset → ''.
 */
export function orgInstantToInput(value: unknown, tz: string | null = getOrgTimeZone()): string {
  if (typeof value !== 'string' || !INSTANT_RE.test(value)) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  let y: number, mo: number, d: number, h: number, mi: number, s: number;
  if (tz) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
    const v = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
    [y, mo, d, h, mi, s] = [v('year'), v('month'), v('day'), v('hour') % 24, v('minute'), v('second')];
  } else [y, mo, d, h, mi, s] = [at.getFullYear(), at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()];
  if (y < 1000 || y > 9999) return '';
  return `${y}-${pad2(mo)}-${pad2(d)}T${pad2(h)}:${pad2(mi)}${s ? `:${pad2(s)}` : ''}`;
}
/**
 * A datetime-local value (`YYYY-MM-DDTHH:mm`, seconds optional) typed on the organization's clock → the instant
 * (ISO, UTC). '' or anything that is not a real date and time → null.
 */
export function orgInputToInstant(value: string, tz: string | null = getOrgTimeZone()): string | null {
  const m = INPUT_RE.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (real.getUTCFullYear() !== y || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return orgLocalToInstant(`${m[1]}-${m[2]}-${m[3]}`, `${m[4]}:${m[5]}:${pad2(s)}`, tz);
}
