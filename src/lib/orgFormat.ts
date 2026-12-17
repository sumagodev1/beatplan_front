/**
 * The organization's localisation (OrgSettings §11.1: date format, 12 / 24-hour clock, distance unit, time zone)
 * applied to dates, times and distances (UI review M12). One formatter for every Phase 7 screen: `useOrgFormat()`
 * (src/features/orgcore/ui.tsx) binds it to the loaded settings; these pure functions are the rules.
 */
import { getLocale, t } from '@/i18n';
import { getOrgTimeZone } from './time';

export type OrgFormatPrefs = { dateFormat: string; timeFormat: string; distanceUnit: 'KM' | 'MI'; timeZone?: string | null };
export const DEFAULT_ORG_FORMAT: OrgFormatPrefs = { dateFormat: 'DD MMM YYYY', timeFormat: 'hh:mm A', distanceUnit: 'KM' };

type Parts = { y: number; m: number; d: number; h: number; min: number };
const pad = (n: number) => String(n).padStart(2, '0');
const partFmts = new Map<string, Intl.DateTimeFormat>();

/** Calendar parts of a value: `YYYY-MM-DD` as written (a day has no time zone), a timestamp in the organization's zone. */
function partsOf(value: string, tz: string | null | undefined): Parts | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return { y: Number(day[1]), m: Number(day[2]), d: Number(day[3]), h: 0, min: 0 };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const zone = tz ?? getOrgTimeZone() ?? undefined;
  const key = zone ?? '';
  let f = partFmts.get(key);
  if (!f) partFmts.set(key, (f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })));
  const p = f.formatToParts(date);
  const v = (k: string) => Number(p.find((x) => x.type === k)?.value ?? 0);
  return { y: v('year'), m: v('month'), d: v('day'), h: v('hour') % 24, min: v('minute') };
}

const monthNames = new Map<string, string[]>();
function monthShort(m: number): string {
  const lang = getLocale();
  let names = monthNames.get(lang);
  if (!names) {
    const f = new Intl.DateTimeFormat(`${lang}-IN`, { month: 'short', timeZone: 'UTC' });
    names = Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2024, i, 15))));
    monthNames.set(lang, names);
  }
  return names[m - 1] ?? String(m);
}

function dateText(p: Parts, pattern: string): string {
  switch (pattern) {
    case 'DD/MM/YYYY':
      return `${pad(p.d)}/${pad(p.m)}/${p.y}`;
    case 'MM/DD/YYYY':
      return `${pad(p.m)}/${pad(p.d)}/${p.y}`;
    case 'YYYY-MM-DD':
      return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
    case 'DD-MM-YYYY':
      return `${pad(p.d)}-${pad(p.m)}-${p.y}`;
    default:
      return `${pad(p.d)} ${monthShort(p.m)} ${p.y}`;
  }
}
function timeText(p: Parts, pattern: string): string {
  if (pattern === 'HH:mm') return `${pad(p.h)}:${pad(p.min)}`;
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${pad(h12)}:${pad(p.min)} ${p.h < 12 ? t('fmt.am') : t('fmt.pm')}`;
}

/** A day (`YYYY-MM-DD`) or the day of a timestamp, in the organization's date format. */
export function formatOrgDate(value: string | null | undefined, prefs: OrgFormatPrefs = DEFAULT_ORG_FORMAT): string {
  if (!value) return '—';
  const p = partsOf(value, prefs.timeZone);
  return p ? dateText(p, prefs.dateFormat) : '—';
}
/** "HH:mm" (a shift time) or a timestamp, on the organization's clock. */
export function formatOrgTime(value: string | null | undefined, prefs: OrgFormatPrefs = DEFAULT_ORG_FORMAT): string {
  if (!value) return '—';
  const hm = /^(\d{1,2}):(\d{2})$/.exec(value);
  const p = hm ? { y: 0, m: 0, d: 0, h: Number(hm[1]), min: Number(hm[2]) } : partsOf(value, prefs.timeZone);
  return p ? timeText(p, prefs.timeFormat) : '—';
}
export function formatOrgDateTime(value: string | null | undefined, prefs: OrgFormatPrefs = DEFAULT_ORG_FORMAT): string {
  if (!value) return '—';
  const p = partsOf(value, prefs.timeZone);
  return p ? `${dateText(p, prefs.dateFormat)}, ${timeText(p, prefs.timeFormat)}` : '—';
}
/** Metres in the organization's unit: "850 m" / "1.2 km", or "0.5 mi" / "300 ft". */
export function formatOrgDistance(metres: number | null | undefined, prefs: OrgFormatPrefs = DEFAULT_ORG_FORMAT): string {
  if (metres === null || metres === undefined || !Number.isFinite(metres)) return '—';
  const nf = (n: number, digits: number) => n.toLocaleString(`${getLocale()}-IN`, { maximumFractionDigits: digits });
  if (prefs.distanceUnit === 'MI') {
    const ft = metres * 3.28084;
    return ft < 1000 ? t('fmt.ft', { n: nf(Math.round(ft), 0) }) : t('fmt.mi', { n: nf(metres / 1609.344, 1) });
  }
  return metres < 1000 ? t('fmt.m', { n: nf(Math.round(metres), 0) }) : t('fmt.km', { n: nf(metres / 1000, 1) });
}
