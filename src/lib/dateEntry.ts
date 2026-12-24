/**
 * Phase 10 review: dates typed by keyboard. Chromium reports a year typed by keyboard as 0002, 0020, 0202, then 2027,
 * and a cleared segment as '' (`validity.badInput`). The shared date input (src/components/ui/Form.tsx) hands the
 * screen exactly what the field shows; this module is the one place that says what is "unfinished" and the guard the
 * API client applies (src/api/http.ts): a write that carries an unfinished date, or that is sent while a date field on
 * screen is unfinished, is refused in the browser; a read drops such a date (the filter counts as not set).
 */

/** A date / datetime-local / month text with a 4-digit year of 1000 or later. '' is not complete. */
export function completeDateText(v: string): boolean {
  const m = /^(\d{4})-\d{2}/.exec(v);
  return Boolean(m) && Number(m![1]) >= 1000;
}

/**
 * A full date (optionally with a time) whose year is not a 4-digit year of 1000 or later: what a year still being typed
 * leaves (0002-12-24, 0027-12-30T10:00, 20270-12-30). Codes and other text never match (a day and month are needed).
 */
const BAD_DATE = /^(\d{1,3}|0\d{3}|\d{5,})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
export const isUnfinishedDate = (v: unknown): boolean => typeof v === 'string' && (BAD_DATE.test(v) || v.startsWith(UNFINISHED_PREFIX));

/** The form renderer's marker of a date left unfinished (src/features/forms/unfinished.ts); never sent. */
export const UNFINISHED_PREFIX = 'unfinished:';

/** First unfinished date anywhere in a request body (objects and arrays; files and blobs are not looked into). */
export function unfinishedDateIn(body: unknown, depth = 0): string | null {
  if (depth > 32 || body === null || body === undefined) return null;
  if (typeof body === 'string') return isUnfinishedDate(body) ? body : null;
  if (typeof body !== 'object') return null;
  if ((typeof Blob !== 'undefined' && body instanceof Blob) || (typeof FormData !== 'undefined' && body instanceof FormData)) return null;
  for (const v of Array.isArray(body) ? body : Object.values(body as Record<string, unknown>)) {
    const hit = unfinishedDateIn(v, depth + 1);
    if (hit !== null) return hit;
  }
  return null;
}

/* Date fields on screen that the person left unfinished (a year below 1000, a half-cleared field). */
const open = new Set<symbol>();
export function setDateFieldUnfinished(id: symbol, unfinished: boolean) {
  if (unfinished) open.add(id);
  else open.delete(id);
}
export const anyDateFieldUnfinished = () => open.size > 0;
