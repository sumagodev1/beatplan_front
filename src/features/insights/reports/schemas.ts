/**
 * Phase 11 §4, §8.2, §13.B6a (W5): the shapes of the standard reports, read with zod. They follow
 * `src/contracts/insights.ts` §Standard reports of beatplan_back phase-11-back-b6a (b62814c); the contract test compares
 * them with its `docs/openapi.json`.
 *
 * Room for §4.2a (v2.7, with B6b): `helpText` on a column, `single` on a SELECT filter, `changedSinceClosure` on a row and
 * on the totals, `tilesIgnore` in the answer, `groupKey` in the request and `detail` (the columns behind a group) in the
 * definition, the column type CUSTOMER and the picker BEAT. A column type, picker or cell this web does not know never
 * breaks the screen: it is read as text (columns), left out (pickers) or shown as "—" (cells).
 */
import { z } from 'zod';
import { kpiValueSchema } from '../answerSchemas';
import { PERIOD_PRESETS, type Period } from '../types';

/** The column types of B6a, those §4.2a adds and those of B6c (a node; a node or a person); any other is shown as text. */
export const REPORT_COLUMN_TYPES = ['TEXT', 'COUNT', 'NUMBER', 'MONEY', 'PERCENT', 'DISTANCE', 'DURATION', 'DATE', 'DATETIME', 'BOOLEAN', 'LABEL', 'LABELS', 'PERSON', 'CUSTOMER', 'METERS', 'NODE', 'SUBJECT'] as const;
export type ReportColumnType = (typeof REPORT_COLUMN_TYPES)[number];
const isColumnType = (v: string): v is ReportColumnType => (REPORT_COLUMN_TYPES as readonly string[]).includes(v);
/** `type` as sent; `kind` = how this web shows it (TEXT for a type it does not know). */
const columnTypeSchema = z.string();
export const columnKind = (type: string): ReportColumnType => (isColumnType(type) ? type : 'TEXT');

/** Why a cell or total is empty although the work may exist (B6a); an empty cell without a reason has nothing. */
export const NO_CELL_REASONS = ['SCOPE', 'BUILDING', 'RETENTION', 'NO_BASE', 'WHOLE_MONTHS', 'PARTIAL', 'NOT_OPEN'] as const;
export type NoCellReason = (typeof NO_CELL_REASONS)[number];
/** A reason this web does not know is kept as a string and said in general words. */
const reasonsSchema = z.record(z.string(), z.string()).optional().catch(undefined);

export const HIDDEN_WHY = ['LEFT', 'NOT_VISIBLE'] as const;
export type HiddenWhy = (typeof HIDDEN_WHY)[number];

const codedSchema = z.object({ code: z.string(), label: z.string() });
const personSchema = z.object({ id: z.string(), code: z.string().nullable(), name: z.string(), node: z.string().nullable(), inactive: z.literal(true).optional() });
/** §4.2a no. 5: `{ id, code, name }` of a customer. */
const customerCellSchema = z.object({ id: z.string(), code: z.string().nullable().optional(), name: z.string() });
/** §13.B6c: a place of a tree with its level; `inactive`: it was removed. */
const nodeSchema = z.object({ id: z.string(), code: z.string(), name: z.string(), level: z.object({ code: z.string(), label: z.string() }).loose(), inactive: z.literal(true).optional() });
/** §13.B6c (RPT-23): a node or a person with a target; another kind is kept and shown by its name. */
const subjectSchema = z.object({ kind: z.string(), id: z.string(), code: z.string().nullable(), name: z.string(), inactive: z.literal(true).optional() });
/**
 * A cell: string (numbers are decimal strings), boolean, null, one or several coded values, a person or (§4.2a) a
 * customer. Anything else is kept as `unknown` and shown as "—" instead of failing the whole answer.
 */
export const reportCellSchema = z.unknown();
/** Read by `cellView` with the schemas below, by the column's type. */
export type ReportCell = unknown;
export const personCellSchema = personSchema.loose();
export const customerCellOfSchema = customerCellSchema.loose();
export const codedCellSchema = codedSchema.loose();
export const nodeCellSchema = nodeSchema.loose();
export const subjectCellSchema = subjectSchema.loose();
/** §4.2d: metres; `over` — the real distance is more than `value` (the organization's limit for people without exact places). */
export const metersCellSchema = z.object({ value: z.string(), over: z.boolean().optional() }).loose();
export type PersonCell = z.infer<typeof personSchema>;
export type CustomerCell = z.infer<typeof customerCellSchema>;
export type CodedCell = z.infer<typeof codedSchema>;

export const reportColumnSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    type: columnTypeSchema,
    sortable: z.boolean(),
    total: z.boolean(),
    /** §4.2a no. 11 (with B6b): help at the column head; null or missing = none. */
    helpText: z.string().nullish().catch(null),
  })
  .loose();
export type ReportColumn = z.infer<typeof reportColumnSchema>;

export const reportFilterFieldSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    /** SELECT, NUMBER or BOOLEAN; another kind is not offered by this web (left out). */
    kind: z.string(),
    options: z.array(z.object({ value: z.string(), label: z.string() }).loose()).optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    /** §4.2a no. 8: a SELECT with one choice; more than one answers 400 OUT_OF_RANGE { max: 1 }. */
    single: z.boolean().optional().catch(undefined),
  })
  .loose();
export type ReportFilterField = z.infer<typeof reportFilterFieldSchema>;

const headShape = { code: z.string(), title: z.string(), description: z.string().nullable(), group: z.object({ code: z.string(), label: z.string() }).loose() };

export const reportListSchema = z
  .object({
    reports: z.array(z.object(headShape).loose()),
    /** Shared and system views (B8); empty until then. */
    views: z.array(z.object({ id: z.string(), name: z.string(), report: z.string().nullable() }).loose()),
  })
  .loose();
export type ReportList = z.infer<typeof reportListSchema>;
export type ReportHead = ReportList['reports'][number];

const presetSchema = z.enum(PERIOD_PRESETS);
export const reportDefinitionSchema = z
  .object({
    ...headShape,
    columns: z.array(reportColumnSchema),
    defaultColumns: z.array(z.string()),
    hiddenFields: z.array(z.string()),
    defaultSort: z.object({ key: z.string(), dir: z.enum(['ASC', 'DESC']) }),
    defaultPeriod: presetSchema,
    /** The longest period on the page (`filters.period`); a longer one answers 400 OUT_OF_RANGE { maxDays, fileMaxDays }. */
    maxDays: z.number().int(),
    /** The longest period of a file (B6a 828bb09); larger than `maxDays` where a file is made in parts (RPT-05). */
    fileMaxDays: z.number().int(),
    /** Filter kinds of the common pickers; kinds this web does not know are left out. */
    pickers: z.array(z.string()),
    includeInactive: z.boolean(),
    filters: z.array(reportFilterFieldSchema),
    pageSizes: z.array(z.number().int()),
    /** What a row is: a person, a customer, a group or a record. */
    subject: z.string().optional(),
    /**
     * P11-C84: may my file hold fewer records than the screen? Absent: by my permissions there is no file of this report.
     */
    exportNarrower: z.boolean().optional(),
    /** §4.2a no. 9 (B6b): the rows behind a row (a run with `groupKey`) have these columns; null: there are none. */
    detail: z
      .object({
        columns: z.array(reportColumnSchema),
        defaultColumns: z.array(z.string()),
        defaultSort: z.object({ key: z.string(), dir: z.enum(['ASC', 'DESC']) }),
        hiddenFields: z.array(z.string()),
      })
      .loose()
      .nullish(),
  })
  .loose();
export type ReportDefinition = z.infer<typeof reportDefinitionSchema>;

export type ReportFilterValue = boolean | number | string | string[];
/** POST /reports/:code/run. Strict on the server: send nothing else. */
export interface ReportRunRequest {
  filters: { period?: Period; nodeId?: string; territoryNodeId?: string; teamId?: string; userId?: string; customerId?: string; beatId?: string; includeInactive?: boolean } & Record<
    string,
    ReportFilterValue | Period | undefined
  >;
  columns?: string[];
  sort?: { key: string; dir: 'ASC' | 'DESC' };
  q?: string;
  page?: number;
  pageSize?: 25 | 50 | 100;
  /** §4.2a no. 9 (with B6b): the rows behind one group row. */
  groupKey?: string;
}

const cellsSchema = z.record(z.string(), reportCellSchema);
export const reportResultSchema = z
  .object({
    code: z.string(),
    title: z.string(),
    subject: z.string().optional(),
    period: z.object({ from: z.string(), to: z.string() }).loose(),
    currency: z.string(),
    columns: z.array(reportColumnSchema),
    rows: z.array(
      z
        .object({
          key: z.string(),
          cells: cellsSchema,
          reasons: reasonsSchema,
          /** §4.2a no. 4: a frozen value of a closed week differs from the live one. */
          changedSinceClosure: z.boolean().optional().catch(undefined),
        })
        .loose(),
    ),
    totals: z.object({ cells: cellsSchema, reasons: reasonsSchema, changedSinceClosure: z.boolean().optional().catch(undefined) }).loose(),
    tiles: z.array(kpiValueSchema),
    chart: z
      .object({
        kind: z.string(),
        series: z.array(z.object({ key: z.string(), label: z.string(), type: columnTypeSchema }).loose()),
        points: z.array(z.object({ key: z.string(), label: z.string(), values: z.array(z.string().nullable()) }).loose()),
      })
      .loose()
      .nullable(),
    pagination: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }).loose(),
    generatedAt: z.string(),
    asOf: z.string(),
    hiddenPeople: z.literal(true).optional(),
    /** P11-C64: why people are missing in the list; a value this web does not know is dropped. */
    hiddenPeopleWhy: z
      .array(z.string())
      .optional()
      .transform((v) => v?.filter((x): x is HiddenWhy => (HIDDEN_WHY as readonly string[]).includes(x))),
    hiddenFields: z.array(z.string()).optional(),
    /** B6a 71a8913: rows can be missing — some days still being calculated (BUILDING) or older than kept (RETENTION). */
    incomplete: z.enum(['BUILDING', 'RETENTION']).optional().catch(undefined),
    /** §4.2a no. 10 (with B6b): keys of set filters the tiles do not use. */
    tilesIgnore: z.array(z.string()).optional().catch(undefined),
  })
  .loose();
export type ReportResult = z.infer<typeof reportResultSchema>;

/** PATCH /admin/reports/:code. `version` 0 = never saved; null = back to the platform's value. */
export interface ReportSettingsRequest {
  version: number;
  hidden?: boolean;
  defaultColumns?: string[] | null;
  defaultPeriod?: (typeof PERIOD_PRESETS)[number] | null;
}
export const reportSettingsSchema = z
  .object({
    code: z.string(),
    title: z.string(),
    hidden: z.boolean(),
    columns: z.array(z.object({ key: z.string(), label: z.string() }).loose()),
    defaultColumns: z.array(z.string()),
    defaultPeriod: presetSchema,
    changed: z.boolean(),
    version: z.number().int(),
  })
  .loose();
export type ReportSettings = z.infer<typeof reportSettingsSchema>;

/**
 * §4.2c, §13.B6c: whose own figures the totals line shows (`totals.cells.node` in RPT-16 and RPT-17, `.subject` in
 * RPT-23), also when that column is not shown. Null: the totals add the rows, as in every other report.
 */
export function totalsOf(cells: Record<string, unknown>): { key: 'node' | 'subject'; name: string } | null {
  const node = nodeCellSchema.safeParse(cells.node);
  if (node.success) return { key: 'node', name: node.data.name };
  const subject = subjectCellSchema.safeParse(cells.subject);
  return subject.success ? { key: 'subject', name: subject.data.name } : null;
}
