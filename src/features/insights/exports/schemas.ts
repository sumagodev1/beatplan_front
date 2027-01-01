/**
 * Phase 11 §6 / §13.B7b: export jobs, the download link and the export options (beatplan_back docs/openapi.json,
 * phase-11-back-b7b cc963de). Answers are loose: a field the server adds later does not break a page. The checks at the
 * end of this file make tsc fail when these schemas and the generated server types drift apart.
 */
import { z } from 'zod';
import { openCode } from '@/api/codes';
import type { components } from '@/api/generated/schema';
import type { CustomerQuery } from '@/features/orgcore/api';
import type { ReportRunRequest } from '../reports/schemas';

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
    /**
     * What the file is about: a list, a report by its code, a saved view by its id or a query of the builder (P11-B181).
     * The page shows `title`; a kind of source that comes later does not break the list.
     */
    source: z
      .object({ list: z.string().optional(), report: z.string().optional(), view: z.string().optional(), query: z.object({ dataset: z.string() }).loose().optional() })
      .loose(),
    filters: z.record(z.string(), z.unknown()),
    /** The filters to show, in the language of the job. */
    info: z.array(z.object({ label: z.string(), value: z.string() }).loose()),
    title: z.string(),
    format: openCode(EXPORT_FORMATS),
    locale: z.string(),
    status: openCode(EXPORT_STATUSES),
    /** Why a job failed, was cancelled or expired (also SCOPE_CHANGED on a job that runs a second time). */
    reason: z.string().nullable(),
    /**
     * Why a waiting or running job does not move: 'DATABASE_BUSY' — it goes on by itself. Any other value or none:
     * nothing is said (a value added later does not break the page).
     */
    waiting: z.string().nullable(),
    /** Rows written so far; READY and EXPIRED: the rows of the file. */
    rows: z.number().int(),
    /** All rows of the request; an estimate while `totalEstimated`. */
    totalRows: z.number().int(),
    totalEstimated: z.boolean(),
    orderApplied: openCode(['REQUESTED', 'DEFAULT']),
    sizeBytes: z.number().nullable(),
    fileName: z.string().nullable(),
    /** false: the list or report does not exist any more. */
    canRepeat: z.boolean(),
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
    /** Lists whose file can hold fewer records than the screen shows (P11-C84); left out when there is none. */
    narrower: z.array(z.string()).optional(),
    formats: z.array(z.object({ format: openCode(EXPORT_FORMATS), maxRows: z.number().int() }).loose()),
    /** Up to this many rows the screen uses its direct download (EXPORT_MAX_ROWS). */
    syncMaxRows: z.number().int(),
    maxWaiting: z.number().int(),
    keepDays: z.number().int(),
    /** The organization's export rows this month, with waiting and running jobs; limit null = no limit. */
    monthlyRows: z.object({ used: z.number().int(), limit: z.number().int().nullable() }).loose(),
  })
  .loose();
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

type Api = components['schemas'];
/** The customer list's filters a background export takes (strict on the server: nothing else). */
export type CustomerExportFilters = Api['CustomerExportFilters'];

/** POST /reports/exports for a list (strict on the server: nothing else). */
export interface ExportListRequest {
  source: { list: ExportList };
  /** Required in the generated type (the server defaults it to {}); the web always sends the filters in force. */
  filters: CustomerExportFilters;
  format: ExportFormat;
  locale?: Api['ExportCreateRequest']['locale'];
}
/** … for a report: its run request without paging, so the file holds what the screen shows (§6.1). */
export type ExportReportRequest = { source: { report: string }; format: ExportFormat } & Omit<ReportRunRequest, 'page' | 'pageSize'>;
/** … for a saved view exactly as it is stored: nothing else may be sent with it (P11-B181). */
export type ExportViewRequest = { source: { view: string }; format: ExportFormat };
/** … for a query of the builder as it is on screen. */
export type ExportQueryRequest = { source: { query: Record<string, unknown> }; format: ExportFormat };
export type ExportCreateRequest = ExportListRequest | ExportReportRequest | ExportViewRequest | ExportQueryRequest;
/** A file without its format: what a screen hands to the export dialog. */
export type ExportSubject = Omit<ExportReportRequest, 'format'> | Omit<ExportViewRequest, 'format'> | Omit<ExportQueryRequest, 'format'>;

// ---- Agreement with the generated server types (compile time) ----
/** Named keys of a type, without index signatures (the loose schemas add `[k: string]: unknown`). */
type Named<T> = keyof { [K in keyof T as string extends K ? never : K]: T[K] };
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Every answer the server may send parses (its type fits the schema's input) … */
type Accepts<S extends z.ZodType, T> = [T] extends [z.input<S>] ? true : false;
export type ExportContractChecks = [
  Assert<Accepts<typeof exportJobSchema, Api['ExportJob']>>,
  Assert<Accepts<typeof exportLinkSchema, Api['ExportDownload']>>,
  Assert<Accepts<typeof exportOptionsSchema, Api['ExportOptions']>>,
  // … and the schemas name exactly the server's fields.
  Assert<Same<Named<z.output<typeof exportJobSchema>>, keyof Api['ExportJob']>>,
  Assert<Same<Named<ExportLink>, keyof Api['ExportDownload']>>,
  Assert<Same<Named<z.output<typeof exportOptionsSchema>>, keyof Api['ExportOptions']>>,
  // What the web sends is what the server takes; formats and statuses are the server's.
  Assert<[ExportListRequest] extends [Api['ExportCreateRequest']] ? true : false>,
  Assert<Same<ExportFormat, Api['ExportCreateRequest']['format']>>,
  Assert<Same<ExportStatus, Api['ExportJob']['status']>>,
  Assert<Same<ExportList, Extract<Api['ExportSourceRef'], { list: unknown }>['list']>>,
  // The customer list's filters (its query without page, size and order) are all filters the export takes.
  Assert<Same<Exclude<keyof CustomerQuery, 'page' | 'pageSize' | 'sort' | keyof CustomerExportFilters>, never>>,
  Assert<[Omit<CustomerQuery, 'page' | 'pageSize' | 'sort'>] extends [CustomerExportFilters] ? true : false>,
];
