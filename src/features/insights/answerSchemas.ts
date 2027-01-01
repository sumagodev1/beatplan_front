/**
 * Phase 11 §8.2a / §8.2b (v2.3): the answers of the figures API, checked on arrival. Built from the contract text until
 * B4a lands; the generated OpenAPI types replace the hand-written ones in ./types without changing the screens.
 * Answers are loose (a field the server adds later does not break a page); requests are built only from ./types.
 */
import { z } from 'zod';
import type { FilterOptions, KpiBreakdown, KpiValues } from './types';

/** Always 2 decimals, "-" for minus. "-0.00" is refused by the server and shown as "—" by kpiFormat if it ever came. */
export const decSchema = z.string().regex(/^-?\d+\.\d{2}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// v2.5: SCOPE and PARTIAL; a reason a later server adds is kept (worded "not available"), never refused.
const nullReason = z.string().min(1);
const unit = z.enum(['CURRENCY', 'COUNT', 'PERCENT', 'DURATION', 'DISTANCE']);
const direction = z.enum(['UP', 'DOWN', 'NONE']);

export const kpiValueSchema = z
  .object({
    code: z.string(),
    label: z.string(),
    unit,
    direction,
    value: decSchema.nullable(),
    reason: nullReason.optional(),
    missingComponents: z.array(z.object({ code: z.string(), label: z.string(), reason: nullReason }).loose()).optional(),
    numerator: decSchema.optional(),
    denominator: decSchema.optional(),
    hiddenPeople: z.literal(true).optional(),
    level: z.enum(['GOOD', 'WARN', 'LOW']).optional(),
    definitionVersion: z.number().int(),
    definitionChanged: z.object({ from: isoDate, version: z.number().int() }).optional(),
    previous: decSchema.nullable().optional(),
    /** B5: why `previous` is null (a NoValue reason, or WEB_ONLY: for the phone only, the web shows the comparison). */
    previousReason: nullReason.optional(),
    previousPeriod: z.object({ from: isoDate, to: isoDate }).optional(),
    changePct: decSchema.nullable().optional(),
    changePoints: decSchema.nullable().optional(),
    current: decSchema.optional(),
    changedSinceClosure: z.literal(true).optional(),
    closedValueAvailable: z.literal(false).optional(),
    trend: z.array(z.object({ from: isoDate, to: isoDate, value: decSchema.nullable(), reason: nullReason.optional() }).loose()).optional(),
  })
  .loose()
  // A figure without a value always says why; a figure with a value never carries a reason (§8.2a "exactly when").
  .refine((v) => (v.value === null) === (v.reason !== undefined), { message: 'reason exactly when value is null', path: ['reason'] });

const head = {
  subject: z.object({ kind: z.string(), id: z.string().optional(), code: z.string().optional(), name: z.string().optional() }).loose(),
  period: z
    .object({
      from: isoDate,
      to: isoDate,
      kind: z.enum(['DAY', 'WEEK', 'MONTH', 'RANGE']),
      preset: z.enum(['TODAY', 'YESTERDAY', 'THIS_WEEK', 'LAST_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'LAST_7_DAYS', 'LAST_30_DAYS']).optional(),
      periodId: z.string().optional(),
      running: z.boolean(),
      closed: z.boolean(),
    })
    .loose(),
  currency: z.string(),
  generatedAt: z.string(),
  asOf: z.string(),
  building: z.object({ from: isoDate }).optional(),
  restated: z.object({ on: isoDate, codes: z.array(z.string()) }).optional(),
  omitted: z.array(z.object({ code: z.string(), reason: z.string().min(1) }).loose()),
  hiddenPeople: z.literal(true).optional(),
};

/** GET /kpis: only what the web reads of a KPI. An entry this web cannot read is left out; the limits of the others count. */
const kpiEntrySchema = z.object({ code: z.string(), direction: z.enum(['UP', 'DOWN', 'NONE']), thresholds: z.object({ good: z.number(), warn: z.number() }).nullable() }).loose();
export const kpiListSchema = z.object({
  items: z.array(z.unknown()).transform((list) =>
    list.flatMap((x) => {
      const one = kpiEntrySchema.safeParse(x);
      return one.success ? [one.data] : [];
    }),
  ),
});

export const kpiValuesSchema: z.ZodType<KpiValues> = z.object({ ...head, items: z.array(kpiValueSchema) }).loose();

const rowKey = z.union([
  z.object({ kind: z.enum(['NODE', 'USER']), id: z.string(), code: z.string().nullable(), name: z.string(), inactive: z.literal(true).optional() }).loose(),
  z.object({ kind: z.literal('DAY'), date: isoDate }).loose(),
]);

export const kpiBreakdownSchema: z.ZodType<KpiBreakdown> = z
  .object({
    ...head,
    columns: z.array(z.object({ code: z.string(), label: z.string(), unit, direction }).loose()),
    rows: z.array(z.object({ key: rowKey, values: z.array(kpiValueSchema) }).loose()),
    totals: z.array(kpiValueSchema),
    pagination: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }).loose(),
  })
  .loose();

export const filterOptionsSchema: z.ZodType<FilterOptions> = z
  .object({
    available: z.boolean(),
    items: z.array(z.object({ id: z.string(), code: z.string().nullable(), name: z.string(), path: z.string().optional(), inactive: z.literal(true).optional() }).loose()),
    page: z.number().int(),
    hasMore: z.boolean(),
  })
  .loose();
