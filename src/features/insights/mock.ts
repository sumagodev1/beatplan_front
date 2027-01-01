/**
 * Phase 11 in-browser mock: KPI definitions and the measure catalogue (§13.B3a, beatplan_back phase-11-back-kpi
 * 2e8baf4). The measures and the seeded KPIs come from the backend through gen:api (src/api/generated/kpi-seed.ts); the
 * rules below mirror src/insights/kpi/{catalogue,definitions}.ts and kpi-definitions.service.ts, so the screen meets the
 * same answers and errors as on the server. The figures themselves (§8.2a) come with B4a; until then ./figuresMock
 * answers in their shape without inventing numbers.
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { KPI_SEED } from '@/api/generated/kpi-seed';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { uuid } from '@/lib/utils';
import { addDays, orgDayOf } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockAppendAudit } from '@/features/rbac/mock';
import { mockMasterValues, mockVisitFormNumericFields } from '@/features/studio/mock';
import type { SeedFormula, SeedMeasure } from './kpiSeedTypes';
import { installFiguresMock } from './figuresMock';
import { installCalendarMock } from './calendar/calendarMock';
import { installReportsMock } from './reports/reportsMock';
import { installBuilderMock } from './builder/builderMock';
import { installDashboardsMock } from './dashboards/dashboardsMock';

type Formula = SeedFormula;
type Direction = 'UP' | 'DOWN' | 'NONE';
type Thresholds = { good: number; warn: number };
type Issue = { path: string; code: string; params?: Record<string, unknown> };
interface MVersion {
  version: number;
  effectiveFrom: string | null;
  formula: Formula | null;
  direction: Direction;
  thresholds: Thresholds | null;
  release: string | null;
  changeNote: string | null;
  actorUserId: string | null;
  createdAt: string;
}
interface MKpi {
  id: string;
  code: string;
  labels: Record<string, string>;
  unit: string;
  aggregation: string;
  active: boolean;
  sortOrder: number;
  version: number;
  definition: Record<string, unknown>;
  versions: MVersion[];
}
interface MockState {
  tenants: Record<string, { kpis: MKpi[] }>;
}

const KEY = 'mockKpis';
export const MAX_OWN_KPIS = 50;
const RESTATE_MONTHS = 13;
const { maxParts: MAX_PARTS, weight: WEIGHT_LIMIT, maxScale: MAX_SCALE } = KPI_SEED.limits;
const KINDS = ['SUM', 'RATIO', 'COMPOSITE', 'TARGET'] as const;
const DIRECTIONS: Direction[] = ['UP', 'DOWN', 'NONE'];
const UNITS = ['CURRENCY', 'COUNT', 'PERCENT', 'DURATION', 'DISTANCE'];
const AGGREGATION: Record<Formula['kind'], string> = { SUM: 'SUM', RATIO: 'RATIO', COMPOSITE: 'RATIO', TARGET: 'RATIO' };
const SEED = new Map(KPI_SEED.kpis.map((k) => [k.code, k]));
const BY_KEY = new Map(KPI_SEED.measures.map((m) => [m.key, m]));
const DYN = /^(?:field:[A-Za-z][A-Za-z0-9_]{0,63}|outcome:[A-Za-z0-9][A-Za-z0-9_.-]{0,63})$/;
const isDyn = (k: string) => DYN.test(k);
const VISIT_SOURCE = BY_KEY.get('completed_visits')!;

let state: MockState = { tenants: {} };
let persist = true;
const save = () => persist && saveJSON(KEY, state);
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (message: string, issues: Issue[]) => err('VALIDATION_FAILED', message, 400, issues);
const tenantTz = (tenantId: string) => (usePlatform.getState().tenants.find((x) => x.id === tenantId) as { timezone?: string } | undefined)?.timezone ?? 'Asia/Kolkata';
const todayOf = (tenantId: string) => orgDayOf(new Date(), tenantTz(tenantId));
const addMonths = (day: string, n: number) => {
  const [y, m] = day.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};

/* ───────── catalogue rules (catalogue.ts) ───────── */
function measureOf(key: string): SeedMeasure | undefined {
  const known = BY_KEY.get(key);
  if (known || !isDyn(key)) return known;
  const name = key.slice(key.indexOf(':') + 1);
  return { ...VISIT_SOURCE, key, labels: { en: name, hi: name, mr: name }, type: key.startsWith('field:') ? 'VALUE' : 'COUNT' };
}
const isWeights = (v: unknown): v is Record<string, number> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && Object.values(v).every((x) => typeof x === 'number' && Number.isFinite(x));
function readFormula(definition: unknown): Formula | null {
  const f = (definition as { formula?: Partial<Formula> } | null)?.formula;
  if (!f || typeof f !== 'object' || !KINDS.includes(f.kind as never)) return null;
  if (typeof f.scale !== 'number' || !(f.scale > 0)) return null;
  const known = (w: Record<string, number>, grain?: string) =>
    Object.keys(w).every((k) => {
      const x = measureOf(k);
      return !!x && (grain ? x.grain === grain : x.grain !== 'TARGET');
    });
  if (f.kind === 'COMPOSITE') return isWeights(f.components) ? { kind: f.kind, components: f.components, scale: f.scale } : null;
  if (!isWeights(f.numerator)) return null;
  const grain = f.kind === 'TARGET' ? 'TARGET' : undefined;
  if (!known(f.numerator, grain)) return null;
  if (f.denominator !== undefined && (!isWeights(f.denominator) || !known(f.denominator, grain))) return null;
  if (f.kind === 'RATIO' && !f.denominator) return null;
  if (f.kind === 'SUM' && f.denominator) return null;
  return { kind: f.kind!, numerator: f.numerator, ...(f.denominator ? { denominator: f.denominator } : {}), scale: f.scale };
}
function sameFormula(a: Formula | null, b: Formula | null): boolean {
  const flat = (f: Formula | null) => {
    if (!f) return 'null';
    const w = (x?: Record<string, number>) => (x ? Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)) : null);
    return JSON.stringify([f.kind, w(f.numerator), w(f.denominator), w(f.components), f.scale]);
  };
  return flat(a) === flat(b);
}
const ownMeasures = (f: Formula) => [...new Set([...Object.keys(f.numerator ?? {}), ...Object.keys(f.denominator ?? {})])];
function derive(f: Formula | null, formulas: ReadonlyMap<string, Formula | null>) {
  const keys = !f
    ? []
    : f.kind === 'COMPOSITE'
      ? Object.keys(f.components ?? {}).flatMap((c) => {
          const p = formulas.get(c);
          return p && p.kind !== 'COMPOSITE' ? ownMeasures(p) : [];
        })
      : ownMeasures(f);
  const list = [...new Set(keys)].map(measureOf).filter((x): x is SeedMeasure => !!x);
  const uniq = (v: string[]) => [...new Set(v)].sort();
  return {
    measures: list.map((x) => x.key),
    requires: uniq(list.map((x) => x.requires)),
    modules: uniq(list.map((x) => x.module)),
    frozenAtClosure: list.length > 0 && list.every((x) => x.frozen),
    period: list.some((x) => x.grain === 'PERIOD'),
  };
}
const exact = (x: number) => Math.abs(x * 10_000 - Math.round(x * 10_000)) < 1e-6;
const defaultScale = (kind: Formula['kind'], unit: string) => (unit === 'PERCENT' && kind !== 'COMPOSITE' ? 100 : 1);
type Peer = { unit: string; active: boolean; formulas: Formula[] };
function formulaIssues(f: Formula, o: { code: string; unit: string; peers: ReadonlyMap<string, Peer>; dynKnown: ReadonlySet<string> }): Issue[] {
  const out: Issue[] = [];
  const at = (path: string, code: string, params?: Record<string, unknown>) => out.push({ path: `formula${path ? `.${path}` : ''}`, code, ...(params ? { params } : {}) });
  const allowed: Record<Formula['kind'], (keyof Formula)[]> = { SUM: ['numerator'], RATIO: ['numerator', 'denominator'], COMPOSITE: ['components'], TARGET: [] };
  if (f.kind === 'TARGET') return [{ path: 'formula.kind', code: 'NOT_ALLOWED', params: { kind: f.kind } }];
  for (const part of ['numerator', 'denominator', 'components'] as const) {
    if (allowed[f.kind].includes(part) && !f[part]) at(part, 'REQUIRED');
    if (!allowed[f.kind].includes(part) && f[part]) at(part, 'NOT_ALLOWED', { kind: f.kind });
  }
  if (out.length) return out;
  if (f.scale !== undefined && !(f.scale > 0 && f.scale <= MAX_SCALE && exact(f.scale))) at('scale', 'OUT_OF_RANGE', { max: MAX_SCALE });
  else if ((o.unit === 'PERCENT' || f.kind === 'COMPOSITE') && f.scale !== defaultScale(f.kind, o.unit)) at('scale', 'OUT_OF_RANGE', { expected: defaultScale(f.kind, o.unit) });
  if (f.kind === 'COMPOSITE') {
    if (o.unit !== 'PERCENT') out.push({ path: 'unit', code: 'NOT_ALLOWED', params: { expected: 'PERCENT' } });
    const parts = Object.entries(f.components!);
    if (!parts.length || parts.length > MAX_PARTS) at('components', 'OUT_OF_RANGE', { min: 1, max: MAX_PARTS });
    let sum = 0;
    for (const [code, w] of parts) {
      const p = `components.${code}`;
      if (!(w >= 0 && w <= 100) || !exact(w)) at(p, 'OUT_OF_RANGE', { min: 0, max: 100, decimals: 4 });
      sum += Math.round(w * 10_000);
      const peer = code === o.code ? undefined : o.peers.get(code);
      if (!peer) at(p, code === o.code ? 'NOT_ALLOWED' : 'UNKNOWN_KPI');
      else if (peer.unit !== 'PERCENT' || !peer.formulas.length || peer.formulas.some((x) => x.kind !== 'RATIO')) at(p, 'NOT_ALLOWED', { expected: 'RATIO, PERCENT' });
      else if (!peer.active) at(p, 'INACTIVE');
    }
    if (sum !== 100 * 10_000) at('components', 'SUM_NOT_100', { sum: sum / 10_000 });
    return out;
  }
  if (o.unit === 'PERCENT' && f.kind === 'SUM') at('kind', 'NOT_ALLOWED', { unit: o.unit });
  const grains = new Set<string>();
  for (const part of ['numerator', 'denominator'] as const) {
    const entries = Object.entries(f[part] ?? {});
    if (f[part] && (!entries.length || entries.length > MAX_PARTS)) at(part, 'OUT_OF_RANGE', { min: 1, max: MAX_PARTS });
    for (const [key, w] of entries) {
      const p = `${part}.${key}`;
      const x = measureOf(key);
      if (!x || x.grain === 'TARGET' || (isDyn(key) && !o.dynKnown.has(key))) at(p, 'UNKNOWN_MEASURE');
      else grains.add(x.grain);
      if (!(Math.abs(w) <= WEIGHT_LIMIT) || !exact(w)) at(p, 'OUT_OF_RANGE', { min: -WEIGHT_LIMIT, max: WEIGHT_LIMIT, decimals: 4 });
    }
  }
  if (f.numerator && !Object.values(f.numerator).some((w) => w !== 0)) at('numerator', 'NO_WEIGHT');
  if (f.denominator && !Object.values(f.denominator).some((w) => w > 0)) at('denominator', 'NO_POSITIVE_WEIGHT');
  if (grains.size > 1) at('', 'MIXED_GRAIN');
  return out;
}
function standardIssues(f: Formula, refs: (Formula | null | undefined)[]): Issue[] {
  const fixed = { path: 'formula', code: 'STANDARD_FORMULA' };
  if (f.kind === 'COMPOSITE') return refs.some((r) => r?.kind === 'COMPOSITE') ? [] : [fixed];
  const shape = (w?: Record<string, number>) => {
    const keys = Object.keys(w ?? {});
    return JSON.stringify([keys.filter((k) => !isDyn(k)).sort(), keys.some(isDyn)]);
  };
  const ok = refs.some((r) => r && r.kind === f.kind && r.scale === f.scale && shape(r.numerator) === shape(f.numerator) && shape(r.denominator) === shape(f.denominator));
  return ok ? [] : [fixed];
}
function thresholdIssues(t: Thresholds | null | undefined, direction: Direction): Issue[] {
  if (!t) return [];
  if (direction === 'NONE') return [{ path: 'thresholds', code: 'NOT_ALLOWED', params: { direction } }];
  return (direction === 'UP' ? t.good > t.warn : t.good < t.warn) ? [] : [{ path: 'thresholds', code: 'WRONG_ORDER', params: { direction } }];
}

/* ───────── versions (definitions.ts) ───────── */
function versionOn(versions: readonly MVersion[], day: string): MVersion | null {
  const usable = versions.filter((v) => v.formula && v.effectiveFrom);
  let hit: MVersion | null = null;
  for (const v of usable) if (v.effectiveFrom! <= day && (!hit || v.version > hit.version)) hit = v;
  if (hit) return hit;
  return usable.reduce<MVersion | null>((a, v) => (!a || v.version < a.version ? v : a), null);
}
function liveVersions(versions: readonly MVersion[], from: string): MVersion[] {
  const now = versionOn(versions, from);
  if (!now) return [];
  const replaced = (v: MVersion) => versions.some((w) => w.formula && w.version > v.version && w.effectiveFrom! <= v.effectiveFrom!);
  return versions.filter((v) => v.formula && (v === now || (v.version > now.version && v.effectiveFrom! > from && !replaced(v))));
}
const peersOf = (kpis: readonly MKpi[], start: string) => new Map(kpis.map((k) => [k.code, { unit: k.unit, active: k.active, formulas: liveVersions(k.versions, start).map((v) => v.formula!) }]));
function readMeta(definition: Record<string, unknown>): { direction: Direction; thresholds: Thresholds | null } {
  const t = definition.thresholds as Partial<Thresholds> | undefined;
  return {
    direction: DIRECTIONS.includes(definition.direction as Direction) ? (definition.direction as Direction) : 'NONE',
    thresholds: t && typeof t.good === 'number' && typeof t.warn === 'number' ? { good: t.good, warn: t.warn } : null,
  };
}

/* ───────── state ───────── */
function seedTenant(tenantId: string): MKpi[] {
  const day = todayOf(tenantId);
  const at = new Date().toISOString();
  return KPI_SEED.kpis.map((k, i) => ({
    id: uuid(),
    code: k.code,
    labels: { ...k.labels },
    unit: k.unit,
    aggregation: k.aggregation,
    active: k.active,
    sortOrder: (i + 1) * 10,
    version: 1,
    definition: structuredClone(k.definition),
    // a new organization: version 1 already holds the formula (planning-defaults.ts)
    versions: [
      { version: 1, effectiveFrom: day, formula: structuredClone(k.formula), direction: k.direction, thresholds: k.thresholds, release: null, changeNote: null, actorUserId: null, createdAt: at },
    ],
  }));
}
function kpisOf(tenantId: string): MKpi[] {
  state.tenants[tenantId] ??= { kpis: seedTenant(tenantId) };
  return state.tenants[tenantId].kpis;
}
/** Tests and e2e: the KPIs of a tenant as the mock holds them (mutable). */
export function mockKpiState(tenantId: string): MKpi[] {
  return kpisOf(tenantId);
}
export function saveMockKpis() {
  save();
}
const targetTypes = (tenantId: string) => {
  const out = new Map<string, string[]>();
  for (const t of mockMasterValues(tenantId, 'target_type')) if (t.active && typeof t.metadata.kpiKey === 'string') out.set(t.metadata.kpiKey, [...(out.get(t.metadata.kpiKey) ?? []), t.code]);
  return out;
};
function view(tenantId: string, k: MKpi, all: MKpi[], today: string) {
  const formula = readFormula(k.definition);
  const meta = readMeta(k.definition);
  const last = [...k.versions].reverse().find((v) => v.formula);
  const d = derive(formula, new Map(all.map((x) => [x.code, readFormula(x.definition)])));
  return {
    id: k.id,
    code: k.code,
    labels: k.labels,
    unit: k.unit,
    aggregation: k.aggregation,
    definition: k.definition,
    active: k.active,
    version: k.version,
    formula,
    needsDefinition: !formula,
    definitionVersion: last?.version ?? null,
    versionInForce: versionOn(k.versions, today)?.version ?? null,
    effectiveFrom: last?.effectiveFrom ?? null,
    direction: meta.direction,
    thresholds: meta.thresholds,
    sortOrder: k.sortOrder,
    targetTypes: targetTypes(tenantId).get(k.code) ?? [],
    standard: SEED.has(k.code),
    ...d,
  };
}
const dynCatalogue = (tenantId: string) =>
  [
    ...mockVisitFormNumericFields(tenantId).map((f) => ({ key: `field:${f.key}`, labels: f.labels, source: 'FIELD' as const })),
    ...mockMasterValues(tenantId, 'visit_outcome').map((o) => ({ key: `outcome:${o.code}`, labels: Object.keys(o.labels ?? {}).length ? o.labels : { en: o.code }, source: 'OUTCOME' as const })),
  ].filter((x) => isDyn(x.key));

export interface InsightsMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}

export function installInsightsMock(server: MockServer, auth: InsightsMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };

  /** The caller holds one of the sets (key + its module); the module answer wins when only the module is missing. */
  const need = (req: MockRequest, sets: { keys: string[]; module: string }[]) => {
    const c = auth.tenantCaller(req);
    const mods = mockEnabledModules(c.tenantId);
    const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
    const held = sets.filter((s) => s.keys.some((k) => perms.has(k)));
    if (held.some((s) => !mods || mods.has(s.module))) return c;
    if (held.length) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module: held[0].module });
    throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: sets[0].keys[0] });
  };
  const MANAGE = [{ keys: ['kpi.definition.manage'], module: 'reports' }];
  const READ = [{ keys: ['target.record.view', 'target.record.edit'], module: 'targets' }, ...MANAGE];
  const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
  const strict = (b: Record<string, unknown>, keys: string[]) => {
    const extra = Object.keys(b).filter((k) => !keys.includes(k));
    if (extra.length)
      throw invalid(
        'Request validation failed',
        extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })),
      );
  };
  const userName = (tenantId: string, id: string) => mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? '';
  const audit = (tenantId: string, userId: string, row: { action: string; entityId: string; before?: unknown; after?: unknown; reason?: string; metadata?: unknown }) =>
    mockAppendAudit(tenantId, { ...row, entity: 'kpi_definition', actorUserId: userId, actorName: userName(tenantId, userId), reason: row.reason ?? null });
  const past = (path: string, min: string) => invalid('A definition cannot start in the past', [{ path, code: 'OUT_OF_RANGE', params: { min } }]);
  const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const labelsOf = (v: unknown, path = 'labels'): Record<string, string> => {
    const l = v as Record<string, unknown> | null;
    if (!l || typeof l !== 'object' || typeof l.en !== 'string' || !l.en.trim() || l.en.length > 80) throw invalid('Request validation failed', [{ path: `${path}.en`, code: 'REQUIRED' }]);
    const out: Record<string, string> = { en: l.en };
    for (const k of ['hi', 'mr']) if (typeof l[k] === 'string') out[k] = l[k] as string;
    return out;
  };
  const formulaInput = (v: unknown): Omit<Formula, 'scale'> & { scale?: number } => {
    const f = v as Partial<Formula> | null;
    if (!f || typeof f !== 'object' || !KINDS.includes(f.kind as never)) throw invalid('Request validation failed', [{ path: 'formula.kind', code: 'REQUIRED' }]);
    return f as Formula;
  };
  const thresholdsIn = (v: unknown): Thresholds | null | undefined => {
    if (v === undefined || v === null) return v as null | undefined;
    const t = v as Partial<Thresholds>;
    if (typeof t.good !== 'number' || typeof t.warn !== 'number') throw invalid('Request validation failed', [{ path: 'thresholds', code: 'REQUIRED' }]);
    return { good: t.good, warn: t.warn };
  };
  const checked = (tenantId: string, input: Omit<Formula, 'scale'> & { scale?: number }, o: { code: string; unit: string; all: MKpi[]; start: string; current: (Formula | null)[] }): Formula => {
    const f: Formula = { ...input, scale: input.scale ?? defaultScale(input.kind, o.unit) };
    const seed = SEED.get(o.code);
    const reference = [seed?.formula, ...o.current];
    if (f.kind === 'TARGET' && reference.some((r) => sameFormula(r ?? null, f))) return f;
    const dynKnown = new Set(dynCatalogue(tenantId).map((x) => x.key));
    for (const r of reference) for (const k of r ? ownMeasures(r) : []) if (isDyn(k)) dynKnown.add(k);
    const issues = formulaIssues(f, { code: o.code, unit: o.unit, peers: peersOf(o.all, o.start), dynKnown });
    if (!issues.length && seed) issues.push(...standardIssues(f, reference));
    if (issues.length) throw invalid('The formula is not valid', issues);
    return f;
  };
  const assertNoComponent = (code: string, all: MKpi[], day: string) => {
    const kpis = all.filter((x) => liveVersions(x.versions, day).some((v) => Object.hasOwn(v.formula!.components ?? {}, code))).map((x) => x.code);
    if (kpis.length) throw err('CONFLICT', 'This KPI is part of another KPI', 409, { reason: 'IN_USE', kpis });
  };
  const writeVersion = (k: MKpi, version: number, formula: Formula, direction: Direction, thresholds: Thresholds | null, start: string, note: string | undefined, userId: string) =>
    k.versions.push({ version, effectiveFrom: start, formula, direction, thresholds, release: null, changeNote: note ?? null, actorUserId: userId, createdAt: new Date().toISOString() });

  installFiguresMock(server, auth);
  installCalendarMock(server, auth);
  // before `/reports/:code`
  installBuilderMock(server, auth, options);
  installReportsMock(server, auth);
  installDashboardsMock(server, auth, options);
  server
    .on('GET', '/kpis', (req) => {
      const c = auth.tenantCaller(req);
      const all = kpisOf(c.tenantId);
      const today = todayOf(c.tenantId);
      const items = all
        .filter((k) => k.active)
        .map((k) => ({ k, v: versionOn(k.versions, today) }))
        .filter(({ v }) => v?.formula)
        .map(({ k, v }) => ({ code: k.code, labels: k.labels, label: k.labels.en ?? k.code, unit: k.unit, direction: v!.direction, thresholds: v!.thresholds, version: v!.version, frozenAtClosure: false, period: false }));
      return { items, omitted: [] };
    })
    .on('GET', '/admin/kpi-definitions', (req) => {
      const c = need(req, READ);
      const all = kpisOf(c.tenantId);
      const today = todayOf(c.tenantId);
      return [...all].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)).map((k) => view(c.tenantId, k, all, today));
    })
    .on('GET', '/admin/kpi-definitions/measures', (req) => {
      const c = need(req, MANAGE);
      const mods = mockEnabledModules(c.tenantId);
      return {
        measures: KPI_SEED.measures
          .filter((x) => x.grain !== 'TARGET')
          .map((x) => ({ key: x.key, labels: x.labels, grain: x.grain, type: x.type, requires: x.requires, module: x.module, available: !mods || mods.has(x.module), frozen: x.frozen })),
        dynamic: dynCatalogue(c.tenantId),
        limits: { maxOwnKpis: MAX_OWN_KPIS, ownKpis: kpisOf(c.tenantId).filter((k) => k.code.startsWith('x_')).length, maxParts: MAX_PARTS, weight: WEIGHT_LIMIT },
      };
    })
    .on('GET', '/admin/kpi-definitions/:code/versions', (req) => {
      const c = need(req, MANAGE);
      const k = kpisOf(c.tenantId).find((x) => x.code === req.params.code);
      if (!k) throw err('NOT_FOUND', 'KPI not found', 404);
      const now = versionOn(k.versions, todayOf(c.tenantId));
      return [...k.versions].reverse().map((v) => ({
        version: v.version,
        effectiveFrom: v.effectiveFrom,
        inForce: v === now,
        formula: v.formula,
        direction: v.direction,
        thresholds: v.thresholds,
        changeNote: v.changeNote,
        release: v.release,
        actor: v.actorUserId ? { id: v.actorUserId, name: userName(c.tenantId, v.actorUserId) } : null,
        createdAt: v.createdAt,
      }));
    })
    .on('POST', '/admin/kpi-definitions', (req) => {
      const c = need(req, MANAGE);
      const b = body(req);
      strict(b, ['code', 'labels', 'unit', 'formula', 'direction', 'thresholds', 'active', 'sortOrder', 'effectiveFrom', 'reason']);
      const code = String(b.code ?? '');
      if (!/^x_[a-z0-9][a-z0-9_]{0,57}$/.test(code)) throw invalid('Request validation failed', [{ path: 'code', code: 'INVALID_FORMAT' }]);
      if (!UNITS.includes(String(b.unit))) throw invalid('Request validation failed', [{ path: 'unit', code: 'REQUIRED' }]);
      if (b.effectiveFrom !== undefined && !isDay(b.effectiveFrom)) throw invalid('Request validation failed', [{ path: 'effectiveFrom', code: 'INVALID_FORMAT' }]);
      const labels = labelsOf(b.labels);
      const unit = String(b.unit);
      const direction = (DIRECTIONS.includes(b.direction as Direction) ? b.direction : 'NONE') as Direction;
      const thresholds = thresholdsIn(b.thresholds) ?? null;
      const all = kpisOf(c.tenantId);
      const today = todayOf(c.tenantId);
      if (all.some((k) => k.code === code)) throw err('DUPLICATE', 'A KPI with this code already exists', 409, { code });
      if (all.filter((k) => k.code.startsWith('x_')).length >= MAX_OWN_KPIS) throw err('CONFLICT', 'The number of own KPIs is used up', 409, { reason: 'LIMIT_REACHED', max: MAX_OWN_KPIS });
      const start = (b.effectiveFrom as string | undefined) ?? today;
      if (start < today) throw past('effectiveFrom', today);
      const formula = checked(c.tenantId, formulaInput(b.formula), { code, unit, all, start, current: [] });
      const issues = thresholdIssues(thresholds, direction);
      if (issues.length) throw invalid('The definition is not valid', issues);
      const aggregation = AGGREGATION[formula.kind];
      const definition: Record<string, unknown> = { formula, direction, ...(thresholds ? { thresholds } : {}) };
      const k: MKpi = {
        id: uuid(),
        code,
        labels,
        unit,
        aggregation,
        active: b.active === undefined ? true : Boolean(b.active),
        sortOrder: typeof b.sortOrder === 'number' ? b.sortOrder : Math.max(0, ...all.map((x) => x.sortOrder)) + 10,
        version: 1,
        definition,
        versions: [],
      };
      writeVersion(k, 1, formula, direction, thresholds, start, b.reason as string | undefined, c.userId);
      all.push(k);
      audit(c.tenantId, c.userId, {
        action: 'kpi.definition_created',
        entityId: k.id,
        after: { code, labels, unit, active: k.active, ...definition },
        reason: b.reason as string | undefined,
        metadata: { code, effectiveFrom: start },
      });
      save();
      return view(c.tenantId, k, all, today);
    })
    .on('PATCH', '/admin/kpi-definitions/:code', (req) => {
      const c = need(req, MANAGE);
      const b = body(req);
      strict(b, ['version', 'labels', 'active', 'sortOrder', 'formula', 'direction', 'thresholds', 'effectiveFrom', 'restateFrom', 'replaceScheduled', 'reason']);
      if (typeof b.version !== 'number') throw invalid('Request validation failed', [{ path: 'version', code: 'REQUIRED' }]);
      const all = kpisOf(c.tenantId);
      const today = todayOf(c.tenantId);
      const k = all.find((x) => x.code === req.params.code);
      if (!k) throw err('NOT_FOUND', 'KPI not found', 404);
      if (k.version !== b.version) throw err('CONFLICT', 'The KPI was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: k.version });
      const reason = typeof b.reason === 'string' && b.reason ? b.reason : undefined;
      // first day (startDay)
      let start: string;
      if (b.restateFrom === undefined) {
        if (b.effectiveFrom !== undefined && (!isDay(b.effectiveFrom) || (b.effectiveFrom as string) < today)) throw past('effectiveFrom', today);
        start = (b.effectiveFrom as string | undefined) ?? today;
      } else {
        const issues: Issue[] = [];
        const min = `${addMonths(today, -RESTATE_MONTHS).slice(0, 7)}-01`;
        const from = String(b.restateFrom);
        if (b.effectiveFrom) issues.push({ path: 'effectiveFrom', code: 'NOT_ALLOWED', params: { with: 'restateFrom' } });
        if (!from.endsWith('-01')) issues.push({ path: 'restateFrom', code: 'NOT_FIRST_OF_MONTH' });
        if (from < min || from > today) issues.push({ path: 'restateFrom', code: 'OUT_OF_RANGE', params: { min, max: today } });
        if (!reason) issues.push({ path: 'reason', code: 'REQUIRED' });
        if (issues.length) throw invalid('The past cannot be calculated again like this', issues);
        start = from;
      }
      const saved = readFormula(k.definition);
      const base = versionOn(k.versions, start);
      const now = versionOn(k.versions, today);
      const restated = b.restateFrom !== undefined;
      const thresholdsInput = b.thresholds === undefined ? undefined : thresholdsIn(b.thresholds);
      if (restated && base && now && base !== now) {
        const issues: Issue[] = [];
        const need2 = (path: string) => issues.push({ path, code: 'REQUIRED', params: { changedSince: now.effectiveFrom, version: now.version } });
        if (!b.formula && !sameFormula(base.formula, now.formula)) need2('formula');
        if (!b.direction && base.direction !== now.direction) need2('direction');
        if (b.thresholds === undefined && JSON.stringify(base.thresholds) !== JSON.stringify(now.thresholds)) need2('thresholds');
        if (issues.length) throw invalid('The definition was changed since this day. Please send it completely', issues);
      }
      const formula = b.formula
        ? checked(c.tenantId, formulaInput(b.formula), { code: k.code, unit: k.unit, all, start, current: [base?.formula ?? null, now?.formula ?? null, saved] })
        : (base?.formula ?? null);
      const direction = (DIRECTIONS.includes(b.direction as Direction) ? b.direction : (base ?? readMeta(k.definition)).direction) as Direction;
      const thresholds = thresholdsInput === undefined ? (base?.thresholds ?? null) : thresholdsInput;
      const redefined = !!formula && (!sameFormula(formula, base?.formula ?? null) || direction !== base?.direction || JSON.stringify(thresholds) !== JSON.stringify(base.thresholds));
      const waiting = liveVersions(k.versions, today).filter((v) => v.effectiveFrom! > today && v.effectiveFrom! > start);
      const cancels = !!b.replaceScheduled && waiting.length > 0;
      const writes = redefined || restated || cancels;
      if (b.effectiveFrom && !writes) throw invalid('Nothing changes on this day', [{ path: 'effectiveFrom', code: 'NOTHING_TO_CHANGE' }]);
      // beatplan_back 8292c5c: the scheduled change has begun meanwhile (or never was) — nothing to take back; a 200 would
      // say that it is gone (also when labels, order or active come with it).
      if (b.replaceScheduled && !writes) throw invalid('No scheduled change is waiting', [{ path: 'replaceScheduled', code: 'NOTHING_TO_CHANGE' }]);
      if (restated && !formula) throw invalid('Please define this figure again', [{ path: 'formula', code: 'REQUIRED' }]);
      if (writes && waiting.length && !b.replaceScheduled)
        throw err('CONFLICT', 'A saved change of this KPI starts later and would be lost', 409, { reason: 'SCHEDULED_CHANGE', version: waiting[0].version, effectiveFrom: waiting[0].effectiveFrom });
      const tIssues = writes ? thresholdIssues(thresholds, direction) : [];
      if (tIssues.length) throw invalid('The definition is not valid', tIssues);
      const active = b.active === undefined ? k.active : Boolean(b.active);
      if (active && !formula) throw invalid('Please define this figure again', [{ path: 'formula', code: 'REQUIRED' }]);
      if (active && !k.active) {
        const kept = liveVersions(k.versions, today).filter((v) => !writes || v.effectiveFrom! < start);
        const parts = [...kept.map((v) => v.formula), writes ? formula : null].flatMap((f) => Object.keys(f?.components ?? {}));
        const off = [...new Set(parts)].filter((x) => !all.some((y) => y.code === x && y.active));
        if (off.length)
          throw invalid(
            'A component is switched off',
            off.map((x) => ({ path: `formula.components.${x}`, code: 'INACTIVE' })),
          );
      }
      if (!active && k.active) {
        const types = targetTypes(c.tenantId).get(k.code);
        if (types) throw err('CONFLICT', 'This KPI is used by a target type', 409, { reason: 'IN_USE', targetTypes: types });
        assertNoComponent(
          k.code,
          all.filter((x) => x.active),
          today,
        );
      }
      if (writes && formula!.kind !== 'RATIO') assertNoComponent(k.code, all, start < today ? start : today);
      const before = {
        labels: k.labels,
        active: k.active,
        sortOrder: k.sortOrder,
        formula: k.definition.formula ?? null,
        direction: k.definition.direction ?? 'NONE',
        thresholds: k.definition.thresholds ?? null,
      };
      const version = k.version + 1;
      const definition: Record<string, unknown> = { ...k.definition };
      if (writes) {
        Object.assign(definition, { formula, direction });
        if (thresholds) definition.thresholds = thresholds;
        else delete definition.thresholds;
      }
      if (b.labels !== undefined) k.labels = labelsOf(b.labels);
      if (typeof b.sortOrder === 'number') k.sortOrder = b.sortOrder;
      k.active = active;
      if (!SEED.has(k.code) && writes) k.aggregation = AGGREGATION[formula!.kind];
      k.version = version;
      k.definition = definition;
      if (writes) writeVersion(k, version, formula!, direction, thresholds, start, reason, c.userId);
      audit(c.tenantId, c.userId, {
        action: restated ? 'kpi.definition_restated' : 'kpi.definition_updated',
        entityId: k.id,
        before,
        after: { labels: k.labels, active, sortOrder: k.sortOrder, formula: definition.formula ?? null, direction: definition.direction ?? 'NONE', thresholds: definition.thresholds ?? null },
        reason,
        metadata: {
          code: k.code,
          ...(writes ? { version, effectiveFrom: start } : {}),
          ...(writes && waiting.length ? { replacedScheduled: waiting.map((v) => ({ version: v.version, effectiveFrom: v.effectiveFrom })) } : {}),
        },
      });
      save();
      return view(c.tenantId, k, all, today);
    });
}

/** The figures mock (./figuresMock): each KPI as GET /admin/kpi-definitions shows it, and the organization's day. */
export function mockKpiViews(tenantId: string) {
  const all = kpisOf(tenantId);
  const today = todayOf(tenantId);
  return { today, kpis: all.map((k) => view(tenantId, k, all, today)) };
}

/** Dev hook (e2e): a KPI as the upgrade leaves one it could not translate — switched off, to be defined again. */
export function mockKpiNeedsDefinition(tenantId: string, code: string) {
  const k = kpisOf(tenantId).find((x) => x.code === code);
  if (!k) return;
  const { formula: _f, ...rest } = k.definition;
  k.definition = rest;
  k.active = false;
  k.version += 1;
  // its versions were written before Phase 11: no formula and no first day (definitions.ts versionOn skips them)
  k.versions = k.versions.map((v) => ({ ...v, effectiveFrom: null, formula: null }));
  save();
}
export const mockKpiDayAfter = (tenantId: string, n: number) => addDays(todayOf(tenantId), n);
/** Tests: forget every tenant's KPIs (the next read seeds them again). */
export function resetMockKpis() {
  state.tenants = {};
}
