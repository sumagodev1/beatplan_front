/**
 * Phase 11 §2.2a (v2.1): how a figure is written on a tile, per unit, from the server's decimal string only.
 *
 * | Unit               | Tile                                             | Example                    |
 * | PERCENT, DISTANCE  | always 1 decimal                                 | "100.00" → 100.0%          |
 * | COUNT, base        | 1 decimal, a final ".0" left out                 | "19.00" → 19; "4.50" → 4.5 |
 * | DURATION           | whole minutes, then hours and minutes            | "105.00" → 1 h 45 min      |
 * | CURRENCY           | not shortened: 2 decimals, currency format       | "2400.75" → ₹2,400.75      |
 *
 * `previous`, `changePct`, `changePoints`, `current` and `trend` follow the same rule (the two changes as PERCENT).
 * Tables, reports, exports and screen-reader text use the unshortened value (`formatFull`).
 */
import { t } from '@/i18n';
import { dropZeroDecimal, groupDigits, minutesParts, shorten } from './decimal';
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
  const text = hours > 0n ? (minutes > 0n ? t('insights.fmt.hoursMinutes', { h: String(hours), m: String(minutes) }) : t('insights.fmt.hours', { h: String(hours) })) : t('insights.fmt.minutes', { m: String(minutes) });
  return negative && (hours > 0n || minutes > 0n) ? `-${text}` : text;
}

/** A figure on a tile (§2.2a). `null` → "—" (the reason is said beside it, never 0). */
/** `currency` is the answer's (`KpiValues.currency`); without it a money figure is written without a symbol. */
export function formatTile(value: Dec | null | undefined, unit: KpiUnit, currency?: string): string {
  if (value === null || value === undefined) return '—';
  switch (unit) {
    case 'PERCENT':
      return t('insights.fmt.percent', { value: groupDigits(shorten(value, 1), NUMBER_LOCALE) });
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
export function formatFull(value: Dec | null | undefined, unit: KpiUnit, currency?: string): string {
  if (value === null || value === undefined) return '—';
  if (unit === 'CURRENCY') return formatTile(value, unit, currency);
  const grouped = groupDigits(value, NUMBER_LOCALE);
  if (unit === 'PERCENT') return t('insights.fmt.percent', { value: grouped });
  if (unit === 'DISTANCE') return t('insights.fmt.km', { value: grouped });
  if (unit === 'DURATION') return t('insights.fmt.minutesExact', { m: grouped });
  return grouped;
}

/** "12 of 19": numerator and denominator by the COUNT rule. */
export function formatBase(numerator: Dec | undefined, denominator: Dec | undefined): string | null {
  if (numerator === undefined || denominator === undefined) return null;
  return t('insights.base', { part: formatTile(numerator, 'COUNT'), total: formatTile(denominator, 'COUNT') });
}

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
  const raw = kv.unit === 'PERCENT' ? kv.changePoints : kv.changePct;
  const previous = kv.previous === undefined ? null : t('insights.previous', { value: formatTile(kv.previous, kv.unit, currency) });
  if (raw === null || raw === undefined) return { text: null, arrow: null, tone: 'neutral', previous };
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
