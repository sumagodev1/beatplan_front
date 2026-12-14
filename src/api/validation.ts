/** Zod helpers shared by the API layer and (later) forms. */
import { z, type ZodType } from 'zod';
import { ApiError } from './errors';
import { paginationSchema } from './envelope';

/** Field path → first message, the shape our inline form errors use. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.map(String).join('.') : '_';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Parse or throw an ApiError(VALIDATION_FAILED) carrying `details.fields`. */
export function parseOrThrow<T>(schema: ZodType<T>, value: unknown, message = 'Validation failed'): T {
  const res = schema.safeParse(value);
  if (res.success) return res.data;
  throw new ApiError({ code: 'VALIDATION_FAILED', message, status: 0, details: { fields: zodFieldErrors(res.error), issues: res.error.issues } });
}

/** Parse without throwing; returns field errors for form display. */
export function validate<T>(schema: ZodType<T>, value: unknown): { ok: true; data: T } | { ok: false; errors: Record<string, string> } {
  const res = schema.safeParse(value);
  return res.success ? { ok: true, data: res.data } : { ok: false, errors: zodFieldErrors(res.error) };
}

/** Schema for a cursor page `{ items, nextCursor, hasMore }`. */
export function pageSchema<T extends ZodType>(item: T) {
  return z.object({ items: z.array(item) }).extend(paginationSchema.shape);
}

/** Common reusable field schemas. */
export const schemas = {
  id: z.string().min(1),
  isoDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  isoDateTime: z.iso.datetime({ offset: true }),
  mobileIN: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
  email: z.email('Enter a valid email'),
  orgCode: z.string().regex(/^[A-Z0-9]{3,12}$/, 'Organization code is 3–12 letters or digits'),
};
