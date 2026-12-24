/**
 * Phase 11 §6 / §13.B7b: export jobs, the download link and the export options, as fixed in the contract. Until B7b's
 * OpenAPI is generated these follow its text. Answers are loose: a field the server adds later does not break a page.
 */
import { z } from 'zod';

export const EXPORT_FORMATS = ['CSV', 'XLSX', 'PDF'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'READY', 'EXPIRED', 'FAILED', 'CANCELLED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];
/** The lists that can be exported in the background (§13.B7b: customers first; reports, views, queries later). */
export type ExportList = 'CUSTOMERS';

const iso = z.string();
export const exportJobSchema = z
  .object({
    id: z.string(),
    source: z.object({ list: z.string() }).loose(),
    filters: z.record(z.string(), z.unknown()).optional(),
    /** The filters to show, in the language of the job. */
    info: z.array(z.object({ label: z.string(), value: z.string() }).loose()).default([]),
    title: z.string(),
    format: z.enum(EXPORT_FORMATS),
    locale: z.string().optional(),
    status: z.enum(EXPORT_STATUSES),
    /** Why a job failed, was cancelled or expired (also SCOPE_CHANGED on a job that runs a second time). */
    reason: z.string().nullable(),
    /**
     * Why a waiting or running job does not move (asked of the server after §13.B7b): 'DATABASE_BUSY' — it goes on by
     * itself. Any other value or none: nothing is said.
     */
    waiting: z.string().nullable().optional(),
    /** Rows written so far; READY and EXPIRED: the rows of the file. */
    rows: z.number().int().nullable(),
    totalRows: z.number().int().nullable(),
    totalEstimated: z.boolean(),
    orderApplied: z.enum(['REQUESTED', 'DEFAULT']),
    sizeBytes: z.number().nullable(),
    fileName: z.string().nullable(),
    /** false: the list or report does not exist any more. */
    canRepeat: z.boolean().default(true),
    createdAt: iso,
    startedAt: iso.nullable(),
    finishedAt: iso.nullable(),
    expiresAt: iso.nullable(),
  })
  .loose();
export type ExportJob = z.infer<typeof exportJobSchema>;

export const exportLinkSchema = z.object({ url: z.string(), expiresAt: iso, fileName: z.string() }).loose();
export type ExportLink = z.infer<typeof exportLinkSchema>;

export const exportOptionsSchema = z
  .object({
    /** false: exports (`data_export`) are not in the plan. */
    available: z.boolean(),
    lists: z.array(z.string()),
    formats: z.array(z.object({ format: z.enum(EXPORT_FORMATS), maxRows: z.number().int() }).loose()),
    /** Up to this many rows the screen uses its direct download (EXPORT_MAX_ROWS). */
    syncMaxRows: z.number().int(),
    maxWaiting: z.number().int(),
    keepDays: z.number().int(),
    /** The organization's export rows this month, with waiting and running jobs; limit null = no limit. */
    monthlyRows: z.object({ used: z.number().int(), limit: z.number().int().nullable() }).loose(),
  })
  .loose();
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

/** POST /reports/exports (strict on the server: nothing else). */
export interface ExportCreateRequest {
  source: { list: ExportList };
  filters?: Record<string, string>;
  format: Exclude<ExportFormat, 'PDF'>;
  locale?: string;
}
