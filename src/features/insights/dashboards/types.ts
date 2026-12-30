/**
 * Phase 11 W3: dashboards from the server (B5, PHASE11_CONTRACT §3, §8.2), written from the backend contract
 * src/contracts/dashboards.ts on phase-11-back-b5 83e77a2 (in progress). SERVER-PENDING (B5): the routes are not in
 * docs/openapi.json yet; when they are, a fit check against the generated types is added (as calendar/types.ts has).
 */
import type { components } from '@/api/generated/schema';
import type { KpiBreakdown, KpiValue, KpiValues, Period, PeriodPreset } from '../types';

type Gen = components['schemas'];

export const DASHBOARD_FILTERS = ['nodeId', 'territoryNodeId', 'teamId', 'userId', 'customerId'] as const;
export type DashboardFilter = (typeof DASHBOARD_FILTERS)[number];
export const WIDGET_SIZES = ['S', 'M', 'L', 'FULL'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];
export const DASHBOARD_SURFACES = ['WEB', 'MOBILE', 'BOTH'] as const;
export type DashboardSurface = (typeof DASHBOARD_SURFACES)[number];
/** `target_achievement` and `target_trend` come with B4b; until then no layout contains them. */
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
/** Labels in the three languages; any may be missing. */
export type LanguageLabels = { en?: string; hi?: string; mr?: string };

/* ───────────── layout ───────────── */

/** GET /dashboards: the templates that match me; the first one is mine by default. */
export type DashboardList = { key: string; title: string; surface: DashboardSurface }[];

export interface DashboardWidget {
  id: string;
  widget: WidgetKey;
  title: string;
  size: WidgetSize;
  /** The organization's settings, complete; never sent back with a request for data. */
  config: Record<string, unknown>;
  /** The card follows the dashboard's period; false: it is about today or has a period of its own. */
  usesPeriod: boolean;
  /** Filters the card can use; the others come back as `filterIgnored`. */
  usesFilters: DashboardFilter[];
  /** Switched off by me (PUT /dashboards/:key/me); shown only in "Edit my view". */
  hidden?: true;
}

/** GET /dashboards/:key */
export interface DashboardLayout {
  key: string;
  title: string;
  /** Changes when the organization changes the template. */
  version: number;
  /** My choice, else the default. */
  period: { preset: PeriodPreset };
  /** Filters that at least one card can use. */
  filters: DashboardFilter[];
  /** Only what I may see, in my order. */
  widgets: DashboardWidget[];
}

/** At most this many ids in `hidden` and in `order`. */
export const MAX_CHOICE_IDS = 40;
/** PUT /dashboards/:key/me — cards not named follow in the organization's order. */
export interface DashboardChoiceRequest {
  hidden: string[];
  order: string[];
  /** null = the default */
  period: PeriodPreset | null;
}

/* ───────────── data of a widget ───────────── */

/** POST /dashboards/widgets/:id/data — the settings are the organization's: a request that sends them is 400. */
export type WidgetDataRequest = { period?: Period; page?: number } & Partial<Record<DashboardFilter, string>>;

type Who = { userId: string; name: string; employeeCode: string | null };
type Counted = { code: string; label: string; count: number };
type Paged = { page: number; pageSize: number; total: number };

export const ATTENDANCE_TODAY_STATES = ['ATTENDED', 'NOT_CHECKED_IN', 'ON_LEAVE', 'ABSENT', 'DAY_OFF'] as const;
/** `expected` = attended + notCheckedIn + absent; people on leave or with a day off who work count as attended. */
export type WidgetAttendance = {
  date: string;
  people: number;
  expected: number;
  attended: number;
  /** Of those attended. */
  late: number;
  notCheckedIn: number;
  onLeave: number;
  /** The day is closed without a check-in. */
  absent: number;
  dayOff: number;
  /** attendance_today: not here yet first; absent_today: only people who are missing. */
  list: (Who & { state: (typeof ATTENDANCE_TODAY_STATES)[number]; checkInAt: string | null; lateMinutes: number | null })[];
} & Paged;
/** done = plannedDone + unplannedDone. */
export type WidgetVisits = { date: string; planned: number; done: number; plannedDone: number; unplannedDone: number; inProgress: number; missed: number };
export type WidgetMissed = {
  from: string;
  to: string;
  items: { exceptionId: string; date: string; userId: string; userName: string; customerId: string | null; customerName: string | null; reason: string | null }[];
} & Paged;
/** Coverage % with its counts of customers; with a customer filter only this customer counts. */
export type WidgetCoverage = { figures: KpiValues; value: KpiValue | null; covered: number | null; due: number | null; notVisited: number | null };
export const ORG_COUNT_KEYS = ['EMPLOYEES_ACTIVE', 'EMPLOYEES_INACTIVE', 'TEAMS', 'TERRITORIES', 'CUSTOMERS', 'BEATS'] as const;
export type WidgetOrgCounts = { items: { key: (typeof ORG_COUNT_KEYS)[number]; value: number }[] };
/** People with a smaller base than the setting are left out (`belowBase` of them). */
export type WidgetRanking = KpiBreakdown & { minBase: number; belowBase: number };
export type WidgetApprovals = { waiting: number; delegated: number; overdue: number; oldestAt: string | null };
export type WidgetExceptions = { total: number; escalated: number; byKind: Counted[] };
export type WidgetReplanning = { items: { id: string; userId: string; userName: string; from: string; to: string; trigger: string; openVisits: number }[] } & Paged;
export type WidgetIssues = { open: number; overdue: number; byState: Counted[] };
export type WidgetTasks = { open: number; dueToday: number; overdue: number };
export const DASHBOARD_ALERTS = ['TASKS_OVERDUE', 'APPROVALS_LATE', 'GPS_SILENT', 'DEVICES_TO_CHECK', 'VISITS_MISSED', 'VISITS_FLAGGED'] as const;
/** Only the alerts I have the key for; 0 is sent too. */
export type WidgetAlerts = { items: { alert: (typeof DASHBOARD_ALERTS)[number]; count: number; windowDays: number | null }[] };
/** The tracking contract's LIVE_STATUSES. */
export const LIVE_STATUSES = ['LIVE', 'STALE', 'OFFLINE', 'GPS_OFF', 'NOT_TRACKING'] as const;
/** People with a position; `total` is more than `points` when the map is full. */
export type WidgetLiveMap = { points: (Who & { lat: number; lng: number; status: (typeof LIVE_STATUSES)[number]; lastSeenAt: string })[]; total: number };
export type WidgetMyBeat = { date: string; beats: { id: string; name: string }[]; visits: WidgetVisits; next: { visitId: string; customerId: string; customerName: string } | null };
/** Targets in force of the period; without a target of the type there is no line. */
export type WidgetMyTarget = {
  periodKind: 'WEEK' | 'MONTH';
  from: string;
  to: string;
  items: { type: Gen['TargetTypeInfo']; target: number; planned: number | null; actual: number | null; gap: number | null; achievementPct: number | null }[];
};
export type WidgetMyPending = { visitsPending: number; visitsMissed: number; tasksOverdue: number; total: number };
export type WidgetMyAttendance = {
  date: string;
  state: 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'ON_BREAK' | 'CHECKED_OUT';
  dayOff: 'HOLIDAY' | 'WEEKLY_OFF' | 'LEAVE' | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number | null;
};

/** Which shape `data` has, per widget. */
export interface WidgetDataOf {
  kpi_row: KpiValues;
  my_kpis: KpiValues;
  visit_trend: KpiValues;
  node_comparison: KpiBreakdown;
  ranking: WidgetRanking;
  coverage: WidgetCoverage;
  org_counts: WidgetOrgCounts;
  attendance_today: WidgetAttendance;
  absent_today: WidgetAttendance;
  visits_today: WidgetVisits;
  my_visits: WidgetVisits;
  missed_today: WidgetMissed;
  team_live: Gen['TeamLiveSummary'];
  approvals_waiting: WidgetApprovals;
  exceptions_open: WidgetExceptions;
  replanning_actions: WidgetReplanning;
  open_issues: WidgetIssues;
  tasks_open: WidgetTasks;
  my_tasks: WidgetTasks;
  alerts: WidgetAlerts;
  live_map: WidgetLiveMap;
  my_beat_today: WidgetMyBeat;
  my_target: WidgetMyTarget;
  my_pending_work: WidgetMyPending;
  my_attendance: WidgetMyAttendance;
}
/** A widget the server answers data for (target_achievement and target_trend come with B4b). */
export type DataWidget = keyof WidgetDataOf;

/** POST /dashboards/widgets/:id/data: `widget` says which shape `data` has. */
export type WidgetData = {
  [W in DataWidget]: {
    id: string;
    widget: W;
    generatedAt: string;
    /** Chosen filters this card does not use: "This card does not use the filter …". */
    filterIgnored: DashboardFilter[];
    data: WidgetDataOf[W];
  };
}[DataWidget];

/* ───────────── the phone ───────────── */

/** GET /mobile/dashboard — layout and data in one answer; a card that failed never blocks the others. */
export interface MobileDashboard {
  templates: DashboardList;
  layout: DashboardLayout;
  data: { id: string; data: WidgetData | null; error: string | null }[];
}

/* ───────────── settings of the organization (§3.4) ───────────── */

export type TemplateMatch = { permission?: string; scopes?: string[]; limitedDepth?: boolean; roleTemplateKeys?: string[] };
type TemplateHead = {
  key: string;
  labels: LanguageLabels;
  surface: DashboardSurface;
  /** Who gets it; not changeable. */
  match: TemplateMatch;
  priority: number;
  active: boolean;
  version: number;
  /** Differs from the default. */
  changed: boolean;
};
/** GET /admin/dashboards */
export type DashboardTemplateList = (TemplateHead & { widgetCount: number })[];
export const CONFIG_FIELD_TYPES = ['KPI', 'KPIS', 'INT', 'CHOICE', 'ALERTS', 'COUNTS', 'KINDS'] as const;
export type ConfigField = {
  key: string;
  /** KPIS / ALERTS / COUNTS: a list with order out of `options` (KPIS: the codes of GET /admin/kpi-definitions). */
  type: (typeof CONFIG_FIELD_TYPES)[number];
  labels: LanguageLabels;
  options?: string[];
  min?: number;
  max?: number;
  default: unknown;
};
export type OptionKey = { key: string; requires: string; module: string | null };
export interface TemplateWidget {
  id: string;
  widget: WidgetKey;
  /** Own name; null = the catalogue's. */
  labels: LanguageLabels | null;
  enabled: boolean;
  size: WidgetSize;
  surface: DashboardSurface;
  config: Record<string, unknown>;
  /** Keys on top of the catalogue's: they can only make the card stricter. */
  extraPermissions: string[];
}
export type CatalogueEntry = {
  widget: WidgetKey;
  labels: LanguageLabels;
  /** Always needed, not changeable. */
  requires: string[];
  /** One of them is needed too. */
  anyOf?: string[];
  module: string | null;
  fields: ConfigField[];
  /** Can be set up already, but is shown on no dashboard yet. */
  available?: false;
};
/** GET /admin/dashboards/:key */
export type DashboardTemplate = TemplateHead & {
  widgets: TemplateWidget[];
  /** What can be added. */
  catalogue: CatalogueEntry[];
  /** The key and module of each alert and organization figure: without them the line is left out. */
  optionKeys: { alerts: OptionKey[]; counts: OptionKey[] };
  /** The server's limit of cards; the web reads it from here, never from a number of its own. */
  maxWidgets: number;
};
/** Own labels: English needed, at most this long. */
export const MAX_LABEL = 80;
export const MAX_REASON = 500;
export const MAX_EXTRA_PERMISSIONS = 5;
type OwnLabels = { en: string; hi?: string; mr?: string };
/** PATCH /admin/dashboards/:key — the complete list in the new order; without `id` a card is added, left out is removed. */
export type DashboardTemplateUpdateRequest = {
  version: number;
  active?: boolean;
  labels?: OwnLabels;
  widgets?: {
    id?: string;
    widget: WidgetKey;
    labels?: OwnLabels | null;
    enabled?: boolean;
    size?: WidgetSize;
    surface?: DashboardSurface;
    config?: Record<string, unknown>;
    extraPermissions?: string[];
  }[];
  reason: string;
};
/** POST /admin/dashboards/:key/reset */
export type DashboardResetRequest = { version: number; reason: string };
