/**
 * Phase 10 review: a date or date-time the person left unfinished (year 0020 still being typed, a cleared segment) is
 * kept as this invalid value — never saved as empty or as the old value without the person seeing it. The engine and
 * the server refuse it (TYPE), so the field shows its normal error; the input still shows what was typed.
 */
import { UNFINISHED_PREFIX } from '@/lib/dateEntry';

export { UNFINISHED_PREFIX };
export const unfinished = (text: string) => `${UNFINISHED_PREFIX}${text}`;
export const unfinishedText = (v: unknown): string | null => (typeof v === 'string' && v.startsWith(UNFINISHED_PREFIX) ? v.slice(UNFINISHED_PREFIX.length) : null);

/** Paths (`a`, `rows.0.b`) of the values that hold an unfinished date. */
export function unfinishedPaths(values: unknown, prefix = ''): string[] {
  if (unfinishedText(values) !== null) return [prefix];
  if (!values || typeof values !== 'object') return [];
  return Object.entries(values as Record<string, unknown>).flatMap(([k, v]) => unfinishedPaths(v, prefix ? `${prefix}.${k}` : k));
}
