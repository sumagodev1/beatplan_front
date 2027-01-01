/**
 * Phase 11 W3: the dashboards mock (B5), by B5's rules on phase-11-back-b5 f11bfef
 * (src/insights/dashboards/*, src/insights/widgets/catalogue.ts):
 * - templates by `match` (key, scope of that key, limited depth, role template), active and on the WEB surface, by
 *   priority; nobody is without one (EMPLOYEE);
 * - a card is shown when its catalogue keys and module are held, plus the organization's extra keys; a card about
 *   figures when one of its figures may be seen;
 * - my choice: ids that are no card of mine are refused (NOT_IN_LIST, DUPLICATE); cards not named follow in the
 *   organization's order;
 * - a card's data: everything is checked again, whatever is wrong is 404; filters the card cannot use come back in
 *   `filterIgnored`; settings in the request are 400 (strict);
 * - the organization's settings: version (409 CONFLICT), reason, at most `maxWidgets` cards, reset to the default.
 * Figures come from the figures mock (POST /kpis/values, /kpis/breakdown), work cards from the field-work records.
 * The cards of targets (P11-B217) ask the planning mock's achievement route, as the server asks its own service.
 * Cards whose records the web mock does not hold (approvals, exceptions, replanning, issues, the live map, my target)
 * answer their shape with nothing in it (P11-W83).
 */
import { loadJSON, saveJSON } from '@/store/persist';
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { uuid } from '@/lib/utils';
import { orgDayOf } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockFieldRecords } from '@/features/fieldwork/mock';
import { mockPrimaryNodeOf, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { achievementRule, achievementTone, type KpiLimits } from '@/features/planning/policy';
import { EXCEPTION_KINDS } from '@/features/planning/schemas';
import type { Tone } from '@/types';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { presetDays } from '../period';
import { PERIOD_PRESETS, type Period } from '../types';
import { mockKpiState } from '../mock';
import { mockMasterValues } from '@/features/studio/mock';
import {
  ATTENDANCE_TODAY_STATES,
  DASHBOARD_ALERTS,
  DASHBOARD_FILTERS,
  ORG_COUNT_KEYS,
  WIDGETS,
  type CatalogueEntry,
  type ConfigField,
  type DashboardFilter,
  type DashboardLayout,
  type DashboardSurface,
  type DashboardTemplate,
  type TemplateMatch,
  type TemplateWidget,
  type WidgetKey,
  type WidgetSize,
  type WidgetTargetAchievement,
} from './types';

type Caller = { tenantId: string; userId: string };
type L3 = { en: string; hi: string; mr: string };
type Issue = { path: string; code: string; params?: Record<string, unknown> };
const L = (en: string, hi: string, mr: string): L3 => ({ en, hi, mr });
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const notFound = () => err('NOT_FOUND', 'Not found', 404);
const invalid = (message: string, issues: Issue[]) => err('VALIDATION_FAILED', message, 400, issues);

/* ───────────── the catalogue (server: widgets/catalogue.ts) ───────────── */

const P = {
  employee: 'employee.record.view',
  device: 'device.record.view',
  customer: 'customer.record.view',
  visit: 'visit.record.view',
  attendance: 'att.record.view',
  orgView: 'dashboard.org.view',
  teamView: 'dashboard.team.view',
  manage: 'dashboard.template.manage',
  territory: 'territory.node.view',
  approvals: 'approval.inbox.view',
  team: 'team.record.view',
  beat: 'beat.record.view',
  plan: 'plan.record.view',
  target: 'target.record.view',
  exception: 'exception.record.view',
  issue: 'issue.record.view',
  gpsLive: 'gps.live.view',
  gpsAlert: 'gps.alert.view',
  task: 'task.record.view',
};
const DASHBOARD_KEYS = [P.orgView, P.teamView];
type AlertKey = (typeof DASHBOARD_ALERTS)[number];
type CountKey = (typeof ORG_COUNT_KEYS)[number];
const ALERT_ACCESS: Record<AlertKey, { requires: string; module: string }> = {
  TASKS_OVERDUE: { requires: P.task, module: 'tasks' },
  APPROVALS_LATE: { requires: P.approvals, module: 'approvals' },
  GPS_SILENT: { requires: P.gpsAlert, module: 'gps_tracking' },
  DEVICES_TO_CHECK: { requires: P.device, module: 'gps_tracking' },
  VISITS_MISSED: { requires: P.exception, module: 'beat_planning' },
  VISITS_FLAGGED: { requires: P.visit, module: 'visits' },
};
/** Alerts counted over some days back. */
const ALERT_DAYS: AlertKey[] = ['VISITS_MISSED', 'VISITS_FLAGGED'];
const COUNT_ACCESS: Record<CountKey, { requires: string; module: string | null }> = {
  EMPLOYEES_ACTIVE: { requires: P.employee, module: null },
  EMPLOYEES_INACTIVE: { requires: P.employee, module: null },
  TEAMS: { requires: P.team, module: null },
  TERRITORIES: { requires: P.territory, module: null },
  CUSTOMERS: { requires: P.customer, module: 'customers' },
  BEATS: { requires: P.beat, module: 'beat_planning' },
};
const REPLANNING_TRIGGERS = ['MANUAL', 'LEAVE', 'NO_CHECK_IN'];
const TREND_CODES = ['planned_visits', 'completed_visits', 'missed_visits'];

type Field = Omit<ConfigField, 'default'>;
const F = {
  codes: (max: number): Field => ({ key: 'codes', type: 'KPIS', labels: L('Figures', 'आँकड़े', 'आकडे'), min: 1, max }),
  code: { key: 'code', type: 'KPI', labels: L('Figure', 'आँकड़ा', 'आकडा') } as Field,
  period: { key: 'period', type: 'CHOICE', labels: L('Own period', 'अपनी अवधि', 'स्वतःचा कालावधी'), options: [...PERIOD_PRESETS] } as Field,
  length: { key: 'length', type: 'INT', labels: L('Rows', 'पंक्तियाँ', 'ओळी'), min: 5, max: 20 } as Field,
  targetType: { key: 'targetType', type: 'CHOICE', labels: L('Type of target', 'लक्ष्य का प्रकार', 'लक्ष्याचा प्रकार') } as Field,
  window: { key: 'windowDays', type: 'INT', labels: L('Days back', 'पिछले दिन', 'मागील दिवस'), min: 1, max: 7 } as Field,
};

type Entry = {
  labels: L3;
  requires: string[];
  anyOf?: string[];
  module: string | null;
  filters: DashboardFilter[];
  fields: Field[];
  /** The settings with their defaults. */
  defaults: Record<string, unknown>;
  own?: true;
  codes?: (config: Record<string, unknown>) => string[];
  period?: true;
};
const PEOPLE: DashboardFilter[] = ['nodeId', 'territoryNodeId', 'teamId', 'userId'];
const ALL: DashboardFilter[] = [...PEOPLE, 'customerId'];
const codesOf = (c: Record<string, unknown>) => (Array.isArray(c.codes) ? (c.codes as string[]) : []);
const LENGTH = { length: 10 };
const ownCard = (labels: L3, module: string | null, extra: Partial<Entry> = {}): Entry => ({ labels, requires: [], module, filters: [], fields: [], defaults: {}, own: true, ...extra });

const CATALOGUE: Record<WidgetKey, Entry> = {
  kpi_row: {
    labels: L('Key figures', 'मुख्य आँकड़े', 'मुख्य आकडे'),
    requires: [],
    module: null,
    filters: PEOPLE,
    fields: [F.codes(8), F.targetType, F.period],
    defaults: { codes: ['planned_visits', 'completed_visits'], period: null, targetType: null },
    codes: codesOf,
    period: true,
  },
  org_counts: {
    labels: L('Organization at a glance', 'संगठन एक नज़र में', 'संस्था एका नजरेत'),
    requires: [],
    module: null,
    filters: ['nodeId', 'territoryNodeId'],
    fields: [{ key: 'counts', type: 'COUNTS', labels: L('Figures', 'आँकड़े', 'आकडे'), options: [...ORG_COUNT_KEYS] }],
    defaults: { counts: [...ORG_COUNT_KEYS] },
  },
  attendance_today: { labels: L('Attendance today', 'आज की उपस्थिति', 'आजची उपस्थिती'), requires: [P.attendance], module: 'attendance', filters: PEOPLE, fields: [F.length], defaults: LENGTH },
  absent_today: { labels: L('Not here today', 'आज अनुपस्थित', 'आज अनुपस्थित'), requires: [P.attendance], module: 'attendance', filters: PEOPLE, fields: [F.length], defaults: LENGTH },
  visits_today: { labels: L('Visits today', 'आज की विज़िट', 'आजच्या भेटी'), requires: [P.visit], module: 'visits', filters: ALL, fields: [], defaults: {} },
  missed_today: {
    labels: L('Missed visits', 'छूटी हुई विज़िट', 'चुकलेल्या भेटी'),
    requires: [P.exception],
    module: 'beat_planning',
    filters: ALL,
    fields: [F.window, F.length],
    defaults: { windowDays: 1, ...LENGTH },
  },
  visit_trend: {
    labels: L('Visits over time', 'समय के साथ विज़िट', 'कालानुसार भेटी'),
    requires: [P.visit, P.plan],
    module: 'visits',
    filters: PEOPLE,
    fields: [{ key: 'bucket', type: 'CHOICE', labels: L('Steps', 'चरण', 'टप्पे'), options: ['DAY', 'WEEK'] }, F.period],
    defaults: { bucket: 'DAY', period: null },
    codes: () => TREND_CODES,
    period: true,
  },
  coverage: {
    labels: L('Coverage', 'कवरेज', 'कव्हरेज'),
    requires: [P.customer],
    module: 'customers',
    filters: ALL,
    fields: [F.period],
    defaults: { period: null },
    codes: () => ['coverage_pct'],
    period: true,
  },
  target_achievement: {
    labels: L('Targets', 'लक्ष्य', 'लक्ष्ये'),
    requires: [P.target],
    module: 'targets',
    filters: PEOPLE,
    fields: [
      { ...F.targetType, key: 'types', type: 'KINDS', min: 0 },
      { key: 'periodKind', type: 'CHOICE', labels: L('Period', 'अवधि', 'कालावधी'), options: ['MONTH', 'WEEK'] },
    ],
    defaults: { types: [], periodKind: 'MONTH' },
    period: true,
  },
  target_trend: {
    labels: L('Targets by month', 'महीनेवार लक्ष्य', 'महिन्यानुसार लक्ष्ये'),
    requires: [P.target],
    module: 'targets',
    filters: PEOPLE,
    fields: [
      { ...F.targetType, key: 'type' },
      { key: 'months', type: 'INT', labels: L('Months', 'महीने', 'महिने'), min: 3, max: 12 },
    ],
    defaults: { type: null, months: 6 },
  },
  node_comparison: {
    labels: L('Comparison', 'तुलना', 'तुलना'),
    requires: [],
    module: null,
    filters: PEOPLE,
    fields: [{ key: 'tree', type: 'CHOICE', labels: L('Structure', 'संरचना', 'रचना'), options: ['ORG_REPORTING', 'TERRITORY'] }, F.codes(4), F.period],
    defaults: { tree: 'ORG_REPORTING', codes: ['visit_adherence_pct', 'completed_visits', 'missed_visits'], period: null },
    codes: codesOf,
    period: true,
  },
  ranking: {
    labels: L('Ranking', 'रैंकिंग', 'क्रमवारी'),
    requires: [],
    anyOf: [P.employee, P.attendance],
    module: null,
    filters: PEOPLE,
    fields: [
      F.code,
      { key: 'direction', type: 'CHOICE', labels: L('Order', 'क्रम', 'क्रम'), options: ['FIRST', 'LAST'] },
      F.length,
      { key: 'minBase', type: 'INT', labels: L('Smallest base', 'न्यूनतम आधार', 'किमान आधार'), min: 0, max: 1000 },
      F.period,
    ],
    defaults: { code: 'visit_adherence_pct', direction: 'FIRST', ...LENGTH, minBase: 5, period: null },
    codes: (c) => [String(c.code)],
    period: true,
  },
  team_live: {
    labels: L('In the field now', 'अभी फ़ील्ड में', 'आत्ता फील्डवर'),
    requires: [],
    anyOf: [P.gpsLive, P.attendance, P.visit],
    module: null,
    filters: PEOPLE,
    fields: [{ key: 'depth', type: 'INT', labels: L('Levels below me', 'मेरे नीचे के स्तर', 'माझ्याखालील स्तर'), min: 1, max: 6 }],
    defaults: { depth: 2 },
  },
  approvals_waiting: { labels: L('Waiting for my approval', 'मेरी स्वीकृति की प्रतीक्षा में', 'माझ्या मंजुरीच्या प्रतीक्षेत'), requires: [P.approvals], module: 'approvals', filters: [], fields: [], defaults: {} },
  exceptions_open: {
    labels: L('Open exceptions', 'खुले अपवाद', 'खुले अपवाद'),
    requires: [P.exception],
    module: 'beat_planning',
    filters: ALL,
    fields: [{ key: 'kinds', type: 'KINDS', labels: L('Kinds', 'प्रकार', 'प्रकार'), options: [...EXCEPTION_KINDS] }],
    defaults: { kinds: [...EXCEPTION_KINDS] },
  },
  replanning_actions: {
    labels: L('Replanning to decide', 'पुनर्योजना पर निर्णय बाकी', 'पुनर्नियोजनावर निर्णय बाकी'),
    requires: [P.exception],
    module: 'beat_planning',
    filters: ALL,
    fields: [{ key: 'kinds', type: 'KINDS', labels: L('Kinds', 'प्रकार', 'प्रकार'), options: REPLANNING_TRIGGERS }, F.length],
    defaults: { kinds: [...REPLANNING_TRIGGERS], ...LENGTH },
  },
  open_issues: { labels: L('Open issues', 'खुली समस्याएँ', 'खुल्या समस्या'), requires: [P.issue], module: 'beat_planning', filters: ALL, fields: [], defaults: {} },
  tasks_open: { labels: L('Open tasks', 'खुले कार्य', 'खुली कामे'), requires: [P.task], module: 'tasks', filters: ALL, fields: [], defaults: {} },
  alerts: {
    labels: L('Alerts', 'अलर्ट', 'सूचना'),
    requires: [],
    module: null,
    filters: PEOPLE,
    fields: [{ key: 'alerts', type: 'ALERTS', labels: L('Alerts', 'अलर्ट', 'सूचना'), options: [...DASHBOARD_ALERTS], min: 1, max: 7 }],
    defaults: { alerts: DASHBOARD_ALERTS.map((alert) => ({ alert, windowDays: 1 })) },
  },
  live_map: { labels: L('Live map', 'लाइव मैप', 'लाइव्ह नकाशा'), requires: [P.gpsLive], module: 'gps_tracking', filters: ALL, fields: [], defaults: {} },
  my_beat_today: ownCard(L('My beat today', 'आज की मेरी बीट', 'आजची माझी बीट'), 'visits'),
  my_visits: ownCard(L('My visits', 'मेरी विज़िट', 'माझ्या भेटी'), 'visits'),
  my_tasks: ownCard(L('My tasks', 'मेरे कार्य', 'माझी कामे'), 'tasks'),
  my_target: ownCard(L('My target', 'मेरा लक्ष्य', 'माझे लक्ष्य'), 'targets', { period: true }),
  my_kpis: ownCard(L('My figures', 'मेरे आँकड़े', 'माझे आकडे'), null, {
    fields: [F.codes(8), F.period],
    defaults: { codes: ['sales_value', 'collection_value', 'visit_adherence_pct', 'coverage_pct'], period: null },
    codes: codesOf,
    period: true,
  }),
  my_pending_work: ownCard(L('My pending work', 'मेरा बाकी काम', 'माझे प्रलंबित काम'), null),
  my_attendance: ownCard(L('My attendance', 'मेरी उपस्थिति', 'माझी उपस्थिती'), 'attendance'),
};

/** Settings whose options are the organization's types of target. */
const TARGET_TYPE_FIELDS: ReadonlySet<string> = new Set(['targetType', 'type', 'types']);
const targetTypes = (tenantId: string) => mockMasterValues(tenantId, 'target_type').filter((x) => x.active);

/** An item of the achievement route: the judgement is added by the card. */
type TargetItem = Omit<WidgetTargetAchievement['items'][number], 'direction' | 'level'>;
type TargetAnswer = { periodStart: string; periodEnd: string; subjectName: string | null; frozen: boolean; items: TargetItem[] };
const TONE_LEVEL: Partial<Record<Tone, 'GOOD' | 'WARN' | 'LOW'>> = { green: 'GOOD', amber: 'WARN', red: 'LOW' };
const round2 = (n: number) => Math.round(n * 100) / 100;
/** The item of one type; several owners are added up as the server does (`sumOfTargets`): a mean cannot be added. */
function together(parts: readonly TargetItem[][], code: string, sum: boolean): TargetItem | null {
  const list = parts.flatMap((p) => p.filter((i) => i.typeCode === code));
  const first = list[0];
  if (!first) return null;
  const explained = (i: TargetItem): TargetItem => (i.achievementPct === null && !i.reason ? { ...i, reason: 'NO_BASE' } : i);
  if (!sum) return explained(first);
  const none = { typeCode: code, type: first.type, target: null, planned: null, actual: null, gap: null, achievementPct: null };
  if (first.type.aggregation === 'AVG') return { ...none, reason: 'NO_BASE' };
  const total = (key: 'target' | 'planned' | 'actual') => {
    const known = list.flatMap((i) => i[key] ?? []);
    return known.length ? round2(known.reduce((a, b) => a + b, 0)) : null;
  };
  const [target, actual] = [total('target'), total('actual')];
  const gap = target === null || actual === null ? null : round2(target - actual);
  const pct = target && actual !== null ? round2((actual / target) * 100) : null;
  return explained({ ...none, target, planned: total('planned'), actual, gap, achievementPct: pct !== null && gap! > 0 ? Math.min(pct, 99.99) : pct });
}

/* ───────────── the templates (server: dashboards/defaults.ts) ───────────── */

type SeedCard = [WidgetKey, WidgetSize, Record<string, unknown>?, L3?];
type Seed = { key: string; labels: L3; surface: DashboardSurface; match: TemplateMatch; priority: number; widgets: SeedCard[] };
const kpis = (codes: string[], labels?: L3): SeedCard => ['kpi_row', 'FULL', { codes }, labels];
const FALLBACK = 'EMPLOYEE';
const DEFAULT_PERIOD = 'THIS_MONTH';
/** The server's limit of cards, sent to the settings screen in `maxWidgets`. */
const MAX_WIDGETS = 20;
const SEEDS: Seed[] = [
  {
    key: 'ORG_ADMIN',
    labels: L('Organization', 'संगठन', 'संस्था'),
    surface: 'WEB',
    match: { permission: P.orgView, roleTemplateKeys: ['ORG_ADMIN'] },
    priority: 10,
    widgets: [
      ['org_counts', 'FULL'],
      ['attendance_today', 'M'],
      ['team_live', 'M'],
      kpis(['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'carry_forward_count'], L('Visits', 'विज़िट', 'भेटी')),
      ['visit_trend', 'L'],
      ['coverage', 'M'],
      ['target_achievement', 'L'],
      ['node_comparison', 'L', undefined, L('Team performance', 'टीम का प्रदर्शन', 'टीमची कामगिरी')],
      kpis(['collection_value', 'sales_value', 'new_customers'], L('Business', 'व्यवसाय', 'व्यवसाय')),
      ['tasks_open', 'S'],
      ['approvals_waiting', 'S'],
      ['open_issues', 'S'],
      ['alerts', 'M'],
    ],
  },
  {
    key: 'BUSINESS_HEAD',
    labels: L('Business', 'व्यवसाय', 'व्यवसाय'),
    surface: 'BOTH',
    match: { permission: P.orgView },
    priority: 20,
    widgets: [
      ['target_achievement', 'L'],
      kpis(['target_achievement_pct', 'gap', 'coverage_pct', 'productive_visit_pct', 'sales_value', 'collection_value']),
      ['node_comparison', 'L', { tree: 'TERRITORY' }, L('Territories', 'क्षेत्र', 'प्रदेश')],
      ['target_trend', 'L'],
      ['attendance_today', 'M'],
      ['team_live', 'M'],
      ['tasks_open', 'S'],
      ['ranking', 'M'],
      ['exceptions_open', 'M'],
    ],
  },
  {
    key: 'REGIONAL',
    labels: L('My region', 'मेरा क्षेत्र', 'माझा प्रदेश'),
    surface: 'BOTH',
    match: { permission: P.teamView, scopes: ['TERRITORY_SUBTREE'] },
    priority: 30,
    widgets: [
      ['node_comparison', 'L', { tree: 'TERRITORY' }, L('Areas', 'इलाके', 'विभाग')],
      ['target_achievement', 'L'],
      ['coverage', 'M'],
      ['attendance_today', 'M'],
      ['exceptions_open', 'M'],
      kpis(['visit_adherence_pct', 'productive_visit_pct', 'missed_visits', 'carry_forward_count']),
      ['ranking', 'M'],
      ['approvals_waiting', 'S'],
    ],
  },
  {
    key: 'TEAM_LEADER',
    labels: L('My team today', 'आज मेरी टीम', 'आज माझी टीम'),
    surface: 'BOTH',
    match: { permission: P.teamView, limitedDepth: true },
    priority: 40,
    widgets: [['visits_today', 'M'], kpis(['visit_adherence_pct']), ['absent_today', 'M'], ['missed_today', 'M'], ['replanning_actions', 'M'], ['team_live', 'M'], ['ranking', 'M']],
  },
  {
    key: 'MANAGER',
    labels: L('My team', 'मेरी टीम', 'माझी टीम'),
    surface: 'BOTH',
    match: { permission: P.teamView, scopes: ['REPORTING_SUBTREE', 'ORG'] },
    priority: 50,
    widgets: [
      ['team_live', 'M'],
      ['attendance_today', 'M'],
      ['visits_today', 'M'],
      kpis(['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'visit_adherence_pct', 'productive_visit_pct']),
      ['visit_trend', 'L'],
      ['target_achievement', 'L'],
      ['ranking', 'M'],
      ['approvals_waiting', 'S'],
      ['alerts', 'M'],
    ],
  },
  {
    key: 'EMPLOYEE',
    labels: L('My day', 'मेरा दिन', 'माझा दिवस'),
    surface: 'BOTH',
    match: {},
    priority: 90,
    widgets: [
      ['my_beat_today', 'M'],
      ['my_visits', 'S'],
      ['my_tasks', 'S'],
      ['my_target', 'M'],
      ['my_kpis', 'FULL'],
      ['my_pending_work', 'S'],
      ['my_attendance', 'S'],
    ],
  },
];

/* ───────────── state ───────────── */

type MTemplate = {
  id: string;
  key: string;
  labels: { en?: string; hi?: string; mr?: string };
  surface: DashboardSurface;
  match: TemplateMatch;
  priority: number;
  active: boolean;
  version: number;
  widgets: TemplateWidget[];
};
type Preset = (typeof PERIOD_PRESETS)[number];
type Choice = { hidden: string[]; order: string[]; period: Preset | null };
type TState = { templates: MTemplate[]; choices: Record<string, Choice> };
const KEY = 'mockDashboards';
let state: Record<string, TState> = {};
let persist = true;
const save = () => persist && saveJSON(KEY, state);
/** Tests: every organization starts again from the default templates. */
export function resetMockDashboards() {
  state = {};
}

const configOf = (widget: WidgetKey, stored: Record<string, unknown> | undefined) => ({ ...CATALOGUE[widget].defaults, ...(stored ?? {}) });
const fromSeed = (s: Seed): MTemplate => ({
  id: uuid(),
  key: s.key,
  labels: s.labels,
  surface: s.surface,
  match: s.match,
  priority: s.priority,
  active: true,
  version: 1,
  widgets: s.widgets.map(([widget, size, config, labels]) => ({
    id: uuid(),
    widget,
    labels: labels ?? null,
    enabled: true,
    size,
    surface: 'BOTH',
    config: configOf(widget, config),
    extraPermissions: [],
  })),
});
const tenantState = (tenantId: string): TState => (state[tenantId] ??= { templates: SEEDS.map(fromSeed), choices: {} });
/** Differs from the default (`changed`). */
const changed = (t: MTemplate) => {
  const seed = SEEDS.find((x) => x.key === t.key);
  if (!seed) return true;
  const strip = (x: MTemplate) => JSON.stringify([x.labels, x.active, x.widgets.map(({ id: _id, ...w }) => w)]);
  return strip(fromSeed(seed)) !== strip(t);
};

/* ───────────── who may see what ───────────── */

type Grant = { dataScope: string; maxDepth: number | null };
type Viewer = Caller & { permissions: Set<string>; modules: Set<string> | null; scopes: Record<string, Grant>; roles: string[]; broad: Grant };
function viewerOf(c: Caller): Viewer {
  const a = authzOf(c.tenantId, c.userId);
  const broadRole = a.roles.find((r) => r.dataScope === a.dataScope);
  return {
    ...c,
    permissions: new Set(a.permissions),
    modules: mockEnabledModules(c.tenantId),
    scopes: a.scopesByPermission,
    roles: a.roles.map((r) => r.key),
    broad: { dataScope: a.dataScope, maxDepth: broadRole?.scopeMaxDepth ?? null },
  };
}
const moduleOn = (v: Viewer, m: string | null) => !m || !v.modules || v.modules.has(m);

function matches(m: TemplateMatch, v: Viewer): boolean {
  if (m.permission && !v.permissions.has(m.permission)) return false;
  if (m.scopes || m.limitedDepth !== undefined) {
    const g = m.permission ? v.scopes[m.permission] : v.broad;
    if (!g) return false;
    if (m.scopes && !m.scopes.includes(g.dataScope)) return false;
    if (m.limitedDepth !== undefined && m.limitedDepth !== (g.maxDepth != null)) return false;
  }
  // the roles an organization starts with carry the key of their template (P11-W83)
  return !m.roleTemplateKeys || m.roleTemplateKeys.some((k) => v.roles.includes(k));
}
function templatesFor(v: Viewer): MTemplate[] {
  const all = [...tenantState(v.tenantId).templates].sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
  const fit = all.filter((t) => t.active && t.surface !== 'MOBILE' && matches(t.match, v));
  return fit.length ? fit : all.filter((t) => t.key === FALLBACK);
}
const surfacesOf = (t: MTemplate, v: Viewer) => (t.match.permission ? [t.match.permission] : DASHBOARD_KEYS).filter((k) => v.permissions.has(k));
/** The cards whose figures can be about a target type (P11-K82); only kpi_row has its own choice. */
const TARGET_CARDS: readonly WidgetKey[] = ['kpi_row', 'my_kpis', 'ranking', 'node_comparison'];
const isTargetKpi = (tenantId: string, code: string) =>
  mockKpiState(tenantId).some((k) => k.code === code && (k.definition as { formula?: { kind?: unknown } } | null)?.formula?.kind === 'TARGET');
/**
 * P11-K82: the target type a card's TARGET figures are about — its own choice (kpi_row), else the first active type of the
 * list `target_type`; `null` = the organization has none; `undefined` = the card has no such figure (the field is left out).
 */
function cardTargetType(w: Pick<TemplateWidget, 'widget' | 'config'>, tenantId: string, codes: readonly string[]): { code: string; label: string } | null | undefined {
  if (!TARGET_CARDS.includes(w.widget) || !codes.some((c) => isTargetKpi(tenantId, c))) return undefined;
  const active = mockMasterValues(tenantId, 'target_type').filter((x) => x.active);
  const own = w.widget === 'kpi_row' && typeof w.config.targetType === 'string' ? active.find((x) => x.code === w.config.targetType) : undefined;
  const m = own ?? active[0];
  return m ? { code: m.code, label: m.labels.en ?? m.code } : null;
}

function codesFor(w: Pick<TemplateWidget, 'widget' | 'config'>, v: Viewer): string[] {
  const defined = mockKpiState(v.tenantId);
  return (CATALOGUE[w.widget].codes?.(w.config) ?? []).filter((code) => defined.some((k) => k.code === code && k.active));
}
const alertsFor = (w: TemplateWidget, v: Viewer) =>
  (w.config.alerts as { alert: AlertKey; windowDays: number }[]).filter(({ alert }) => v.permissions.has(ALERT_ACCESS[alert].requires) && moduleOn(v, ALERT_ACCESS[alert].module));
const countsFor = (w: TemplateWidget, v: Viewer) => (w.config.counts as CountKey[]).filter((k) => v.permissions.has(COUNT_ACCESS[k].requires) && moduleOn(v, COUNT_ACCESS[k].module));

function shows(w: TemplateWidget, t: MTemplate, v: Viewer): boolean {
  const e = CATALOGUE[w.widget];
  if (!w.enabled || w.surface === 'MOBILE') return false;
  if (!w.extraPermissions.every((k) => v.permissions.has(k))) return false;
  if (!moduleOn(v, e.module)) return false;
  if (!e.own && !surfacesOf(t, v).length) return false;
  if (!e.requires.every((k) => v.permissions.has(k))) return false;
  if (e.anyOf && !e.anyOf.some((k) => v.permissions.has(k))) return false;
  if (w.widget === 'my_pending_work') return moduleOn(v, 'visits') || moduleOn(v, 'tasks');
  if (e.codes) return codesFor(w, v).length > 0;
  if (w.widget === 'alerts') return alertsFor(w, v).length > 0;
  if (w.widget === 'org_counts') return countsFor(w, v).length > 0;
  return true;
}
const text = (l: { en?: string } | null | undefined, fallback: string) => l?.en || fallback;

function layoutOf(t: MTemplate, v: Viewer, choice: Choice): DashboardLayout {
  const cards = t.widgets.filter((w) => shows(w, t, v));
  const at = new Map(choice.order.map((id, i) => [id, i]));
  const place = (id: string) => at.get(id) ?? Infinity;
  // equal places keep the organization's order
  const sorted = [...cards].sort((a, b) => (place(a.id) === place(b.id) ? 0 : place(a.id) - place(b.id)));
  const hidden = new Set(choice.hidden);
  return {
    key: t.key,
    title: text(t.labels, t.key),
    version: t.version,
    period: { preset: choice.period ?? DEFAULT_PERIOD },
    filters: DASHBOARD_FILTERS.filter((f) => cards.some((w) => CATALOGUE[w.widget].filters.includes(f))),
    widgets: sorted.map((w) => {
      const e = CATALOGUE[w.widget];
      // the settings as the person may know them: no figure, alert or count that is closed to them
      const config =
        'codes' in w.config
          ? { ...w.config, codes: codesFor(w, v) }
          : w.widget === 'alerts'
            ? { ...w.config, alerts: alertsFor(w, v) }
            : w.widget === 'org_counts'
              ? { ...w.config, counts: countsFor(w, v) }
              : w.config;
      return {
        id: w.id,
        widget: w.widget,
        title: text(w.labels, text(e.labels, w.widget)),
        size: w.size,
        config,
        usesPeriod: !!e.period && !w.config.period,
        usesFilters: [...e.filters],
        ...(hidden.has(w.id) ? { hidden: true as const } : {}),
      };
    }),
  };
}

/* ───────────── install ───────────── */

const CLOSED_TASK = ['COMPLETED', 'DONE', 'CANCELLED', 'REJECTED', 'CLOSED'];

export function installDashboardsMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<Record<string, TState>>(KEY)) || {};
  const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
  const strict = (b: Record<string, unknown>, keys: readonly string[]) => {
    const extra = Object.keys(b).filter((k) => !keys.includes(k));
    if (extra.length)
      throw invalid(
        'Request validation failed',
        extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })),
      );
  };
  const viewer = (req: MockRequest) => viewerOf(auth.tenantCaller(req));
  const mine = (v: Viewer, key: string) => {
    const t = templatesFor(v).find((x) => x.key === key);
    if (!t) throw notFound();
    return t;
  };
  const choiceOf = (v: Viewer, key: string): Choice => tenantState(v.tenantId).choices[`${v.userId}|${key}`] ?? { hidden: [], order: [], period: null };

  server.on('GET', '/dashboards', (req) => {
    const v = viewer(req);
    return templatesFor(v).map((t) => ({ key: t.key, title: text(t.labels, t.key), surface: t.surface }));
  });
  server.on('GET', '/dashboards/:key', (req) => {
    const v = viewer(req);
    const t = mine(v, req.params.key);
    return layoutOf(t, v, choiceOf(v, t.key));
  });
  server.on('PUT', '/dashboards/:key/me', (req) => {
    const v = viewer(req);
    const t = mine(v, req.params.key);
    const b = body(req);
    strict(b, ['hidden', 'order', 'period']);
    const ids = (path: 'hidden' | 'order') => {
      const list = b[path] ?? [];
      if (!Array.isArray(list) || list.length > 40) throw invalid('Request validation failed', [{ path, code: 'OUT_OF_RANGE', params: { max: 40 } }]);
      return list.map(String);
    };
    const period = b.period ?? null;
    if (period !== null && !(PERIOD_PRESETS as readonly unknown[]).includes(period)) throw invalid('Request validation failed', [{ path: 'period', code: 'INVALID' }]);
    const input: Choice = { hidden: ids('hidden'), order: ids('order'), period: period as Preset | null };
    const own = new Set(t.widgets.filter((w) => shows(w, t, v)).map((w) => w.id));
    const wrong = (['hidden', 'order'] as const).flatMap((path) =>
      input[path].flatMap((id, i): Issue[] => (!own.has(id) ? [{ path: `${path}.${i}`, code: 'NOT_IN_LIST' }] : input[path].indexOf(id) === i ? [] : [{ path: `${path}.${i}`, code: 'DUPLICATE' }])),
    );
    if (wrong.length) throw invalid('This card is not on the dashboard', wrong);
    tenantState(v.tenantId).choices[`${v.userId}|${t.key}`] = input;
    save();
    return layoutOf(t, v, input);
  });

  /** Figures from the figures mock, as the server asks its own service; a refusal there is a card that is not open. */
  const figures = async (req: MockRequest, path: '/kpis/values' | '/kpis/breakdown', payload: Record<string, unknown>) => {
    const headers = new Headers(req.headers);
    headers.delete('Idempotency-Key');
    headers.set('Content-Type', 'application/json');
    const res = await server.fetch(`/api/v1${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
    const env = (await res.json()) as { data?: unknown };
    if (!res.ok) throw notFound();
    return env.data as Record<string, unknown>;
  };

  server.on('POST', '/dashboards/widgets/:id/data', async (req) => {
    const v = viewer(req);
    const b = body(req);
    strict(b, ['period', ...DASHBOARD_FILTERS, 'page']);
    const page = b.page === undefined ? 1 : Number(b.page);
    if (!Number.isInteger(page) || page < 1 || page > 1000) throw invalid('Request validation failed', [{ path: 'page', code: 'OUT_OF_RANGE', params: { min: 1, max: 1000 } }]);
    const t = templatesFor(v).find((x) => x.widgets.some((w) => w.id === req.params.id));
    const w = t?.widgets.find((x) => x.id === req.params.id);
    if (!t || !w || !shows(w, t, v)) throw notFound();
    const e = CATALOGUE[w.widget];
    const given = DASHBOARD_FILTERS.filter((f) => b[f] !== undefined);
    const used = given.filter((f) => e.filters.includes(f));
    const filters = Object.fromEntries(used.map((f) => [f, String(b[f])])) as Partial<Record<DashboardFilter, string>>;
    const own = w.config.period as Preset | null | undefined;
    const period: Period = own ? { preset: own } : ((b.period as Period | undefined) ?? { preset: choiceOf(v, t.key).period ?? DEFAULT_PERIOD });
    const targetType = cardTargetType(w, v.tenantId, codesFor(w, v));
    return {
      id: w.id,
      widget: w.widget,
      generatedAt: new Date().toISOString(),
      filterIgnored: given.filter((f) => !used.includes(f)),
      ...(targetType === undefined ? {} : { targetType }),
      data: await dataOf(req, v, t, w, filters, period, page, targetType),
    };
  });

  /** The people a card may count: the scope of its keys (the dashboard's key and the card's own). */
  const people = (v: Viewer, t: MTemplate, w: TemplateWidget, f: Partial<Record<DashboardFilter, string>>): Set<string> => {
    const e = CATALOGUE[w.widget];
    if (e.own) return new Set([v.userId]);
    const seen = mockVisibleUsers(v.tenantId, v.userId, [...surfacesOf(t, v), ...e.requires]);
    const all = mockTenantUsers(v.tenantId).filter((u) => u.status === 'ACTIVE' && (seen === 'ALL' || seen.has(u.id)));
    // a chosen person outside the card's scope: the card says nothing about them
    if (f.userId && !all.some((u) => u.id === f.userId)) throw notFound();
    return new Set(all.filter((u) => !f.userId || u.id === f.userId).map((u) => u.id));
  };

  /** Direction and level of a percentage, by the limits of the KPI settings (server: `judged`, P11-B220). */
  async function judging(req: MockRequest) {
    const headers = new Headers(req.headers);
    headers.delete('Idempotency-Key');
    const res = await server.fetch('/api/v1/kpis?own=true', { headers });
    const list = res.ok ? ((await res.json()) as { data: { items: KpiLimits[] } }).data.items : undefined;
    return (pct: number | null, kpiKey: string | null) => {
      const rule = achievementRule(list, kpiKey);
      const level = pct === null ? undefined : TONE_LEVEL[achievementTone(pct, rule)];
      return { direction: rule.lowerIsBetter ? ('DOWN' as const) : ('UP' as const), ...(level ? { level } : {}) };
    };
  }

  /** Whose targets a card shows and their items: one node or person, else the sum of the chosen people (P11-B217). */
  async function targetsOf(req: MockRequest, v: Viewer, t: MTemplate, w: TemplateWidget, f: Partial<Record<DashboardFilter, string>>, periodKind: 'WEEK' | 'MONTH', date: string) {
    const ask = async (who: Record<string, string>) => {
      const q = new URLSearchParams({ periodKind, date, ...who });
      const headers = new Headers(req.headers);
      headers.delete('Idempotency-Key');
      const res = await server.fetch(`/api/v1/admin/targets/achievement?${q}`, { headers });
      if (!res.ok) throw notFound();
      return ((await res.json()) as { data: TargetAnswer }).data;
    };
    const given = Object.keys(f);
    const name = (id: string) => mockTenantUsers(v.tenantId).find((u) => u.id === id)?.name ?? '';
    const head = (a: TargetAnswer) => ({ from: a.periodStart, to: a.periodEnd, closed: a.frozen });
    const one = async (kind: 'NODE' | 'USER' | 'ME', id: string) => {
      const a = await ask(kind === 'NODE' ? { nodeId: id } : { userId: id });
      return { of: { kind, id, name: a.subjectName ?? name(id) }, sum: false, ...head(a), parts: [a.items] };
    };
    if (given.length === 1 && f.userId) return one(f.userId === v.userId ? 'ME' : 'USER', f.userId);
    if (given.length === 1 && f.nodeId) return one('NODE', f.nodeId);
    const visible = people(v, t, w, f);
    if (!given.length) {
      const all = mockVisibleUsers(v.tenantId, v.userId, [P.target]) === 'ALL';
      const node = all ? mockTreeNodes(v.tenantId, REPORTING_TREE).find((n) => n.parentId === null)?.id : mockPrimaryNodeOf(v.tenantId, v.userId, REPORTING_TREE);
      return node ? one('NODE', node) : one('ME', v.userId);
    }
    const core = mockOrgCoreTenant(v.tenantId);
    const below = (tree: string, id: string | undefined) => (u: string) => {
      const at = id ? mockPrimaryNodeOf(v.tenantId, u, tree) : null;
      return !id || (at !== null && mockSubtreeNodeIds(v.tenantId, id).has(at));
    };
    const inTeam = (u: string) => !f.teamId || core.members.some((m) => m.teamId === f.teamId && m.userId === u && !m.effectiveTo);
    const chosen = [...visible].filter((u) => below(REPORTING_TREE, f.nodeId)(u) && below(TERRITORY_TREE, f.territoryNodeId)(u) && inTeam(u));
    const answers: TargetAnswer[] = [];
    for (const u of chosen) answers.push(await ask({ userId: u }));
    const any = answers[0] ?? (await ask({ userId: v.userId }));
    return { of: { kind: 'PEOPLE' as const }, sum: true, ...head(any), parts: answers.map((a) => a.items).filter((x) => x.length) };
  }

  async function dataOf(
    req: MockRequest,
    v: Viewer,
    t: MTemplate,
    w: TemplateWidget,
    f: Partial<Record<DashboardFilter, string>>,
    period: Period,
    page: number,
    target: { code: string } | null | undefined,
  ): Promise<unknown> {
    // P11-K82: TARGET figures are about the card's target type; without any type they are not in `data`
    const kpiCodes = codesFor(w, v).filter((c) => target !== null || !isTargetKpi(v.tenantId, c));
    const about = target ? { targetType: target.code } : {};
    const today = orgDayOf();
    const users = new Map(mockTenantUsers(v.tenantId).map((u) => [u.id, u]));
    const who = (id: string) => ({ userId: id, name: users.get(id)?.name ?? '', employeeCode: users.get(id)?.employeeCode || null });
    const length = Number(w.config.length ?? 10);
    // the figures as the card asks them: about me, or with the people filters it can use (the server chooses the subject)
    const { customerId: _customer, ...asked } = f;
    const subject = CATALOGUE[w.widget].own ? { subject: { kind: 'ME' } } : Object.keys(asked).length ? { filters: asked } : {};
    const rec = mockFieldRecords(v.tenantId);
    const visitsOf = (list: typeof rec.visits) => {
      const done = list.filter((x) => x.status === 'COMPLETED');
      return {
        date: today,
        planned: list.filter((x) => x.source === 'PLANNED').length,
        done: done.length,
        plannedDone: done.filter((x) => x.source === 'PLANNED').length,
        unplannedDone: done.filter((x) => x.source === 'UNPLANNED').length,
        inProgress: list.filter((x) => x.status === 'IN_PROGRESS').length,
        missed: list.filter((x) => x.status === 'MISSED').length,
      };
    };
    const onLeave = (id: string) => rec.leaves.some((l) => l.userId === id && l.status === 'APPROVED' && l.fromDate <= today && l.toDate >= today);
    const dueDay = (x: { dueAt: string }) => orgDayOf(new Date(x.dueAt));
    switch (w.widget) {
      case 'kpi_row':
      case 'my_kpis':
        return figures(req, '/kpis/values', { codes: kpiCodes, period, ...about, ...subject });
      case 'coverage': {
        const values = await figures(req, '/kpis/values', { codes: codesFor(w, v), period, ...subject });
        const value = ((values.items as { code: string }[] | undefined) ?? []).find((x) => x.code === 'coverage_pct') ?? null;
        return { figures: values, value, covered: null, due: null, notVisited: null };
      }
      case 'visit_trend':
        return figures(req, '/kpis/values', { codes: codesFor(w, v), period, bucket: w.config.bucket ?? 'DAY', ...subject });
      case 'node_comparison':
        return figures(req, '/kpis/breakdown', { codes: kpiCodes, period, ...about, by: 'CHILD_NODES', tree: w.config.tree === 'TERRITORY' ? 'TERRITORY' : 'ORG_REPORTING', page, ...subject });
      case 'ranking': {
        // a ranking by a target figure without any target type has no rows (P11-K82)
        if (!kpiCodes.length) return { items: [], rows: [], pagination: { page: 1, pageSize: length, total: 0 }, minBase: Number(w.config.minBase ?? 0), belowBase: 0 };
        const answer = await figures(req, '/kpis/breakdown', { codes: kpiCodes, period, ...about, by: 'PEOPLE', page: 1, pageSize: 100, ...subject });
        const rows = Array.isArray(answer.rows) ? answer.rows : [];
        return { ...answer, rows: w.config.direction === 'LAST' ? [...rows].reverse().slice(0, length) : rows.slice(0, length), minBase: Number(w.config.minBase ?? 0), belowBase: 0 };
      }
      case 'visits_today':
      case 'my_visits': {
        const ids = people(v, t, w, f);
        return visitsOf(rec.visits.filter((x) => x.date === today && ids.has(x.userId) && (!f.customerId || x.customerId === f.customerId)));
      }
      case 'my_beat_today': {
        const list = rec.visits.filter((x) => x.date === today && x.userId === v.userId).sort((a, b) => a.sequence - b.sequence);
        const next = list.find((x) => x.status !== 'COMPLETED' && x.customerId);
        const customers = mockOrgCoreTenant(v.tenantId).customers;
        return {
          date: today,
          beats: [],
          visits: visitsOf(list),
          next: next?.customerId ? { visitId: next.id, customerId: next.customerId, customerName: customers.find((c) => c.id === next.customerId)?.name ?? '' } : null,
        };
      }
      case 'attendance_today':
      case 'absent_today': {
        const lines = [...people(v, t, w, f)].map((id) => {
          const d = rec.days.find((x) => x.userId === id && x.date === today);
          const state: (typeof ATTENDANCE_TODAY_STATES)[number] = d?.checkInAt ? 'ATTENDED' : onLeave(id) ? 'ON_LEAVE' : d?.statusCode === 'ABSENT' ? 'ABSENT' : 'NOT_CHECKED_IN';
          return { ...who(id), state, checkInAt: d?.checkInAt ?? null, lateMinutes: d?.lateMinutes ?? null };
        });
        const n = (s: string) => lines.filter((x) => x.state === s).length;
        const ORDER = ['NOT_CHECKED_IN', 'ABSENT', 'ON_LEAVE', 'DAY_OFF', 'ATTENDED'];
        const missing = ['NOT_CHECKED_IN', 'ON_LEAVE', 'ABSENT'];
        const shown = lines.filter((x) => w.widget === 'attendance_today' || missing.includes(x.state)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
        return {
          date: today,
          people: lines.length,
          expected: n('ATTENDED') + n('NOT_CHECKED_IN') + n('ABSENT'),
          attended: n('ATTENDED'),
          late: lines.filter((x) => x.state === 'ATTENDED' && (x.lateMinutes ?? 0) > 0).length,
          notCheckedIn: n('NOT_CHECKED_IN'),
          onLeave: n('ON_LEAVE'),
          absent: n('ABSENT'),
          dayOff: n('DAY_OFF'),
          list: shown.slice((page - 1) * length, page * length),
          page,
          pageSize: length,
          total: shown.length,
        };
      }
      case 'my_attendance': {
        const d = rec.days.find((x) => x.userId === v.userId && x.date === today);
        const state = !d?.checkInAt ? 'NOT_CHECKED_IN' : d.checkOutAt ? 'CHECKED_OUT' : d.onBreak ? 'ON_BREAK' : 'CHECKED_IN';
        return { date: today, state, dayOff: onLeave(v.userId) ? 'LEAVE' : null, checkInAt: d?.checkInAt ?? null, checkOutAt: d?.checkOutAt ?? null, lateMinutes: d?.lateMinutes ?? null };
      }
      case 'tasks_open':
      case 'my_tasks': {
        const ids = people(v, t, w, f);
        const open = rec.tasks.filter((x) => ids.has(x.assigneeId) && !CLOSED_TASK.includes(x.status) && (!f.customerId || x.customerId === f.customerId));
        return { open: open.length, dueToday: open.filter((x) => dueDay(x) === today).length, overdue: open.filter((x) => dueDay(x) < today).length };
      }
      case 'my_pending_work': {
        const mineV = rec.visits.filter((x) => x.userId === v.userId && x.date <= today);
        const visitsPending = mineV.filter((x) => x.status === 'PENDING' || x.status === 'PLANNED').length;
        const visitsMissed = mineV.filter((x) => x.status === 'MISSED').length;
        const tasksOverdue = rec.tasks.filter((x) => x.assigneeId === v.userId && !CLOSED_TASK.includes(x.status) && dueDay(x) < today).length;
        return { visitsPending, visitsMissed, tasksOverdue, total: visitsPending + visitsMissed + tasksOverdue };
      }
      case 'org_counts': {
        const all = mockTenantUsers(v.tenantId);
        const org = mockOrgCoreTenant(v.tenantId);
        const value: Record<CountKey, number> = {
          EMPLOYEES_ACTIVE: all.filter((u) => u.status === 'ACTIVE').length,
          EMPLOYEES_INACTIVE: all.filter((u) => u.status !== 'ACTIVE').length,
          TEAMS: org.teams.length,
          TERRITORIES: 0,
          CUSTOMERS: org.customers.length,
          BEATS: org.beats.length,
        };
        return { items: countsFor(w, v).map((key) => ({ key, value: value[key] })) };
      }
      case 'alerts':
        return { items: alertsFor(w, v).map(({ alert, windowDays }) => ({ alert, count: 0, windowDays: ALERT_DAYS.includes(alert) ? windowDays : null })) };
      case 'team_live':
        return { generatedAt: new Date().toISOString(), total: people(v, t, w, f).size, attendance: null, tracking: null, visits: null, tasks: null, exceptions: null };
      case 'missed_today':
        return { from: today, to: today, items: [], page, pageSize: length, total: 0 };
      case 'replanning_actions':
        return { items: [], page, pageSize: length, total: 0 };
      case 'approvals_waiting':
        return { waiting: 0, delegated: 0, overdue: 0, oldestAt: null };
      case 'exceptions_open':
        return { total: 0, escalated: 0, byKind: [] };
      case 'open_issues':
        return { open: 0, overdue: 0, byState: [] };
      case 'live_map':
        return { points: [], total: 0 };
      case 'my_target':
        return { periodKind: 'MONTH', from: `${today.slice(0, 7)}-01`, to: today, items: [] };
      case 'target_achievement': {
        const range = 'preset' in period ? presetDays(period.preset, today, 1) : 'from' in period ? period : { from: today, to: today };
        const last = range.to > today && range.from <= today ? today : range.to;
        const kind = w.config.periodKind === 'WEEK' ? 'WEEK' : 'MONTH';
        const own = Array.isArray(w.config.types) ? (w.config.types as string[]) : [];
        const active = targetTypes(v.tenantId).map((x) => x.code);
        const codes = own.length ? own.filter((c) => active.includes(c)) : active;
        const r = await targetsOf(req, v, t, w, f, kind, last);
        const judged = await judging(req);
        return {
          of: r.of,
          periodKind: kind,
          from: r.from,
          to: r.to,
          closed: r.closed,
          ...(r.sum ? { count: r.parts.filter((p) => p.some((i) => codes.includes(i.typeCode))).length } : {}),
          items: codes.flatMap((code) => {
            const x = together(r.parts, code, r.sum);
            return x ? [{ ...x, ...judged(x.achievementPct, x.type.kpiKey) }] : [];
          }),
        };
      }
      case 'target_trend': {
        const types = targetTypes(v.tenantId);
        const m = types.find((x) => x.code === w.config.type) ?? types[0];
        const points: unknown[] = [];
        const judged = await judging(req);
        let found: TargetItem['type'] | undefined;
        let about: { of: unknown; type: unknown } = { of: { kind: 'ORG' }, type: null };
        const [y, month] = today.split('-').map(Number) as [number, number];
        for (let back = Number(w.config.months ?? 6) - 1; m && back >= 0; back--) {
          const first = new Date(Date.UTC(y, month - 1 - back, 1)).toISOString().slice(0, 10);
          const r = await targetsOf(req, v, t, w, f, 'MONTH', first);
          const x = together(r.parts, m.code, r.sum);
          about = { of: r.of, type: x?.type ?? found ?? { code: m.code, labels: m.labels, unit: m.metadata?.unit ?? 'COUNT', aggregation: m.metadata?.aggregation ?? 'SUM', kpiKey: m.metadata?.kpiKey ?? null } };
          found = x?.type ?? found;
          const values = { target: x?.target ?? null, actual: x?.actual ?? null, gap: x?.gap ?? null, achievementPct: x?.achievementPct ?? null };
          points.push({ from: first, to: r.to, ...values, ...(x ? { ...(x.reason ? { reason: x.reason } : {}), ...judged(x.achievementPct, x.type.kpiKey) } : { reason: 'NO_BASE' }) });
        }
        return { ...about, points };
      }
    }
  }

  /* ───────────── the organization's settings (§3.4) ───────────── */

  const manager = (req: MockRequest) => {
    const v = viewer(req);
    if (!v.permissions.has(P.manage)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: P.manage });
    return v;
  };
  const template = (v: Viewer, key: string) => {
    const t = tenantState(v.tenantId).templates.find((x) => x.key === key);
    if (!t) throw notFound();
    return t;
  };
  const catalogue = (tenantId: string): CatalogueEntry[] => {
    const types = targetTypes(tenantId).map((x) => x.code);
    return WIDGETS.map((widget) => {
      const e = CATALOGUE[widget];
      return {
        widget,
        labels: e.labels,
        requires: [...e.requires],
        ...(e.anyOf ? { anyOf: [...e.anyOf] } : {}),
        module: e.module,
        fields: e.fields.map((x) => ({ ...x, ...(TARGET_TYPE_FIELDS.has(x.key) ? { options: types } : {}), default: e.defaults[x.key] ?? null })),
      };
    });
  };
  const full = (tenantId: string, t: MTemplate): DashboardTemplate => ({
    key: t.key,
    labels: t.labels,
    surface: t.surface,
    match: t.match,
    priority: t.priority,
    active: t.active,
    version: t.version,
    changed: changed(t),
    widgets: t.widgets,
    catalogue: catalogue(tenantId),
    optionKeys: {
      alerts: DASHBOARD_ALERTS.map((key) => ({ key, ...ALERT_ACCESS[key] })),
      counts: ORG_COUNT_KEYS.map((key) => ({ key, ...COUNT_ACCESS[key] })),
    },
    maxWidgets: MAX_WIDGETS,
  });
  const versioned = (t: MTemplate, b: Record<string, unknown>) => {
    if (!Number.isInteger(b.version) || (b.version as number) < 1) throw invalid('Request validation failed', [{ path: 'version', code: 'REQUIRED' }]);
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!reason) throw invalid('Request validation failed', [{ path: 'reason', code: 'REQUIRED' }]);
    if (reason.length > 500) throw invalid('Request validation failed', [{ path: 'reason', code: 'TOO_LONG', params: { max: 500 } }]);
    if (b.version !== t.version) throw err('CONFLICT', 'The dashboard was changed by somebody else', 409, { currentVersion: t.version });
  };

  server.on('GET', '/admin/dashboards', (req) => {
    const v = manager(req);
    return [...tenantState(v.tenantId).templates]
      .sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key))
      .map((t) => ({
        key: t.key,
        labels: t.labels,
        surface: t.surface,
        match: t.match,
        priority: t.priority,
        active: t.active,
        version: t.version,
        changed: changed(t),
        widgetCount: t.widgets.length,
      }));
  });
  server.on('GET', '/admin/dashboards/:key', (req) => {
    const v = manager(req);
    return full(v.tenantId, template(v, req.params.key));
  });
  server.on('PATCH', '/admin/dashboards/:key', (req) => {
    const v = manager(req);
    const t = template(v, req.params.key);
    const noTypes = !mockMasterValues(v.tenantId, 'target_type').some((m) => m.active);
    const b = body(req);
    strict(b, ['version', 'active', 'labels', 'widgets', 'reason']);
    versioned(t, b);
    const issues: Issue[] = [];
    if (b.active === false && t.key === FALLBACK) issues.push({ path: 'active', code: 'NOT_ALLOWED' });
    const labels = b.labels as { en?: unknown } | undefined;
    if (labels && (typeof labels.en !== 'string' || !labels.en.trim() || labels.en.length > 80)) issues.push({ path: 'labels.en', code: 'REQUIRED' });
    let widgets = t.widgets;
    if (b.widgets !== undefined) {
      const list = Array.isArray(b.widgets) ? (b.widgets as Record<string, unknown>[]) : [];
      if (list.length > MAX_WIDGETS) issues.push({ path: 'widgets', code: 'OUT_OF_RANGE', params: { max: MAX_WIDGETS } });
      widgets = list.map((x, i) => {
        const widget = x.widget as WidgetKey;
        const known = (WIDGETS as readonly string[]).includes(widget);
        if (!known) issues.push({ path: `widgets.${i}.widget`, code: 'INVALID' });
        const before = typeof x.id === 'string' ? t.widgets.find((y) => y.id === x.id) : undefined;
        if (x.id !== undefined && (!before || before.widget !== widget)) issues.push({ path: `widgets.${i}.id`, code: 'NOT_IN_LIST' });
        const extra = Array.isArray(x.extraPermissions) ? x.extraPermissions.map(String) : [];
        // P11-K82 (server dashboard-admin.service): without an active target type no card may gain a TARGET figure;
        // a card that has it already can be saved
        if (known && noTypes) {
          const cfg = configOf(widget, x.config as Record<string, unknown> | undefined);
          const had = new Set([...((before?.config.codes as string[] | undefined) ?? []), before?.config.code]);
          const check = (code: unknown, path: string) => {
            if (typeof code === 'string' && isTargetKpi(v.tenantId, code) && !had.has(code))
              issues.push({ path: `widgets.${i}.${path}`, code: 'NOT_ALLOWED', params: { code, reason: 'NO_TARGET_TYPE' } });
          };
          if (Array.isArray(cfg.codes)) (cfg.codes as unknown[]).forEach((code, n) => check(code, `config.codes.${n}`));
          check(cfg.code, 'config.code');
        }
        if (extra.length > 5) issues.push({ path: `widgets.${i}.extraPermissions`, code: 'OUT_OF_RANGE', params: { max: 5 } });
        return {
          id: before?.id ?? uuid(),
          widget,
          labels: (x.labels as TemplateWidget['labels'] | undefined) ?? null,
          enabled: x.enabled !== false,
          size: (x.size as WidgetSize | undefined) ?? 'M',
          surface: (x.surface as DashboardSurface | undefined) ?? 'BOTH',
          config: known ? configOf(widget, x.config as Record<string, unknown> | undefined) : {},
          extraPermissions: extra,
        };
      });
    }
    if (issues.length) throw invalid('Request validation failed', issues);
    t.widgets = widgets;
    t.version += 1;
    if (b.active !== undefined) t.active = b.active === true;
    if (labels) t.labels = b.labels as MTemplate['labels'];
    save();
    return full(v.tenantId, t);
  });
  server.on('POST', '/admin/dashboards/:key/reset', (req) => {
    const v = manager(req);
    const t = template(v, req.params.key);
    const b = body(req);
    strict(b, ['version', 'reason']);
    versioned(t, b);
    const seed = SEEDS.find((s) => s.key === t.key);
    if (!seed) throw notFound();
    const d = fromSeed(seed);
    Object.assign(t, { labels: d.labels, active: true, widgets: d.widgets, version: t.version + 1 });
    save();
    return full(v.tenantId, t);
  });
}
