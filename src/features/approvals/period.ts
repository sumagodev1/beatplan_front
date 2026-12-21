/**
 * §11.10 (simulator B5): plan / plan-change request titles are "<owner> · <period label>" with a locale-neutral period
 * code (ISO week `2027-W01`, month `2027-01`, day `2027-01-04`); the request snapshot carries `periodStart` /
 * `periodEnd` / `periodLabel`. The web shows the period in words in the org's date format, never the raw code.
 */
import { addDays } from '@/lib/time';

/** Entities whose titles carry a period code (core planning objects of the approvals engine). */
export const PERIOD_TITLE_ENTITIES = new Set(['plan', 'plan_change']);

export type PeriodSpan = { kind: 'DAY' | 'WEEK' | 'MONTH'; start: string; end: string };

/** The Monday of ISO week `week` of `year` (UTC calendar). */
function isoWeekMonday(year: number, week: number): string {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7);
  return monday.toISOString().slice(0, 10);
}

/** A period code read back to a span (null when it is not one). */
export function periodFromCode(code: string): PeriodSpan | null {
  let m = /^(\d{4})-W(\d{2})$/.exec(code);
  if (m) {
    const week = Number(m[2]);
    if (week < 1 || week > 53) return null;
    const start = isoWeekMonday(Number(m[1]), week);
    return { kind: 'WEEK', start, end: addDays(start, 6) };
  }
  m = /^(\d{4})-(\d{2})$/.exec(code);
  if (m) {
    const month = Number(m[2]);
    if (month < 1 || month > 12) return null;
    const last = new Date(Date.UTC(Number(m[1]), month, 0)).getUTCDate();
    return { kind: 'MONTH', start: `${code}-01`, end: `${code}-${String(last).padStart(2, '0')}` };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(code) && !Number.isNaN(Date.parse(`${code}T00:00:00Z`))) return { kind: 'DAY', start: code, end: code };
  return null;
}

/** The structured period of a request snapshot (`plan`: kind; `plan_change`: planKind). */
export function periodFromData(data: Record<string, unknown> | null | undefined): (PeriodSpan & { label: string | null }) | null {
  if (!data) return null;
  const start = typeof data.periodStart === 'string' ? data.periodStart : null;
  const end = typeof data.periodEnd === 'string' ? data.periodEnd : start;
  const kind = (typeof data.kind === 'string' ? data.kind : typeof data.planKind === 'string' ? data.planKind : null) as PeriodSpan['kind'] | null;
  if (!start || !end || !kind || !['DAY', 'WEEK', 'MONTH'].includes(kind)) return null;
  return { kind, start, end, label: typeof data.periodLabel === 'string' ? data.periodLabel : null };
}

type Fmt = { period: (kind: string | null | undefined, from: string, to: string) => string };

/**
 * A request title with its trailing period code in words: the snapshot's exact period when given (detail), else read
 * from the code (lists). Other titles are returned unchanged.
 */
export function humanTitle(title: string, entityKey: string, fmt: Fmt, data?: Record<string, unknown> | null): string {
  if (!PERIOD_TITLE_ENTITIES.has(entityKey)) return title;
  const cut = title.lastIndexOf(' · ');
  const head = cut >= 0 ? title.slice(0, cut + 3) : '';
  const code = (cut >= 0 ? title.slice(cut + 3) : title).trim();
  const exact = periodFromData(data);
  const span = exact && (!exact.label || exact.label === code) ? exact : periodFromCode(code);
  return span ? `${head}${fmt.period(span.kind, span.start, span.end)}` : title;
}
