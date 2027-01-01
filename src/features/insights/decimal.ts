/**
 * Phase 11 §2.2a (v2.1): the server sends every figure as an exact decimal string with 2 decimals ("63.15", "-0.05").
 * A tile shortens THAT STRING, digit by digit, half away from zero — the value never becomes a binary number (no
 * Number(), parseFloat, toFixed, Math.round, and no Intl.NumberFormat on a number made from it). The phone has the same
 * function and the same test table (beatplan_mobileapp src/core/insights/decimal.ts).
 */

/** A decimal string as the server sends it, or a shortened one: optional minus, digits, optional fraction. */
const DEC = /^(-?)(\d+)(?:\.(\d+))?$/;

export function isDecimalString(value: string): boolean {
  return DEC.test(value);
}

/**
 * Shorten a decimal string to 0 or 1 decimals: drop the sign, drop the digits after the wanted decimal, add 1 to the
 * last kept digit when the first dropped digit is 5 or more (with carry), and put the sign back only when a digit other
 * than 0 is left ("-0.04" → "0.0", never "-0.0").
 */
export function shorten(value: string, decimals: 0 | 1): string {
  const m = DEC.exec(value.trim());
  if (!m) throw new Error(`Not a decimal string: ${value}`);
  const [, sign, int, frac = ''] = m;
  const padded = frac.padEnd(decimals + 1, '0');
  const kept = (int + padded.slice(0, decimals)).split('').map((d) => d.charCodeAt(0) - 48);
  if (padded.charCodeAt(decimals) - 48 >= 5) {
    let i = kept.length - 1;
    while (i >= 0) {
      if (kept[i] < 9) {
        kept[i] += 1;
        break;
      }
      kept[i] = 0;
      i -= 1;
    }
    if (i < 0) kept.unshift(1);
  }
  const digits = kept.join('');
  const intPart = (decimals ? digits.slice(0, -1) : digits).replace(/^0+(?=\d)/, '');
  const out = decimals ? `${intPart}.${digits.slice(-1)}` : intPart;
  return sign && /[1-9]/.test(digits) ? `-${out}` : out;
}

/** a < b for two decimal strings, digit by digit (the phone has the same); false when one of them is not a decimal string. */
export function lessDec(a: string, b: string): boolean {
  const [x, y] = [DEC.exec(a), DEC.exec(b)];
  if (!x || !y) return false;
  const n = Math.max(x[3]?.length ?? 0, y[3]?.length ?? 0);
  const whole = (m: RegExpExecArray) => BigInt(`${m[1]}${m[2]}${(m[3] ?? '').padEnd(n, '0')}`);
  return whole(x) < whole(y);
}

/** "19.0" → "19", "4.5" stays: the COUNT rule (a final ".0" is left out). */
export function dropZeroDecimal(value: string): string {
  return value.endsWith('.0') ? value.slice(0, -2) : value;
}

/** "23.00" → "23", "4.50" stays: a count in a table, where the server writes every figure with two decimals. */
export function wholeWhenWhole(value: string): string {
  return value.replace(/\.0+$/, '');
}

/** Group separator, decimal mark and the group sizes of a locale, read from Intl on a template (never on a figure). */
export interface Grouping {
  group: string;
  decimal: string;
  minus: string;
  /** Size of the last group before the decimal mark (3), and of the groups before it (3, or 2 in en-IN). */
  primary: number;
  secondary: number;
}

const groupingCache = new Map<string, Grouping>();
export function groupingOf(locale: string): Grouping {
  const hit = groupingCache.get(locale);
  if (hit) return hit;
  const parts = new Intl.NumberFormat(locale, { useGrouping: true, minimumFractionDigits: 1 }).formatToParts(-123456789.5);
  const ints = parts.filter((p) => p.type === 'integer').map((p) => p.value);
  const g: Grouping = {
    group: parts.find((p) => p.type === 'group')?.value ?? ',',
    decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
    minus: parts.find((p) => p.type === 'minusSign')?.value ?? '-',
    primary: ints.length > 1 ? ints[ints.length - 1].length : 3,
    secondary: ints.length > 2 ? ints[ints.length - 2].length : 3,
  };
  groupingCache.set(locale, g);
  return g;
}

/** Put the locale's separators into the digits of a decimal string ("1234567.5" → "12,34,567.5" in en-IN). */
export function groupDigits(value: string, locale: string): string {
  const m = DEC.exec(value);
  if (!m) throw new Error(`Not a decimal string: ${value}`);
  const [, sign, int, frac] = m;
  const g = groupingOf(locale);
  let rest = int;
  const chunks: string[] = [];
  if (rest.length > g.primary) {
    chunks.unshift(rest.slice(-g.primary));
    rest = rest.slice(0, -g.primary);
    while (rest.length > g.secondary) {
      chunks.unshift(rest.slice(-g.secondary));
      rest = rest.slice(0, -g.secondary);
    }
  }
  chunks.unshift(rest);
  return `${sign ? g.minus : ''}${chunks.join(g.group)}${frac !== undefined ? `${g.decimal}${frac}` : ''}`;
}

/** Whole minutes of a decimal string (0 decimals, half away from zero) as hours and minutes, with integer arithmetic. */
export function minutesParts(value: string): { negative: boolean; hours: bigint; minutes: bigint } {
  const whole = shorten(value, 0);
  const negative = whole.startsWith('-');
  const total = BigInt(negative ? whole.slice(1) : whole);
  return { negative, hours: total / 60n, minutes: total % 60n };
}
