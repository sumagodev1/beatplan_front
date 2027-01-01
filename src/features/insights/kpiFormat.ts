/**
 * Phase 11 §2.2a (v2.1): how a figure is written on a tile, per unit, from the server's decimal string only.
 *
 * | Unit               | Tile                                             | Example                    |
 * | PERCENT, DISTANCE  | always 1 decimal; a percentage that is not 100   | "100.00" → 100.0%          |
 * |                    | never reads 100.0 (P11-B210)                     | "99.99" → 99.9%            |
 * | COUNT, base        | 1 decimal, a final ".0" left out                 | "19.00" → 19; "4.50" → 4.5 |
 * | DURATION           | whole minutes, then hours and minutes            | "105.00" → 1 h 45 min      |
 * | CURRENCY           | not shortened: 2 decimals, currency format       | "2400.75" → ₹2,400.75      |
 *
 * `previous`, `changePct`, `changePoints`, `current` and `trend` follow the same rule (the two changes as PERCENT).
 * Tables, reports, exports and screen-reader text use the unshortened value (`formatFull`).
 */
import { formatList, t } from '@/i18n';
import { dropZeroDecimal, groupDigits, isDecimalString, lessDec, minutesParts, shorten, wholeWhenWhole } from './decimal';
import type { Dec, KpiDirection, KpiUnit, KpiValue } from './types';

/** The number locale of the web (the same as `fmtNumber` / `fmtMoney`). */
export const NUMBER_LOCALE = 'en-IN';

/** Currency format of the organization written around the given digits: Intl reads a template, never the figure. */
function currencyAround(grouped: string, negative: boolean, currency: string | undefined): string {
  if (!currency) return `${negative ? '-' : ''}${grouped}`;
  let parts: Intl.NumberFormatPart[];
  try {
    parts = new Intl.NumberFormat(NUMBER_LOCALE, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(negative ? -1 : 1);
  } catch {
    return `${negative ? '-' : ''}${grouped} ${currency}`;
  }
  let out = '';
  let placed = false;
  for (const p of parts) {
    if (p.type === 'integer' || p.type === 'group' || p.type === 'decimal' || p.type === 'fraction') {
      if (!placed) out += grouped;
      placed = true;
    } else out += p.value;
  }
  return out;
}

function unsigned(value: string): { negative: boolean; abs: string } {
  return value.startsWith('-') ? { negative: true, abs: value.slice(1) } : { negative: false, abs: value };
}

function duration(value: Dec): string {
  const { negative, hours, minutes } = minutesParts(value);
  const text =
    hours > 0n
      ? minutes > 0n
        ? t('insights.fmt.hoursMinutes', { h: String(hours), m: String(minutes) })
        : t('insights.fmt.hours', { h: String(hours) })
      : t('insights.fmt.minutes', { m: String(minutes) });
  return negative && (hours > 0n || minutes > 0n) ? `-${text}` : text;
}

/**
 * The figure as a decimal string the functions here can write, or null: a figure the server should never send ("1e3",
 * "abc", "") is logged and shown as "—" instead of breaking the page; spaces around it are dropped and "-0.00" loses
 * its minus.
 */
function checked(value: Dec | null | undefined, unit: KpiUnit): Dec | null {
  if (value === null || value === undefined) return null;
  const v = typeof value === 'string' ? value.trim() : '';
  if (!isDecimalString(v)) {
    console.warn(`[insights] unexpected figure ${JSON.stringify(value)} (${unit}) shown as —`);
    return null;
  }
  return v.startsWith('-') && !/[1-9]/.test(v) ? v.slice(1) : v;
}

/**
 * A percentage with 1 decimal that never looks like a target just reached or kept (P11-B210): 99.95 to 99.99 read 99.9
 * (as on the phone), and 100.01 to 100.04, which miss a target where lower is better, keep both decimals.
 */
const shortPercent = (value: Dec): string => {
  const short = shorten(value, 1);
  if (short !== '100.0') return short;
  return lessDec(value, '100') ? '99.9' : lessDec('100', value) ? value : short;
};

/** A figure on a tile (§2.2a). `null` → "—" (the reason is said beside it, never 0). With its base: `formatValue`. */
/** `currency` is the answer's (`KpiValues.currency`); without it a money figure is written without a symbol. */
export function formatTile(raw: Dec | null | undefined, unit: KpiUnit, currency?: string): string {
  const value = checked(raw, unit);
  if (value === null) return '—';
  switch (unit) {
    case 'PERCENT':
      return t('insights.fmt.percent', { value: groupDigits(shortPercent(value), NUMBER_LOCALE) });
    case 'DISTANCE':
      return t('insights.fmt.km', { value: groupDigits(shorten(value, 1), NUMBER_LOCALE) });
    case 'COUNT':
      return groupDigits(dropZeroDecimal(shorten(value, 1)), NUMBER_LOCALE);
    case 'DURATION':
      return duration(value);
    case 'CURRENCY': {
      const { negative, abs } = unsigned(value);
      return currencyAround(groupDigits(abs, NUMBER_LOCALE), negative, currency);
    }
  }
}

/** The unshortened figure (2 decimals as sent) for tables, reports and screen readers. */
export function formatFull(raw: Dec | null | undefined, unit: KpiUnit, currency?: string): string {
  const value = checked(raw, unit);
  if (value === null) return '—';
  if (unit === 'CURRENCY') return formatTile(value, unit, currency);
  const grouped = groupDigits(value, NUMBER_LOCALE);
  if (unit === 'PERCENT') return t('insights.fmt.percent', { value: grouped });
  if (unit === 'DISTANCE') return t('insights.fmt.km', { value: grouped });
  if (unit === 'DURATION') return t('insights.fmt.minutesExact', { m: grouped });
  return grouped;
}

/** "12 of 19": numerator and denominator by the COUNT rule; two that differ never read alike ("119.96 of 120"). */
export function formatBase(numerator: Dec | undefined, denominator: Dec | undefined): string | null {
  if (numerator === undefined || denominator === undefined) return null;
  const [part, total] = [formatTile(numerator, 'COUNT'), formatTile(denominator, 'COUNT')];
  if (part === total && differs(numerator, denominator)) {
    const all = (x: Dec) => formatFull(wholeWhenWhole(x), 'COUNT');
    return t('insights.base', { part: all(numerator), total: all(denominator) });
  }
  return t('insights.base', { part, total });
}

type Based = Pick<KpiValue, 'value' | 'unit' | 'direction' | 'numerator' | 'denominator'>;
const differs = (a: Dec, b: Dec) => lessDec(a, b) || lessDec(b, a);

/**
 * The value as it may be said: a percentage kept as 100 (weeks closed before P11-B210, 4,999,999.99 of 5,000,000) although
 * its parts differ is 99.99, or 100.01 where lower is better.
 */
function said(kv: Based): Dec | null {
  const { value, unit, direction, numerator: part, denominator: total } = kv;
  if (value === null || unit !== 'PERCENT' || part === undefined || total === undefined) return value;
  if (direction === 'DOWN') return lessDec(total, part) && !lessDec('100', value) ? '100.01' : value;
  return lessDec(part, total) && !lessDec(value, '100') && isDecimalString(value) ? '99.99' : value;
}

/**
 * The value of a KPI on a tile or in a row: `formatTile`, but with its base a figure close to the target keeps its
 * decimals (99.97, not 100.0), and a gap that is there is never 0. The same rule as the phone (`tileValue`).
 */
export function formatValue(kv: Based, currency?: string): string {
  const value = said(kv);
  if (value === null || !isDecimalString(value)) return formatTile(value, kv.unit, currency);
  if (kv.numerator !== undefined && kv.denominator !== undefined && differs(kv.numerator, kv.denominator)) {
    if (kv.unit === 'PERCENT' && shorten(value, 1) === '100.0') return formatFull(value, kv.unit);
    const lost = /[1-9]/.test(value) && !/[1-9]/.test(shorten(value, kv.unit === 'DURATION' ? 0 : 1));
    if (lost && (kv.unit === 'COUNT' || kv.unit === 'DISTANCE')) return formatFull(value, kv.unit);
    if (lost && kv.unit === 'DURATION') return t('insights.fmt.underMinute');
  }
  return formatTile(value, kv.unit, currency);
}
/** `formatFull` of a value with its base, for screen readers and titles. */
export const formatFullValue = (kv: Based, currency?: string): string => formatFull(said(kv), kv.unit, currency);

export type ChangeTone = 'good' | 'bad' | 'neutral';
export interface ChangeView {
  /** "+3.2 pts" / "-25.0%"; null when the server sent no change (then the tile shows `previous` without an arrow). */
  text: string | null;
  arrow: 'up' | 'down' | null;
  /** Coloured by `direction`: UP is good when it went up, DOWN when it went down; NONE never colours. */
  tone: ChangeTone;
  /** "Before: 60.0%", when `previous` was sent. */
  previous: string | null;
}

/** The change to the period before (§8.2a): points for PERCENT, % for every other unit; the sign says up or down. */
export function changeView(kv: Pick<KpiValue, 'unit' | 'direction' | 'previous' | 'changePct' | 'changePoints'>, currency?: string): ChangeView {
  const raw = checked(kv.unit === 'PERCENT' ? kv.changePoints : kv.changePct, 'PERCENT');
  const previous = kv.previous === undefined ? null : t('insights.previous', { value: formatTile(kv.previous, kv.unit, currency) });
  if (raw === null) return { text: null, arrow: null, tone: 'neutral', previous };
  const short = shorten(raw, 1);
  const up = !short.startsWith('-') && short !== '0.0';
  const down = short.startsWith('-');
  const abs = groupDigits(short.replace(/^-/, ''), NUMBER_LOCALE);
  const signed = `${up ? '+' : down ? '-' : ''}${abs}`;
  const text = kv.unit === 'PERCENT' ? t('insights.fmt.points', { value: signed }) : t('insights.fmt.percent', { value: signed });
  const arrow = up ? 'up' : down ? 'down' : null;
  return { text, arrow, tone: toneOf(kv.direction, arrow), previous };
}

function toneOf(direction: KpiDirection, arrow: 'up' | 'down' | null): ChangeTone {
  if (!arrow || direction === 'NONE') return 'neutral';
  return (direction === 'UP') === (arrow === 'up') ? 'good' : 'bad';
}

const REASON_KEY = {
  NO_BASE: 'insights.noBase',
  RETENTION: 'insights.retention',
  BUILDING: 'insights.buildingValue',
  // v2.5 §2.8b: only people the caller can't see had a value; a target of a node with people the caller can't see
  SCOPE: 'insights.hiddenOnly',
  PARTIAL: 'insights.targetPartial',
} as const;

/**
 * Why a figure has no value, in words (never "0"): the missing parts of a score by the server's names (v2.3), else the
 * reason. A reason this web does not know yet says "not available" instead of breaking the page.
 */
export function reasonText(kv: Pick<KpiValue, 'reason' | 'missingComponents'>): string {
  const parts = kv.missingComponents?.map((c) => c.label).filter(Boolean) ?? [];
  if (parts.length) return t('insights.missingParts', { parts: formatList(parts) });
  const reason = kv.reason ?? 'NO_BASE';
  return t(Object.hasOwn(REASON_KEY, reason) ? REASON_KEY[reason as keyof typeof REASON_KEY] : 'insights.notAvailable');
}
