/**
 * Phase 11 W1/W2: the figures routes of the in-browser mock (§8.2a, §8.2b) — to be replaced by `kpi-fix.json`.
 * It never makes up a number: the week before the mock's today answers the hand-calculated figures of §2.10
 * (./kpiFixture); every other period answers `value: null, reason: "BUILDING"` (and, by day, `NO_BASE` after today,
 * §2.8a), so a screen shows "—" and the reason, never 0. The demo maps onto the fixture (DECISIONS_LOG P11-W77):
 * ORG → the organization; any node → North; ME → A; the people of a list → A, B and C in name order, where C is the
 * first one whose account is not active (`key.inactive`). A caller without ORG scope is the Manager of North: C is
 * not open to them today, so North's lists say `hiddenPeople`, and GPS figures count only A and B (§2.8b: SCOPE,
 * PARTIAL, `hiddenPeople` on the value). Request checks are the server's: strict objects, 1–30 codes, unknown code, no
 * trend or breakdown by day for a KPI with period measures. Filters (§8.2b, ./filtersMock): options and accepted ids
 * are the same set; a filter narrows the fixture parts (a person of the cast → their parts, the top node → Root, any
 * other node → North); somebody outside the cast → BUILDING.
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { addDays } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockMasterValues } from '@/features/studio/mock';
import { mockPrimaryNodeOf, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { presetDays, trendSteps } from './period';
import { allowedBreakdowns, allowedBuckets, breakdownRequestIssues, valuesRequestIssues, type RequestIssue } from './requestRules';
import type { AnswerPeriod, BreakdownRowKey, KpiAnswerHead, KpiBreakdownRequest, KpiSubject, KpiUnit, KpiValue, KpiValuesRequest, OmitReason, Period } from './types';
import { PERIOD_PRESETS } from './types';
import { mockKpiViews } from './mock';
import { checkFigureFilters, mockFilterOptions, mockLayerFilterOptions } from './filtersMock';
import { CALENDAR_LAYER_KEYS, MAP_LAYER_KEYS } from './calendar/layerKeys';
import { reportFilterOptions } from './reports/reportsMock';
import { FIX_SUBJECT_PARTS, fixHasValue, fixSum, fixTarget, milsToDecimal, ratioToDecimal, type FixPart, type FixSubject } from './kpiFixture';

type Caller = { tenantId: string; userId: string };
const SURFACE_KEYS = ['dashboard.org.view', 'dashboard.team.view', 'report.standard.view'];
const VALUES_KEYS = ['codes', 'subject', 'filters', 'period', 'compare', 'bucket', 'targetType'];
const BREAKDOWN_KEYS = ['codes', 'subject', 'filters', 'period', 'compare', 'targetType', 'by', 'tree', 'q', 'sort', 'page', 'pageSize'];

const invalid = (issues: { path: string; code: string; params?: Record<string, unknown> }[]) =>
  new ApiError({ code: 'VALIDATION_FAILED', message: 'Request validation failed', status: 400, details: issues });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

function strict(body: unknown, keys: string[]): Record<string, unknown> {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const extra = Object.keys(b).filter((k) => !keys.includes(k));
  if (extra.length) throw invalid(extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })));
  if (!Array.isArray(b.codes) || !b.period || typeof b.period !== 'object') throw invalid([{ path: Array.isArray(b.codes) ? 'period' : 'codes', code: 'REQUIRED' }]);
  return b;
}

function answerPeriod(period: Period, today: string, weekStart: number): AnswerPeriod {
  if ('periodId' in period) throw new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });
  if ('preset' in period) {
    if (!(PERIOD_PRESETS as readonly string[]).includes(period.preset)) throw invalid([{ path: 'period.preset', code: 'NOT_ALLOWED' }]);
    const { from, to } = presetDays(period.preset, today, weekStart);
    const kind = period.preset === 'TODAY' || period.preset === 'YESTERDAY' ? 'DAY' : period.preset.endsWith('WEEK') ? 'WEEK' : period.preset.endsWith('MONTH') ? 'MONTH' : 'RANGE';
    return { from, to, kind, preset: period.preset, running: to >= today, closed: false };
  }
  const days = daysBetween(period.from, period.to);
  if (days > 366) throw invalid([{ path: 'period', code: 'OUT_OF_RANGE' }]);
  return { from: period.from, to: period.to, kind: days === 1 ? 'DAY' : 'RANGE', running: period.to >= today, closed: false };
}

export function installFiguresMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }) {
  /** The KPIs of the request as this caller may see them, in the order asked; the rest omitted with the first reason. */
  const resolve = (req: MockRequest, b: KpiValuesRequest | KpiBreakdownRequest, issues: RequestIssue[]) => {
    const c = auth.tenantCaller(req);
    const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
    if (issues.length) throw invalid(issues);
    const { today, kpis } = mockKpiViews(c.tenantId);
    const subject: KpiSubject & { code?: string; name?: string } = b.subject ?? chosenSubject(c.tenantId, c.userId, perms, today);
    // own figures need no surface key; anything else one of them (§8.2)
    const own = subject.kind === 'ME' || (subject.kind === 'USER' && subject.id === c.userId);
    if (!own && !SURFACE_KEYS.some((k) => perms.has(k)))
      throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { permission: 'report.standard.view', anyOf: SURFACE_KEYS } });
    const unknown = b.codes.filter((code) => !kpis.some((k) => k.code === code));
    if (unknown.length) throw new ApiError({ code: 'UNKNOWN_KPI', message: 'Unknown KPI', status: 400, details: unknown.map((code) => ({ path: 'codes', code: 'UNKNOWN_KPI', params: { code } })) });
    const mods = mockEnabledModules(c.tenantId);
    const asked = b.codes.map((code) => kpis.find((k) => k.code === code)!);
    const omitted: { code: string; reason: OmitReason }[] = [];
    const items = asked.filter((k) => {
      const reason: OmitReason | null = !k.active
        ? 'INACTIVE'
        : !k.formula
          ? 'NOT_DEFINED'
          : mods && k.modules.some((m) => !mods.has(m))
            ? 'MODULE'
            : k.requires.some((p) => !perms.has(p))
              ? 'PERMISSION'
              : null;
      if (reason) omitted.push({ code: k.code, reason });
      return !reason;
    });
    const weekStart = mockOrgCoreTenant(c.tenantId).settings.weekStart ?? 1;
    const period = answerPeriod(b.period, today, weekStart);
    const cast = castOf(c.tenantId, c.userId, perms);
    const now = new Date().toISOString();
    const head: KpiAnswerHead = {
      subject,
      period,
      currency: mockOrgCoreTenant(c.tenantId).settings.currency ?? 'INR',
      generatedAt: now,
      asOf: now,
      building: { from: addDays(period.to, 1) },
      omitted,
    };
    const base = (k: Item): Omit<KpiValue, 'value'> => ({
      code: k.code,
      label: k.labels.en ?? k.code,
      unit: k.unit as KpiUnit,
      direction: k.direction,
      definitionVersion: k.versionInForce ?? k.definitionVersion ?? 1,
      ...(b.compare ? { previous: null } : {}),
    });
    const building = (k: Item): KpiValue => ({ ...base(k), value: null, reason: 'BUILDING' });
    const fixtureWeek = presetDays('LAST_WEEK', today, weekStart);
    const fixture = period.from === fixtureWeek.from && period.to === fixtureWeek.to;
    const targetType = targetTypeOf(c.tenantId, b, asked, kpis);
    // §8.2a filters: not with a person's figures; every id one that the options offer (§8.2b), else 404
    const personSubject = subject.kind === 'ME' || subject.kind === 'USER';
    const filter = checkFigureFilters({ tenantId: c.tenantId, userId: c.userId, today, surfaces: SURFACE_KEYS.filter((k) => perms.has(k)) }, b.filters, personSubject);
    const r: Resolved = { c, head, items, base, building, today, weekStart, cast, targetType, filter };
    return { ...r, period, fixture, subject };
  };

  /** One cell by the server's rules (§2.8a "Not known against 0", §2.8b), from the fixture parts. */
  const cellOf = (r: Resolved, k: Item, parts: readonly FixPart[], o: { subject: FixSubject | null; day?: number; extraHidden?: readonly FixPart[]; inexact?: boolean }): KpiValue => {
    if (!o.subject) return r.building(k);
    const target = k.formula?.kind === 'TARGET';
    // filters that leave no whole fixture subject: the target of what is left is not in the fixture
    if (target && o.inexact) return r.building(k);
    const measure = target ? r.targetType?.kpiKey : k.code;
    if (!measure) return r.building(k);
    const gps = target ? r.targetType!.gps : k.requires.includes(GPS_KEY);
    const open = (p: FixPart) => r.cast.orgScope || OPEN_TO_MANAGER.has(p);
    const counted = gps ? parts.filter(open) : parts;
    const hiddenParts = gps ? [...parts.filter((p) => !open(p)), ...(o.extraHidden ?? [])] : [];
    const hidden = hiddenParts.some((p) => fixHasValue(measure, [p], o.day));
    const cell = fixSum(measure, counted, o.day);
    if (cell === null) return r.building(k);
    if (hidden && !fixHasValue(measure, counted, o.day)) return { ...r.base(k), value: null, reason: 'SCOPE', hiddenPeople: true };
    const flag = hidden ? { hiddenPeople: true as const } : {};
    const percent = k.unit === 'PERCENT';
    if (target) {
      const goal = fixTarget(o.subject, r.targetType!);
      const actual = typeof cell === 'number' ? cell : cell[0];
      if (goal === null) return { ...r.base(k), value: null, reason: 'NO_BASE', ...flag };
      // P11-C55: a node target with people left out has an actual and a target, never an achievement or a gap
      if (hidden && !PEOPLE.has(o.subject)) return { ...r.base(k), value: null, reason: 'PARTIAL', numerator: milsToDecimal(actual), denominator: milsToDecimal(goal), ...flag };
      const f = k.formula as { numerator?: Record<string, number>; denominator?: Record<string, number> };
      const side = (w: Record<string, number> | undefined) => (w?.target ?? 0) * goal + (w?.actual ?? 0) * actual;
      const value = f.denominator ? ratioToDecimal(side(f.numerator), side(f.denominator), percent) : milsToDecimal(side(f.numerator));
      const sides = { numerator: milsToDecimal(actual), denominator: milsToDecimal(goal) };
      if (value === null) return { ...r.base(k), value: null, reason: 'NO_BASE', ...sides, ...flag };
      return { ...r.base(k), value, ...sides, ...levelOf(k, value), ...flag };
    }
    if (typeof cell === 'number') return { ...r.base(k), value: milsToDecimal(cell), ...levelOf(k, milsToDecimal(cell)), ...flag };
    const value = ratioToDecimal(cell[0], cell[1], percent);
    const sides = { numerator: milsToDecimal(cell[0]), denominator: milsToDecimal(cell[1]) };
    // the server sends the base also without a value (0 ÷ 0 → NO_BASE with "0.00" and "0.00", kpi-fix.json)
    if (value === null) return { ...r.base(k), value: null, reason: 'NO_BASE', ...sides, ...flag };
    return { ...r.base(k), value, ...sides, ...levelOf(k, value), ...flag };
  };

  /** A period without fixture numbers: BUILDING; by day, a day after today has no value except planned work (§2.8a). */
  const dayCell = (r: Resolved, k: Item, day: string): KpiValue =>
    day > r.today && !(k.aggregation === 'SUM' && k.requires.length > 0 && k.requires.every((x) => x === PLAN_KEY)) ? { ...r.base(k), value: null, reason: 'NO_BASE' } : r.building(k);

  /** `hiddenPeople` of the answer: work of somebody not open today inside the subject (never with ORG scope). */
  const answerHidden = (r: Resolved, subjectParts: readonly FixPart[], listed: readonly FixPart[] | null) =>
    !r.cast.orgScope &&
    r.items.some((k) => {
      const measure = k.formula?.kind === 'TARGET' ? r.targetType?.kpiKey : k.code;
      return !!measure && subjectParts.some((p) => !OPEN_TO_MANAGER.has(p) && !(listed ?? []).includes(p) && fixHasValue(measure, [p]));
    });

  server
    .on('POST', '/kpis/values', (req) => {
      const b = strict(req.body, VALUES_KEYS) as unknown as KpiValuesRequest;
      const r = resolve(req, b, valuesRequestIssues(b));
      // the server: too many days for the step → OUT_OF_RANGE (DAY 92, WEEK and MONTH 366); DAY with period measures → NOT_ALLOWED
      const length = daysBetween(r.period.from, r.period.to);
      if (b.bucket && !allowedBuckets([], length).includes(b.bucket)) throw invalid([{ path: 'bucket', code: 'OUT_OF_RANGE', params: { maxDays: b.bucket === 'DAY' ? 92 : 366 } }]);
      if (b.bucket && !allowedBuckets(r.items, length).includes(b.bucket)) throw invalid([{ path: 'bucket', code: 'NOT_ALLOWED' }]);
      const n = narrowed(r, r.fixture ? subjectOf(r, r.subject) : null);
      const subject = n.subject;
      const parts = n.parts;
      // §8.2a Trend: days after today have no point (a breakdown by DAY has every day, see below)
      const days = dayList(r.period.from, r.period.to).filter((d) => d <= r.today);
      const items = r.items.map((k) => {
        const v = cellOf(r, k, parts, { subject, inexact: n.inexact });
        if (!b.bucket) return v;
        // a week or month: the fixture has days of one week only, so a single step over that week is its value; any other is being built
        if (b.bucket !== 'DAY') {
          const steps = trendSteps(r.period.from, r.period.to, b.bucket, r.today, r.weekStart);
          const whole = r.fixture && steps.length === 1;
          return { ...v, trend: steps.map((p) => (whole ? { ...p, value: v.value, ...(v.reason ? { reason: v.reason } : {}) } : { ...p, value: null, reason: 'BUILDING' as const })) };
        }
        const trend = days.map((d, i) => {
          const p = subject ? cellOf(r, k, parts, { subject, day: i, inexact: n.inexact }) : dayCell(r, k, d);
          return { point: { from: d, to: d, value: p.value, ...(p.reason ? { reason: p.reason } : {}) }, hidden: p.hiddenPeople === true };
        });
        // §2.8b: `hiddenPeople` on the value covers its value, `previous` and the points of its trend
        const hidden = v.hiddenPeople || trend.some((x) => x.hidden);
        return { ...v, ...(hidden ? { hiddenPeople: true as const } : {}), trend: trend.map((x) => x.point) };
      });
      const hidden = !!subject && (answerHidden(r, parts, null) || items.some((v) => v.hiddenPeople));
      return { ...r.head, ...(hidden ? { hiddenPeople: true } : {}), items };
    })
    .on('POST', '/kpis/breakdown', (req) => {
      const b = strict(req.body, BREAKDOWN_KEYS) as unknown as KpiBreakdownRequest;
      const r = resolve(req, b, breakdownRequestIssues(b));
      if (!allowedBreakdowns(r.items, r.subject.kind).includes(b.by)) throw invalid([{ path: 'by', code: 'NOT_ALLOWED' }]);
      // the rows follow the subject asked; the filters narrow what each row counts
      const asked = r.fixture ? subjectOf(r, r.subject) : null;
      const n = narrowed(r, asked);
      const subject = n.subject;
      const parts = n.parts;
      const within = (ps: readonly FixPart[]) => ps.filter((p) => parts.includes(p));
      type Row = { key: BreakdownRowKey; values: KpiValue[] };
      let rows: Row[] = [];
      let listed: FixPart[] | null = null;
      if (b.by === 'DAY') {
        rows = dayList(r.period.from, r.period.to).map((date, i) => ({
          key: { kind: 'DAY', date },
          values: r.items.map((k) => (subject ? cellOf(r, k, parts, { subject, day: i, inexact: n.inexact }) : dayCell(r, k, date))),
        }));
      } else if (b.by === 'CHILD_NODES' && asked === 'ORG') {
        // §2.8a CHILD_NODES of the organization: the top nodes of the tree; the demo's first top node is the
        // fixture's Root (A, B and C), work without a place (ORG_EXTRA) is in no row
        const top = mockTreeNodes(r.c.tenantId, b.tree ?? REPORTING_TREE).filter((n) => n.parentId === null && n.status === 'ACTIVE');
        const q = b.q?.toLowerCase();
        const root = top[0];
        listed = [];
        const inRoot = within(FIX_SUBJECT_PARTS.ROOT);
        if (root && inRoot.length && (!q || root.name.toLowerCase().includes(q) || root.code.toLowerCase().includes(q))) {
          listed = inRoot;
          rows = [
            { key: { kind: 'NODE', id: root.id, code: root.code, name: root.name }, values: r.items.map((k) => cellOf(r, k, inRoot, { subject: n.inexact ? subject : 'ROOT', inexact: n.inexact })) },
          ];
        }
      } else if (b.by === 'PEOPLE' && asked && subject && !PEOPLE.has(asked)) {
        const inSubject = (x: CastPerson) => within(PERSON_PARTS[x.letter]);
        const q = b.q?.toLowerCase();
        const people = r.cast.people.filter((x) => inSubject(x).length > 0 && (!q || x.name.toLowerCase().includes(q)));
        listed = people.flatMap(inSubject);
        rows = people.map((x) => ({
          key: { kind: 'USER', id: x.id, code: x.code, name: x.name, ...(x.inactive ? { inactive: true as const } : {}) },
          values: r.items.map((k) => cellOf(r, k, inSubject(x), { subject: x.letter })),
        }));
      }
      // §2.8a Total: the parts of all matching rows, calculated once; one unknown row makes it unknown
      const list = listed;
      const totals = r.items.map((k, i) => {
        if (b.by === 'DAY')
          return !subject || rows.some((x) => x.values[i].reason === 'BUILDING' || x.values[i].reason === 'RETENTION') ? r.building(k) : cellOf(r, k, parts, { subject, inexact: n.inexact });
        if (!list) return r.building(k);
        return cellOf(r, k, list, { subject, extraHidden: parts.filter((p) => !list.includes(p)), inexact: n.inexact });
      });
      if (b.sort) rows = sortRows(rows, b.sort, r.items);
      const page = b.page ?? 1;
      const pageSize = b.pageSize ?? 25;
      const hidden = !!subject && b.by === 'PEOPLE' && (answerHidden(r, parts, list) || totals.some((v) => v.hiddenPeople));
      return {
        ...r.head,
        ...(hidden ? { hiddenPeople: true } : {}),
        columns: r.items.map((k) => ({ code: k.code, label: k.labels.en ?? k.code, unit: k.unit, direction: k.direction })),
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        totals,
        pagination: { page, pageSize, total: rows.length },
      };
    })
    .on('GET', '/insights/filter-options', (req) => {
      const c = auth.tenantCaller(req);
      const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
      const { today, kpis } = mockKpiViews(c.tenantId);
      const surfaces = SURFACE_KEYS.filter((k) => perms.has(k));
      const mods = mockEnabledModules(c.tenantId);
      // B9: a calendar or a map has one set per layer, its key
      const layerKeys = req.query.get('for') === 'CALENDAR' ? CALENDAR_LAYER_KEYS : req.query.get('for') === 'MAP' ? MAP_LAYER_KEYS : null;
      if (req.query.get('for') === 'REPORT') return reportFilterOptions(c, req.query);
      // §3.3: a dashboard offers what at least one of its cards takes; here every option of the caller's dashboard keys
      if (req.query.get('for') === 'DASHBOARD') return mockLayerFilterOptions({ tenantId: c.tenantId, userId: c.userId, today, surfaces }, req.query);
      if (layerKeys) {
        const held = [...new Set(Object.values(layerKeys).map((x) => x.key))].filter((k) => perms.has(k));
        return mockLayerFilterOptions({ tenantId: c.tenantId, userId: c.userId, today, surfaces: held }, req.query);
      }
      return mockFilterOptions({ tenantId: c.tenantId, userId: c.userId, today, surfaces }, req.query, {
        known: (code) => kpis.some((k) => k.code === code),
        // one set per open figure: a held surface key + the figure's keys, its modules on (§8.2b)
        usable: (codes) => {
          const open = codes.map((code) => kpis.find((k) => k.code === code)!).filter((k) => k.active && k.formula);
          const off = open.some((k) => mods && k.modules.some((m) => !mods.has(m)));
          const ok = surfaces.length > 0 && open.some((k) => !(mods && k.modules.some((m) => !mods.has(m))) && k.requires.every((p) => perms.has(p)));
          return ok ? 'OK' : off && surfaces.length ? 'MODULE' : 'FORBIDDEN';
        },
      });
    });
}

type Item = ReturnType<typeof mockKpiViews>['kpis'][number];
type Resolved = {
  c: Caller;
  head: KpiAnswerHead;
  items: Item[];
  base: (k: Item) => Omit<KpiValue, 'value'>;
  building: (k: Item) => KpiValue;
  today: string;
  weekStart: number;
  cast: Cast;
  targetType: FixTargetType | null;
  filter: ReturnType<typeof checkFigureFilters>;
};
type Person = 'A' | 'B' | 'C';
type CastPerson = { letter: Person; id: string; code: string | null; name: string; inactive: boolean };
type Cast = { orgScope: boolean; people: CastPerson[]; hiddenIds: Set<string> };
type FixTargetType = { code: string; kpiKey: string; gps: boolean };

const GPS_KEY = 'gps.timeline.view';
const PLAN_KEY = 'plan.record.view';
const PERSON_PARTS: Record<Person, readonly FixPart[]> = { A: ['A'], B: ['B'], C: ['C_N', 'C_S'] };
/** The Manager of North sees A and B today; C moved to South (§2.10a). */
const OPEN_TO_MANAGER = new Set<FixPart>(['A', 'B', 'ORG_EXTRA']);
const PEOPLE = new Set<FixSubject>(['A', 'B', 'C']);

/**
 * §8.2a sort of breakdown rows: by a KPI's value, by name or by date; rows without a value last in both directions;
 * equal values by name, then id.
 */
function sortRows<R extends { key: BreakdownRowKey; values: KpiValue[] }>(rows: R[], sort: NonNullable<KpiBreakdownRequest['sort']>, items: readonly Item[]): R[] {
  const name = (r: R) => (r.key.kind === 'DAY' ? r.key.date : `${r.key.name}\u0000${r.key.id}`);
  const sign = sort.dir === 'DESC' ? -1 : 1;
  if (sort.by !== 'VALUE') return [...rows].sort((x, y) => sign * name(x).localeCompare(name(y)));
  const i = items.findIndex((k) => k.code === sort.code);
  if (i < 0) throw invalid([{ path: 'sort.code', code: 'NOT_IN_LIST' }]);
  const valueOf = (r: R) => r.values[i]?.value ?? null;
  return [...rows].sort((x, y) => {
    const a = valueOf(x);
    const b = valueOf(y);
    if (a === null || b === null) return a === b ? name(x).localeCompare(name(y)) : a === null ? 1 : -1;
    return sign * (Number(a) - Number(b)) || name(x).localeCompare(name(y));
  });
}

function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function levelOf(k: Item, value: string): { level?: KpiValue['level'] } {
  if (!k.thresholds || k.direction === 'NONE') return {};
  const v = Number(value);
  const reached = (limit: number) => (k.direction === 'UP' ? v >= limit : v <= limit);
  return { level: reached(k.thresholds.good) ? 'GOOD' : reached(k.thresholds.warn) ? 'WARN' : 'LOW' };
}

/**
 * P11-C40 (§8.2a v2.5): without a subject the server tries, in this order, the organization (a surface key with ORG
 * scope), my primary node of the reporting tree, of the territory tree (a key with that subtree scope), then myself —
 * the answer names the one it used.
 */
function chosenSubject(tenantId: string, userId: string, perms: ReadonlySet<string>, today: string): KpiSubject & { code?: string; name?: string } {
  const scopes = new Set(SURFACE_KEYS.filter((k) => perms.has(k)).map((k) => authzOf(tenantId, userId).scopesByPermission[k]?.dataScope));
  if (scopes.has('ORG')) return { kind: 'ORG' };
  for (const [scope, tree] of [
    ['REPORTING_SUBTREE', REPORTING_TREE],
    ['TERRITORY_SUBTREE', TERRITORY_TREE],
  ] as const) {
    const nodeId = scopes.has(scope) ? mockPrimaryNodeOf(tenantId, userId, tree, today) : null;
    const node = nodeId ? mockTreeNodes(tenantId, tree).find((n) => n.id === nodeId) : undefined;
    if (node) return { kind: 'NODE', id: node.id, code: node.code, name: node.name };
  }
  const me = mockTenantUsers(tenantId).find((u) => u.id === userId);
  return { kind: 'ME', ...(me ? { id: me.id, ...(me.employeeCode ? { code: me.employeeCode } : {}), name: me.name } : {}) } as KpiSubject & { code?: string; name?: string };
}

/** The demo's people as the fixture's A, B and C (see the head of this file). */
function castOf(tenantId: string, userId: string, perms: ReadonlySet<string>): Cast {
  const surface = SURFACE_KEYS.find((k) => perms.has(k)) ?? SURFACE_KEYS[0];
  const orgScope = authzOf(tenantId, userId).scopesByPermission[surface]?.dataScope === 'ORG';
  const users = mockTenantUsers(tenantId)
    .filter((u) => u.id !== userId)
    .sort((x, y) => x.name.localeCompare(y.name));
  const person = (letter: Person, u: (typeof users)[number]): CastPerson => ({ letter, id: u.id, code: u.employeeCode ?? null, name: u.name, inactive: u.status !== 'ACTIVE' });
  const active = users.filter((u) => u.status === 'ACTIVE');
  const known = (x: CastPerson | null): x is CastPerson => !!x;
  if (orgScope) {
    const [a, b, third] = active;
    const c = users.find((u) => u.status !== 'ACTIVE') ?? third;
    return { orgScope, people: [a ? person('A', a) : null, b ? person('B', b) : null, c ? person('C', c) : null].filter(known), hiddenIds: new Set() };
  }
  const visible = mockVisibleUsers(tenantId, userId, surface);
  const [a, b] = active.filter((u) => visible === 'ALL' || visible.has(u.id));
  return {
    orgScope,
    people: [a ? person('A', a) : null, b ? person('B', b) : null].filter(known),
    hiddenIds: new Set(users.filter((u) => visible !== 'ALL' && !visible.has(u.id)).map((u) => u.id)),
  };
}

/**
 * The fixture parts of the subject narrowed by the filters: a person of the cast → their parts, the top node → Root,
 * any other node → North (as a subject). A filter that names somebody outside the cast leaves numbers the fixture does
 * not have → BUILDING. `inexact`: no whole fixture subject is left, so a target is not known.
 */
function narrowed(r: Resolved, subject: FixSubject | null): { subject: FixSubject | null; parts: FixPart[]; inexact: boolean } {
  if (!subject) return { subject: null, parts: [], inexact: false };
  let parts: FixPart[] = [...FIX_SUBJECT_PARTS[subject]];
  const named: FixSubject[] = [];
  const { userIds, nodes } = r.filter;
  if (userIds) {
    if ([...userIds].some((id) => !r.cast.people.some((x) => x.id === id))) return { subject: null, parts: [], inexact: false };
    const people = r.cast.people.filter((x) => userIds.has(x.id));
    const theirs = new Set(people.flatMap((x) => PERSON_PARTS[x.letter]));
    parts = parts.filter((p) => theirs.has(p));
    named.push(...people.map((x) => x.letter));
  }
  for (const node of nodes) {
    const f: FixSubject = node.top ? 'ROOT' : 'NORTH';
    parts = parts.filter((p) => FIX_SUBJECT_PARTS[f].includes(p));
    named.push(f);
  }
  if (!userIds && !nodes.length) return { subject, parts, inexact: false };
  const same = (x: FixSubject) => FIX_SUBJECT_PARTS[x].length === parts.length && FIX_SUBJECT_PARTS[x].every((p) => parts.includes(p));
  const exact = [subject, ...named].find(same);
  return { subject: exact ?? subject, parts, inexact: !exact };
}

/** The subject in the fixture; a person the caller can't see → 404 like the server (§2.8). */
function subjectOf(r: Resolved, s: KpiSubject): FixSubject | null {
  if (s.kind === 'ME') return 'A';
  if (s.kind === 'ORG') {
    if (!r.cast.orgScope) throw new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });
    return 'ORG';
  }
  if (s.kind === 'NODE') return 'NORTH';
  if (s.id === r.c.userId) return 'A';
  if (r.cast.hiddenIds.has(s.id)) throw new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });
  return r.cast.people.find((x) => x.id === s.id)?.letter ?? null;
}

/** §8.2a: a TARGET KPI needs a target type of the list `target_type`; GPS when its KPI uses a GPS measure (§2.8b). */
function targetTypeOf(tenantId: string, b: KpiValuesRequest | KpiBreakdownRequest, asked: readonly Item[], kpis: readonly Item[]): FixTargetType | null {
  const needs = asked.find((k) => k.formula?.kind === 'TARGET');
  if (!needs) return null;
  if (!b.targetType) throw invalid([{ path: 'targetType', code: 'REQUIRED', params: { code: needs.code } }]);
  const m = mockMasterValues(tenantId, 'target_type').find((x) => x.code === b.targetType && x.active);
  const kpiKey = typeof m?.metadata.kpiKey === 'string' ? m.metadata.kpiKey : null;
  if (!m || !kpiKey) throw invalid([{ path: 'targetType', code: 'NOT_IN_LIST', params: { list: 'target_type' } }]);
  return { code: m.code, kpiKey, gps: kpis.find((k) => k.code === kpiKey)?.requires.includes(GPS_KEY) ?? false };
}
