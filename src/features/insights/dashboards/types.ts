/**
 * Phase 11 W3: dashboards from the server (B5, PHASE11_CONTRACT §3, §8.2). The shapes are the generated ones of
 * docs/openapi.json (phase-11-back-b5 f11bfef); only the lists the web needs at run time are written here, and they are
 * checked against the generated enums. Titles of cards and names of figures come from the server with the
 * organization's words already in them and are shown as they come. The data of the target cards follows with B4b.
 */
import type { components } from '@/api/generated/schema';

type Gen = components['schemas'];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export const DASHBOARD_FILTERS = ['nodeId', 'territoryNodeId', 'teamId', 'userId', 'customerId'] as const;
export type DashboardFilter = (typeof DASHBOARD_FILTERS)[number];
export const WIDGET_SIZES = ['S', 'M', 'L', 'FULL'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];
export const DASHBOARD_SURFACES = ['WEB', 'MOBILE', 'BOTH'] as const;
export type DashboardSurface = (typeof DASHBOARD_SURFACES)[number];
/** `target_achievement` and `target_trend` have no card here yet: the title stands with "unknown card" (GAPS, P11-B217). */
export const WIDGETS = [
  'kpi_row',
  'org_counts',
  'attendance_today',
  'absent_today',
  'visits_today',
  'missed_today',
  'visit_trend',
  'coverage',
  'target_achievement',
  'target_trend',
  'node_comparison',
  'ranking',
  'team_live',
  'approvals_waiting',
  'exceptions_open',
  'replanning_actions',
  'open_issues',
  'tasks_open',
  'alerts',
  'live_map',
  'my_beat_today',
  'my_visits',
  'my_tasks',
  'my_target',
  'my_kpis',
  'my_pending_work',
  'my_attendance',
] as const;
export type WidgetKey = (typeof WIDGETS)[number];
export const ATTENDANCE_TODAY_STATES = ['ATTENDED', 'NOT_CHECKED_IN', 'ON_LEAVE', 'ABSENT', 'DAY_OFF'] as const;
export const ORG_COUNT_KEYS = ['EMPLOYEES_ACTIVE', 'EMPLOYEES_INACTIVE', 'TEAMS', 'TERRITORIES', 'CUSTOMERS', 'BEATS'] as const;
export const DASHBOARD_ALERTS = ['TASKS_OVERDUE', 'APPROVALS_LATE', 'GPS_SILENT', 'DEVICES_TO_CHECK', 'VISITS_MISSED', 'VISITS_FLAGGED'] as const;
export const LIVE_STATUSES = ['LIVE', 'STALE', 'OFFLINE', 'GPS_OFF', 'NOT_TRACKING'] as const;
export const CONFIG_FIELD_TYPES = ['KPI', 'KPIS', 'INT', 'CHOICE', 'ALERTS', 'COUNTS', 'KINDS'] as const;
/** At most this many ids in `hidden` and in `order` of my choice (server: DashboardChoiceRequest). */
export const MAX_CHOICE_IDS = 40;

/* ───────────── layout ───────────── */

export type DashboardList = Gen['DashboardList'];
export type DashboardWidget = Gen['DashboardWidget'];
export type DashboardLayout = Gen['DashboardLayout'];
/** PUT /dashboards/:key/me — cards not named follow in the organization's order; period null = the default. */
export type DashboardChoiceRequest = Gen['DashboardChoiceRequest'];

/* ───────────── data of a widget ───────────── */

/** POST /dashboards/widgets/:id/data — the settings are the organization's: a request that sends them is 400. */
export type WidgetDataRequest = Omit<Gen['WidgetDataRequest'], 'page'> & { page?: number };
/** POST /dashboards/widgets/:id/data: `widget` says which shape `data` has. */
export type WidgetData = Gen['WidgetData'];
/** A widget the server answers data for (target_achievement and target_trend: not in the generated types yet, GAPS, P11-B217). */
export type DataWidget = WidgetData['widget'];
/** The shape of `data` of one widget. */
export type WidgetDataOf<W extends DataWidget> = Extract<WidgetData, { widget: W }>['data'];
export type WidgetAttendance = Gen['WidgetAttendance'];
export type WidgetVisits = Gen['WidgetVisits'];
export type WidgetMissed = Gen['WidgetMissed'];
export type WidgetCoverage = Gen['WidgetCoverage'];
export type WidgetOrgCounts = Gen['WidgetOrgCounts'];
export type WidgetRanking = Gen['WidgetRanking'];
export type WidgetApprovals = Gen['WidgetApprovals'];
export type WidgetExceptions = Gen['WidgetExceptions'];
export type WidgetReplanning = Gen['WidgetReplanning'];
export type WidgetIssues = Gen['WidgetIssues'];
export type WidgetTasks = Gen['WidgetTasks'];
export type WidgetAlerts = Gen['WidgetAlerts'];
export type WidgetLiveMap = Gen['WidgetLiveMap'];
export type WidgetMyBeat = Gen['WidgetMyBeat'];
export type WidgetMyTarget = Gen['WidgetMyTarget'];
export type WidgetMyPending = Gen['WidgetMyPending'];
export type WidgetMyAttendance = Gen['WidgetMyAttendance'];

/** GET /mobile/dashboard — layout and data in one answer; a card that failed never blocks the others. */
export type MobileDashboard = Gen['MobileDashboard'];

/* ───────────── settings of the organization (§3.4) ───────────── */

export type LanguageLabels = Gen['LanguageLabels'];
export type DashboardTemplateList = Gen['DashboardTemplateList'];
/** GET /admin/dashboards/:key — `maxWidgets` is the server's limit of cards: the web never has a number of its own. */
export type DashboardTemplate = Gen['DashboardTemplate'];
export type TemplateMatch = DashboardTemplate['match'];
export type TemplateWidget = DashboardTemplate['widgets'][number];
export type CatalogueEntry = DashboardTemplate['catalogue'][number];
export type ConfigField = CatalogueEntry['fields'][number];
export type OptionKey = DashboardTemplate['optionKeys']['alerts'][number];
type UpdateCard = NonNullable<Gen['DashboardTemplateUpdateRequest']['widgets']>[number];
/**
 * PATCH /admin/dashboards/:key — the complete list in the new order; without `id` a card is added, one left out is
 * removed. Fields with a default on the server may be left out.
 */
export type DashboardTemplateUpdateRequest = Omit<Gen['DashboardTemplateUpdateRequest'], 'widgets'> & {
  widgets?: (Pick<UpdateCard, 'widget'> & Partial<Omit<UpdateCard, 'widget'>>)[];
};
/** POST /admin/dashboards/:key/reset */
export type DashboardResetRequest = Gen['DashboardResetRequest'];

/** The lists above are the server's enums: a change of the contract is a compile error here. */
export const B5_LISTS_FIT: [
  Same<DashboardFilter, DashboardLayout['filters'][number]>,
  Same<WidgetSize, DashboardWidget['size']>,
  Same<DashboardSurface, DashboardList[number]['surface']>,
  Same<WidgetKey, DashboardWidget['widget']>,
  Same<(typeof ATTENDANCE_TODAY_STATES)[number], WidgetAttendance['list'][number]['state']>,
  Same<(typeof ORG_COUNT_KEYS)[number], WidgetOrgCounts['items'][number]['key']>,
  Same<(typeof DASHBOARD_ALERTS)[number], WidgetAlerts['items'][number]['alert']>,
  Same<(typeof LIVE_STATUSES)[number], WidgetLiveMap['points'][number]['status']>,
  Same<(typeof CONFIG_FIELD_TYPES)[number], ConfigField['type']>,
] = [true, true, true, true, true, true, true, true, true];
