/**
 * Standard response envelope (BUILD_GUIDE Part H.1):
 *   success: { success: true,  data, meta: { requestId, timestamp }, pagination? }
 *   failure: { success: false, error: { code, message, details, retryable }, meta: { requestId } }
 */
import { z } from 'zod';

export const metaSchema = z
  .object({
    requestId: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .loose();

export const paginationSchema = z.object({
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  /** Page-numbered admin lists (PHASE2_CONTRACT §4) also send page, pageSize and total. */
  page: z.number().int().optional(),
  pageSize: z.number().int().optional(),
  total: z.number().int().optional(),
});

export const errorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
  retryable: z.boolean().optional(),
});

export const successEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
  meta: metaSchema.optional(),
  pagination: paginationSchema.optional(),
});

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: errorBodySchema,
  meta: metaSchema.optional(),
});

export const envelopeSchema = z.discriminatedUnion('success', [successEnvelopeSchema, errorEnvelopeSchema]);

export type ApiMeta = z.infer<typeof metaSchema>;
export type Pagination = z.infer<typeof paginationSchema>;
export type ApiErrorBody = z.infer<typeof errorBodySchema>;

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: ApiMeta;
  pagination?: Pagination;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  meta?: ApiMeta;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

/** A page of results from a cursor-paginated list endpoint. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

/** Envelope builders — used by the mock adapter and tests so both speak the real contract. */
export function ok<T>(data: T, meta: ApiMeta = {}, pagination?: Pagination): ApiSuccess<T> {
  return { success: true, data, meta: { timestamp: new Date().toISOString(), ...meta }, ...(pagination && { pagination }) };
}

export function fail(code: string, message: string, opts: { details?: unknown; retryable?: boolean; requestId?: string } = {}): ApiFailure {
  return {
    success: false,
    error: { code, message, ...(opts.details !== undefined && { details: opts.details }), retryable: opts.retryable ?? false },
    meta: opts.requestId ? { requestId: opts.requestId } : {},
  };
}
