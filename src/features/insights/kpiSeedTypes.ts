/** Shape of src/api/generated/kpi-seed.ts (generated from the backend's measure catalogue and KPI seed, §13.B3a). */
export type SeedLabels = { en: string; hi: string; mr: string };
export type SeedWeights = Record<string, number>;
export interface SeedFormula {
  kind: 'SUM' | 'RATIO' | 'COMPOSITE' | 'TARGET';
  numerator?: SeedWeights;
  denominator?: SeedWeights;
  components?: SeedWeights;
  scale: number;
}
export interface SeedMeasure {
  key: string;
  labels: SeedLabels;
  grain: 'DAY' | 'PERIOD' | 'TARGET';
  type: 'COUNT' | 'DAYS' | 'MINUTES' | 'KM' | 'MONEY' | 'VALUE';
  requires: string;
  module: string;
  frozen: boolean;
}
export interface SeedKpi {
  code: string;
  labels: SeedLabels;
  unit: 'CURRENCY' | 'COUNT' | 'PERCENT' | 'DURATION' | 'DISTANCE';
  aggregation: string;
  definition: Record<string, unknown>;
  formula: SeedFormula;
  direction: 'UP' | 'DOWN' | 'NONE';
  thresholds: { good: number; warn: number } | null;
  active: boolean;
}
export interface KpiSeedData {
  measures: SeedMeasure[];
  limits: { maxParts: number; weight: number; maxScale: number };
  plannedSources: Record<string, SeedFormula>;
  kpis: SeedKpi[];
}
