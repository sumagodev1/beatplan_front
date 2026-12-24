/**
 * Phase 11 §13.B0 (server src/common/date-range.ts) for the in-browser mock: every date (`YYYY-MM-DD`), date-time (ISO
 * with offset) and month (`YYYY-MM`) of a request body or query needs a year in the configured range, else 400
 * VALIDATION_FAILED `details: [{ path, message: "Expected a year from 1900 to 2199" }]` — the same answer, the same
 * paths (`date`, `profile.joiningDate`, `items.0.date`, query `from`). Five-digit years are no date at all and keep the
 * handlers' own message.
 *
 * Left to the handlers, as on the server:
 * - form answers (`values` of a submission, `data` of a record, `customData`): engine codes MIN / MAX, only for new or
 *   changed answers; the form schema itself (`schema`) is no request date;
 * - update fields that may hold an old stored value (holiday `PATCH date`, employee `PATCH profile.joiningDate`, task
 *   `PATCH dueAt`, expense draft `PUT` `periodFrom` / `periodTo` / `items.N.date`): sent back unchanged they pass, a
 *   changed value gets the same error (`assertChangedYear`);
 * - free text (`q`, `search`, `reason`, `comment`, …) is never a date.
 */
import { ApiError } from './errors';

/** The server's default range (config DATE_MIN_YEAR / DATE_MAX_YEAR); the mock has no configuration of its own. */
export const MOCK_YEAR_RANGE = { minYear: 1900, maxYear: 2199 } as const;

const DATE = /^(\d{4})-\d{2}-\d{2}$/;
const DATE_TIME = /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const yearOf = (v: string): number | null => {
  const m = DATE.exec(v) ?? DATE_TIME.exec(v) ?? MONTH.exec(v);
  return m ? Number(m[1]) : null;
};

export const yearRangeMessage = () => `Expected a year from ${MOCK_YEAR_RANGE.minYear} to ${MOCK_YEAR_RANGE.maxYear}`;

/** True when the value is a date / date-time / month whose year is outside the range. */
export function outOfYearRange(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const y = yearOf(v);
  return y !== null && (y < MOCK_YEAR_RANGE.minYear || y > MOCK_YEAR_RANGE.maxYear);
}

/** Keys whose values are never request dates (free text, form answers and schemas, handled elsewhere). */
const SKIP_KEYS = new Set(['q', 'search', 'reason', 'comment', 'note', 'notes', 'remark', 'description', 'labels', 'message', 'values', 'data', 'customData', 'schema', 'csv']);

/** Update fields that may hold an old stored value: checked by the handler against the stored value. */
const STORED: { method: string; path: RegExp; fields: RegExp }[] = [
  { method: 'PATCH', path: /\/holidays\/[^/]+$/, fields: /^date$/ },
  { method: 'PATCH', path: /\/employees\/[^/]+$/, fields: /^profile\.joiningDate$/ },
  { method: 'PATCH', path: /\/tasks\/[^/]+$/, fields: /^dueAt$/ },
  { method: 'PUT', path: /\/expenses\/claims\/[^/]+$/, fields: /^(periodFrom|periodTo|items\.\d+\.date)$/ },
];

function walk(v: unknown, path: string, out: { path: string; message: string }[], skip: (p: string) => boolean) {
  if (typeof v === 'string') {
    if (path && !skip(path) && outOfYearRange(v)) out.push({ path, message: yearRangeMessage() });
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => walk(x, path ? `${path}.${i}` : String(i), out, skip));
    return;
  }
  if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!SKIP_KEYS.has(k)) walk(x, path ? `${path}.${k}` : k, out, skip);
}

/** The request's out-of-range dates as the server's field issues (empty when there are none). */
export function yearRangeIssues(method: string, path: string, query: URLSearchParams, body: unknown): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  for (const [k, v] of query) if (!SKIP_KEYS.has(k) && outOfYearRange(v) && !out.some((o) => o.path === k)) out.push({ path: k, message: yearRangeMessage() });
  const stored = STORED.filter((s) => s.method === method && s.path.test(path));
  walk(body, '', out, (p) => stored.some((s) => s.fields.test(p)));
  return out;
}

export const yearRangeError = (details: { path: string; message: string }[]) => new ApiError({ code: 'VALIDATION_FAILED', message: 'Request validation failed', status: 400, details });

/**
 * A stored-value update field (server `assertChangedDatesInRange`): the stored value sent back unchanged passes; a
 * changed value outside the range is refused at its path.
 */
export function assertChangedYear(fields: { path: string; next: unknown; stored: string | null | undefined }[]): void {
  const same = (next: string, stored: string | null | undefined) => stored != null && (stored === next || (Date.parse(stored) === Date.parse(next) && !Number.isNaN(Date.parse(next))));
  const details = fields.filter((f) => typeof f.next === 'string' && outOfYearRange(f.next) && !same(f.next, f.stored)).map((f) => ({ path: f.path, message: yearRangeMessage() }));
  if (details.length) throw yearRangeError(details);
}
