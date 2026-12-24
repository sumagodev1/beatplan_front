/**
 * Dates typed by keyboard (Phase 10 review, P10-W49). Chromium reports a year typed by keyboard as 0002, 0020, 0202,
 * then 2027, and a cleared segment as '' with `validity.badInput`. Only two kinds of control hold the typed text: the
 * form renderer's date / date-time fields (src/features/forms/TypedDateInput.tsx) and the URL-backed read filters
 * (src/components/ui/UrlDateFilter.tsx). Every other date field is the plain shared Input.
 */

/** A date / datetime-local / month text with an exactly 4-digit year of 1000 or later. '' is not complete. */
export function completeDateText(v: string): boolean {
  const m = /^(\d{4})-\d{2}(?!\d)/.exec(v);
  return Boolean(m) && Number(m![1]) >= 1000;
}

/**
 * The form renderer's marker of a date left unfinished (src/features/forms/unfinished.ts); never sent. It starts with a
 * private-use character, so no text a person types ("unfinished: work") is ever taken for it.
 */
export const UNFINISHED_PREFIX = '\uE000unfinished:';

/** True when a request body holds the form renderer's unfinished-date marker anywhere (objects and arrays). */
export function holdsUnfinishedMarker(body: unknown, depth = 0): boolean {
  if (depth > 32 || body === null || body === undefined) return false;
  if (typeof body === 'string') return body.startsWith(UNFINISHED_PREFIX);
  if (typeof body !== 'object') return false;
  if ((typeof Blob !== 'undefined' && body instanceof Blob) || (typeof FormData !== 'undefined' && body instanceof FormData)) return false;
  return (Array.isArray(body) ? body : Object.values(body as Record<string, unknown>)).some((v) => holdsUnfinishedMarker(v, depth + 1));
}

/** A date (or month) read from the address: an unfinished one (year 0002, 20270) counts as not set. */
export const usableDate = (v: string | null | undefined): string => (v && completeDateText(v) ? v : '');
