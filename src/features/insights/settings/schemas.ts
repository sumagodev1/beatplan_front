/**
 * Phase 11 §13.B3a: KPI definitions and the measure catalogue as the server answers them (beatplan_back
 * phase-11-back-kpi 2e8baf4; OpenAPI KpiDefinitionRow, KpiDefinitionVersion, KpiMeasureCatalogue). `.loose()` keeps
 * fields a later server adds.
 */
import { z } from 'zod';

const labels = z.object({ en: z.string(), hi: z.string().optional(), mr: z.string().optional() }).loose();
export type KpiLabels = z.infer<typeof labels>;
const weights = z.record(z.string(), z.number());

export const KPI_KINDS = ['SUM', 'RATIO', 'COMPOSITE', 'TARGET'] as const;
export const KPI_UNITS = ['CURRENCY', 'COUNT', 'PERCENT', 'DURATION', 'DISTANCE'] as const;
export const KPI_DIRECTIONS = ['UP', 'DOWN', 'NONE'] as const;

export const kpiFormulaSchema = z.object({ kind: z.enum(KPI_KINDS), numerator: weights.optional(), denominator: weights.optional(), components: weights.optional(), scale: z.number() }).loose();
export type KpiFormula = z.infer<typeof kpiFormulaSchema>;
export const kpiThresholdsSchema = z.object({ good: z.number(), warn: z.number() });
export type KpiThresholds = z.infer<typeof kpiThresholdsSchema>;
export type KpiDirection = (typeof KPI_DIRECTIONS)[number];
export type KpiUnitCode = (typeof KPI_UNITS)[number];

export const kpiDefinitionSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    labels,
    unit: z.string(),
    aggregation: z.string(),
    active: z.boolean(),
    version: z.number().int(),
    /** The last saved formula (it may start later); null = it has to be defined again. */
    formula: kpiFormulaSchema.nullable(),
    needsDefinition: z.boolean(),
    definitionVersion: z.number().int().nullable(),
    versionInForce: z.number().int().nullable(),
    effectiveFrom: z.string().nullable(),
    direction: z.enum(KPI_DIRECTIONS),
    thresholds: kpiThresholdsSchema.nullable(),
    sortOrder: z.number().int(),
    /** Codes of the active target types that use this KPI. */
    targetTypes: z.array(z.string()),
    standard: z.boolean(),
    measures: z.array(z.string()),
    requires: z.array(z.string()),
    modules: z.array(z.string()),
    frozenAtClosure: z.boolean(),
    period: z.boolean(),
  })
  .loose();
export type KpiDefinition = z.infer<typeof kpiDefinitionSchema>;

export const kpiVersionSchema = z
  .object({
    version: z.number().int(),
    effectiveFrom: z.string().nullable(),
    inForce: z.boolean(),
    formula: kpiFormulaSchema.nullable(),
    direction: z.enum(KPI_DIRECTIONS),
    thresholds: kpiThresholdsSchema.nullable(),
    changeNote: z.string().nullable(),
    release: z.string().nullable(),
    actor: z.object({ id: z.string(), name: z.string() }).nullable(),
    createdAt: z.string(),
  })
  .loose();
export type KpiVersion = z.infer<typeof kpiVersionSchema>;

export const measureCatalogueSchema = z
  .object({
    measures: z.array(
      z
        .object({
          key: z.string(),
          labels,
          grain: z.enum(['DAY', 'PERIOD']),
          type: z.enum(['COUNT', 'DAYS', 'MINUTES', 'KM', 'MONEY', 'VALUE']),
          requires: z.string(),
          module: z.string(),
          available: z.boolean(),
          frozen: z.boolean(),
        })
        .loose(),
    ),
    dynamic: z.array(z.object({ key: z.string(), labels, source: z.enum(['FIELD', 'OUTCOME']) }).loose()),
    limits: z.object({ maxOwnKpis: z.number().int(), ownKpis: z.number().int(), maxParts: z.number().int(), weight: z.number() }).loose(),
  })
  .loose();
export type MeasureCatalogue = z.infer<typeof measureCatalogueSchema>;
export type CatalogueMeasure = MeasureCatalogue['measures'][number];

/** POST /admin/kpi-definitions (own KPI, code x_…). */
export interface KpiCreateBody {
  code: string;
  labels: { en: string; hi?: string; mr?: string };
  unit: KpiUnitCode;
  formula: Omit<KpiFormula, 'scale'> & { scale?: number };
  direction?: KpiDirection;
  thresholds?: KpiThresholds | null;
  active?: boolean;
  sortOrder?: number;
  effectiveFrom?: string;
  reason?: string;
}
/** PATCH /admin/kpi-definitions/:code — only what the person changed (§13.B3a review). */
export interface KpiUpdateBody {
  version: number;
  labels?: { en: string; hi?: string; mr?: string };
  active?: boolean;
  sortOrder?: number;
  formula?: Omit<KpiFormula, 'scale'> & { scale?: number };
  direction?: KpiDirection;
  thresholds?: KpiThresholds | null;
  effectiveFrom?: string;
  restateFrom?: string;
  replaceScheduled?: boolean;
  reason?: string;
}
