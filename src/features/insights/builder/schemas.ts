/**
 * Phase 11 §5, §8.2 (W5): the shapes of the report builder and of saved views, as beatplan_back src/contracts/builder.ts
 * (B8, be0da37); the contract test compares them with its `docs/openapi.json`.
 *
 * The lists the server can lengthen (field types, operators, functions, column kinds) are open codes (`openCode`): a
 * type this web does not know is shown as text and offers the operators the server names that this web can fill in.
 */
import { z } from 'zod';
import { openCode } from '@/api/codes';
import { reportResultSchema, type ReportRunRequest } from '../reports/schemas';
import { PERIOD_PRESETS } from '../types';

export const BUILDER_FIELD_TYPES = ['text', 'number', 'money', 'date', 'datetime', 'time', 'status', 'master', 'boolean', 'percent', 'duration', 'km', 'meters', 'user', 'node', 'customer'] as const;
export type BuilderFieldType = (typeof BUILDER_FIELD_TYPES)[number];
export const BUILDER_OPERATORS = ['eq', 'neq', 'in', 'notIn', 'contains', 'startsWith', 'gt', 'gte', 'lt', 'lte', 'between', 'isEmpty', 'isNotEmpty', 'lastDays', 'thisWeek', 'thisMonth'] as const;
export type BuilderOperator = (typeof BUILDER_OPERATORS)[number];
export const AGGREGATE_FNS = ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'] as const;
export type AggregateFn = (typeof AGGREGATE_FNS)[number];
export const GROUP_BUCKETS = ['DAY', 'WEEK', 'MONTH'] as const;
export type GroupBucket = (typeof GROUP_BUCKETS)[number];
export const CHART_KINDS = ['BAR', 'LINE', 'PIE'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const FIELD_SENSITIVITIES = ['NONE', 'CONTACT', 'LOCATION', 'RESTRICTED'] as const;

/**
 * §5.3: how much one question may hold. The server refuses more; the web only stops offering "add" there. No answer
 * names these limits, so they are the contract's figures, compared with the server's schema by the contract test.
 */
export const BUILDER_LIMITS = { columns: 40, filters: 20, groupBy: 3, aggregates: 10, rollups: 3, rollupFilters: 5, sort: 5, days: 366, chartSeries: 5, name: 120, values: 50 } as const;

const coded = z.object({ code: z.string(), label: z.string() });
export const builderFieldSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    type: openCode(BUILDER_FIELD_TYPES),
    operators: z.array(openCode(BUILDER_OPERATORS)),
    groupable: z.boolean(),
    aggregates: z.array(openCode(AGGREGATE_FNS)),
    aggregatable: z.boolean(),
    sortable: z.boolean(),
    sensitivity: openCode(FIELD_SENSITIVITIES),
    permission: z.string().nullable(),
    dateField: z.boolean(),
    values: z.array(coded.loose()).optional(),
    custom: z.boolean(),
  })
  .loose();
export type BuilderField = z.infer<typeof builderFieldSchema>;
export const builderRelationSchema = z.object({ key: z.string(), label: z.string(), dataset: z.string(), fields: z.array(builderFieldSchema) }).loose();
export type BuilderRelation = z.infer<typeof builderRelationSchema>;
const datasetHead = { key: z.string(), label: z.string(), kind: openCode(['CORE', 'RECORD']) };
export const datasetListSchema = z.object({ datasets: z.array(z.object(datasetHead).loose()) }).loose();
export type DatasetHead = z.infer<typeof datasetListSchema>['datasets'][number];
export const datasetSchema = z
  .object({
    ...datasetHead,
    fields: z.array(builderFieldSchema),
    dateFields: z.array(z.string()),
    defaultDateField: z.string().nullable(),
    defaultPeriod: z.enum(PERIOD_PRESETS).nullable().catch(null),
    relations: z.array(builderRelationSchema),
    ageing: z.boolean(),
  })
  .loose();
export type BuilderDataset = z.infer<typeof datasetSchema>;
export const valuesSchema = z.object({ values: z.array(z.object({ value: z.string(), label: z.string() }).loose()) }).loose();
export type BuilderValue = z.infer<typeof valuesSchema>['values'][number];

/* ───────────── the question (strict on the server: nothing else is sent) ───────────── */

export type FilterScalar = string | number | boolean;
export interface BuilderFilter {
  field: string;
  op: BuilderOperator;
  value?: FilterScalar | (string | number)[];
}
export interface ReportQuery {
  dataset: string;
  period?: { preset: (typeof PERIOD_PRESETS)[number] } | { from: string; to: string };
  dateField?: string;
  columns: { field: string; label?: string }[];
  filters: BuilderFilter[];
  groupBy: { field: string; bucket?: GroupBucket }[];
  aggregates: { fn: AggregateFn; field?: string; label?: string }[];
  rollups: { relation: string; fn: AggregateFn; field?: string; filters?: BuilderFilter[]; label?: string }[];
  sort: { by: string; dir: 'ASC' | 'DESC' }[];
  chart?: { kind: ChartKind; x: string; y: string[] };
}
export interface BuilderQueryRequest {
  query: ReportQuery;
  page: number;
  pageSize: 25 | 50 | 100;
}

/* ───────────── the answer ───────────── */

/** Read by the column's type (`resultCells.ts`); a cell of another shape is "—", never a broken page. */
const cells = z.record(z.string(), z.unknown());
export const resultColumnSchema = z.object({ key: z.string(), label: z.string(), type: openCode(BUILDER_FIELD_TYPES), kind: openCode(['FIELD', 'GROUP', 'AGGREGATE', 'ROLLUP']) }).loose();
export type ResultColumn = z.infer<typeof resultColumnSchema>;
export const queryResultSchema = z
  .object({
    columns: z.array(resultColumnSchema),
    rows: z.array(z.object({ cells, level: z.number().int().optional() }).loose()),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    totals: cells.nullable(),
    hiddenFields: z.array(z.string()),
    limited: z.boolean(),
    restricted: z.boolean(),
    period: z.object({ from: z.string(), to: z.string() }).loose().nullable(),
    chart: z
      .object({
        /** Which column each place of `y` is (server from P11-B197 on); without it the places are those of the question. */
        series: z.array(z.object({ key: z.string(), label: z.string() }).loose()).optional(),
        points: z.array(z.object({ x: z.unknown(), y: z.array(z.string().nullable()) }).loose()),
      })
      .loose()
      .nullable(),
  })
  .loose();
export type QueryResult = z.infer<typeof queryResultSchema>;

/* ───────────── saved views (§5.4) ───────────── */

export type StandardViewQuery = Pick<ReportRunRequest, 'columns' | 'sort'> & { filters: ReportRunRequest['filters'] };
export const savedViewSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    source: openCode(['STANDARD', 'BUILDER']),
    report: z.string().nullable(),
    /** Only `GET /reports/views/:id` gives it (null in a list); a value I may not read is `{ restricted }` or `{ hidden }`. */
    query: z.unknown(),
    withheld: z.boolean(),
    owner: z.object({ id: z.string().nullable(), name: z.string() }).loose(),
    mine: z.boolean(),
    visibility: openCode(['PRIVATE', 'SHARED']),
    roleIds: z.array(z.string()),
    system: z.boolean(),
    canEdit: z.boolean(),
    canShare: z.boolean(),
    version: z.number().int(),
    updatedAt: z.string(),
  })
  .loose();
export type SavedView = z.infer<typeof savedViewSchema>;
export const savedViewListSchema = z.object({ views: z.array(savedViewSchema) }).loose();
/** The roles a view may be shared with (P11-B201): id and name of the active ones, for a holder of `report.view.share`. */
export const shareRolesSchema = z.object({ roles: z.array(z.object({ id: z.string(), name: z.string() }).loose()) }).loose();
export type ShareRole = z.infer<typeof shareRolesSchema>['roles'][number];
export const savedViewCopiedSchema = z.object({ view: savedViewSchema, dropped: z.array(z.string()) }).loose();
export type SavedViewCopied = z.infer<typeof savedViewCopiedSchema>;
export const savedViewDeletedSchema = z.object({ id: z.string(), deleted: z.literal(true) }).loose();
export const savedViewResultSchema = z
  .object({
    view: z.object({ id: z.string(), name: z.string(), source: openCode(['STANDARD', 'BUILDER']), report: z.string().nullable() }).loose(),
    builder: queryResultSchema.nullable(),
    report: reportResultSchema.nullable(),
    restricted: z.boolean(),
  })
  .loose();
export type SavedViewResult = z.infer<typeof savedViewResultSchema>;

export interface ViewShare {
  visibility: 'PRIVATE' | 'SHARED';
  /** SHARED with none: everybody who may open reports. */
  roleIds: string[];
}
export type SavedViewWrite = { source: 'BUILDER'; name: string; query: ReportQuery } | { source: 'STANDARD'; name: string; report: string; query: StandardViewQuery };
export interface SavedViewCreate {
  view: SavedViewWrite;
  share?: ViewShare;
}
export interface SavedViewUpdate {
  version: number;
  name?: string;
  query?: ReportQuery | StandardViewQuery;
  share?: ViewShare;
}
