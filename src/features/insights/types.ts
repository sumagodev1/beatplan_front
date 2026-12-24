/**
 * Phase 11 §8.2a / §8.2b (v2.1): the shapes the insights building blocks read. The typed client and its zod schemas
 * come with B4a (generated OpenAPI); these types follow the contract text until then and are replaced by the generated
 * ones without changing the components.
 */

/** A figure as the server sends it: always 2 decimals, "-" for minus, never "-0.00". */
export type Dec = string;
export type IsoDate = string;

export const PERIOD_PRESETS = ['TODAY', 'YESTERDAY', 'THIS_WEEK', 'LAST_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export type Period = { preset: PeriodPreset } | { from: IsoDate; to: IsoDate } | { periodId: string };

export type KpiUnit = 'CURRENCY' | 'COUNT' | 'PERCENT' | 'DURATION' | 'DISTANCE';
export type KpiDirection = 'UP' | 'DOWN' | 'NONE';
export type KpiNullReason = 'NO_BASE' | 'RETENTION' | 'BUILDING';
export type KpiLevel = 'GOOD' | 'WARN' | 'LOW';
export type OmitReason = 'INACTIVE' | 'NOT_DEFINED' | 'MODULE' | 'PERMISSION' | 'SCOPE';

export interface KpiValue {
  code: string;
  label: string;
  unit: KpiUnit;
  direction: KpiDirection;
  value: Dec | null;
  reason?: KpiNullReason;
  /** (v2.3) Only a COMPOSITE without a value: its parts that are BUILDING or RETENTION, in the order of the definition. */
  missingComponents?: { code: string; label: string; reason: Exclude<KpiNullReason, 'NO_BASE'> }[];
  numerator?: Dec;
  denominator?: Dec;
  level?: KpiLevel;
  definitionVersion: number;
  definitionChanged?: { from: IsoDate; version: number };
  previous?: Dec | null;
  previousPeriod?: { from: IsoDate; to: IsoDate };
  changePct?: Dec | null;
  changePoints?: Dec | null;
  current?: Dec;
  changedSinceClosure?: true;
  closedValueAvailable?: false;
  trend?: { from: IsoDate; to: IsoDate; value: Dec | null; reason?: KpiNullReason }[];
}

export interface AnswerPeriod {
  from: IsoDate;
  to: IsoDate;
  kind: 'DAY' | 'WEEK' | 'MONTH' | 'RANGE';
  preset?: PeriodPreset;
  periodId?: string;
  running: boolean;
  closed: boolean;
}

/** The head every KPI answer has (KpiValues and KpiBreakdown). */
export interface KpiAnswerHead {
  subject: { kind: string; id?: string; code?: string; name?: string };
  period: AnswerPeriod;
  currency: string;
  generatedAt: string;
  asOf: string;
  building?: { from: IsoDate };
  restated?: { on: IsoDate; codes: string[] };
  omitted: { code: string; reason: OmitReason }[];
}

export interface KpiValues extends KpiAnswerHead {
  items: KpiValue[];
}

export type KpiSubject = { kind: 'ORG' } | { kind: 'NODE'; id: string } | { kind: 'USER'; id: string } | { kind: 'ME' };
/** AND; not with a USER or ME subject. */
export interface KpiFilters {
  nodeId?: string;
  territoryNodeId?: string;
  teamId?: string;
  userId?: string;
}
export type KpiBucket = 'DAY' | 'WEEK' | 'MONTH';
export type BreakdownBy = 'CHILD_NODES' | 'PEOPLE' | 'DAY';

/** POST /kpis/values (§8.2a). All objects are strict on the server: send nothing else. */
export interface KpiValuesRequest {
  codes: string[];
  subject?: KpiSubject;
  filters?: KpiFilters;
  period: Period;
  compare?: 'PREVIOUS';
  bucket?: KpiBucket;
  targetType?: string;
}

/** POST /kpis/breakdown (§8.2a). */
export interface KpiBreakdownRequest extends Omit<KpiValuesRequest, 'bucket'> {
  by: BreakdownBy;
  tree?: 'ORG_REPORTING' | 'TERRITORY';
  q?: string;
  sort?: { by: 'NAME' | 'DATE' | 'VALUE'; code?: string; dir: 'ASC' | 'DESC' };
  page?: number;
  pageSize?: number;
}

export type BreakdownRowKey = { kind: 'NODE' | 'USER'; id: string; code: string | null; name: string } | { kind: 'DAY'; date: IsoDate };
export interface KpiBreakdown extends KpiAnswerHead {
  columns: { code: string; label: string; unit: KpiUnit; direction: KpiDirection }[];
  rows: { key: BreakdownRowKey; values: KpiValue[] }[];
  totals: KpiValue[];
  pagination: { page: number; pageSize: number; total: number };
  hiddenPeople?: true;
}

/** §8.2b `GET /insights/filter-options`. */
export type FilterFor = 'KPI' | 'DASHBOARD' | 'REPORT' | 'DATASET' | 'CALENDAR' | 'MAP';
export type FilterKind = 'NODE' | 'TERRITORY_NODE' | 'TEAM' | 'EMPLOYEE' | 'CUSTOMER';
export interface FilterOption {
  id: string;
  code: string | null;
  name: string;
  path?: string;
  inactive?: true;
}
export interface FilterOptions {
  available: boolean;
  items: FilterOption[];
  page: number;
  hasMore: boolean;
}
export interface FilterOptionsQuery {
  for: FilterFor;
  key?: string;
  kind: FilterKind;
  q?: string;
  ids?: string[];
  includeInactive?: boolean;
  page?: number;
  pageSize?: number;
}
