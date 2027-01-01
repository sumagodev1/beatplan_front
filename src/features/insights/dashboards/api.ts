/**
 * Phase 11 W3: the dashboard API of the web (B5, docs/openapi.json of phase-11-back-b5 f11bfef). Answers are checked
 * on arrival and loose, so a field the server adds later does not break a page; a card's data is checked by the shape
 * its `widget` says.
 */
import { z } from 'zod';
import { newIdempotencyKey, type HttpClient } from '@/api';
import { openCode } from '@/api/codes';
import { tenantAuth } from '@/auth';
import { kpiBreakdownSchema, kpiValueSchema, kpiValuesSchema } from '../answerSchemas';
import { PERIOD_PRESETS } from '../types';
import {
  ATTENDANCE_TODAY_STATES,
  CONFIG_FIELD_TYPES,
  DASHBOARD_ALERTS,
  DASHBOARD_FILTERS,
  DASHBOARD_SURFACES,
  LIVE_STATUSES,
  ORG_COUNT_KEYS,
  WIDGET_SIZES,
  WIDGETS,
  type DashboardChoiceRequest,
  type DashboardLayout,
  type DashboardList,
  type DashboardResetRequest,
  type DashboardTemplate,
  type DashboardTemplateList,
  type DashboardTemplateUpdateRequest,
  type DataWidget,
  type MobileDashboard,
  type WidgetData,
  type WidgetDataRequest,
} from './types';

/**
 * A code of a list that can grow. Every code passes, so one new card, alert or state never breaks a whole dashboard; the
 * type stays the generated one, and what draws it has a fallback (cards.tsx: "This card is new", words by `hasMessage`).
 */
const known = <const V extends readonly string[]>(values: V) => openCode(values) as unknown as z.ZodType<V[number], V[number]>;
const N = z.number().int();
const preset = z.enum(PERIOD_PRESETS);
const filter = known(DASHBOARD_FILTERS);
const size = known(WIDGET_SIZES);
const surface = known(DASHBOARD_SURFACES);
const widgetKey = known(WIDGETS);
const labels = z.object({ en: z.string().optional(), hi: z.string().optional(), mr: z.string().optional() }).loose();
const paged = { page: N, pageSize: N, total: N };
const who = { userId: z.string(), name: z.string(), employeeCode: z.string().nullable() };
const counted = z.object({ code: z.string(), label: z.string(), count: N }).loose();

export const dashboardListSchema: z.ZodType<DashboardList> = z.array(z.object({ key: z.string(), title: z.string(), surface }).loose());

const dashboardWidget = z
  .object({
    id: z.string(),
    widget: widgetKey,
    title: z.string(),
    size,
    config: z.record(z.string(), z.unknown()),
    usesPeriod: z.boolean(),
    usesFilters: z.array(filter),
    hidden: z.literal(true).optional(),
  })
  .loose();
export const dashboardLayoutSchema: z.ZodType<DashboardLayout> = z
  .object({ key: z.string(), title: z.string(), version: N, period: z.object({ preset }).loose(), filters: z.array(filter), widgets: z.array(dashboardWidget) })
  .loose();

const visits = z.object({ date: z.string(), planned: N, done: N, plannedDone: N, unplannedDone: N, inProgress: N, missed: N }).loose();
const attendance = z
  .object({
    date: z.string(),
    people: N,
    expected: N,
    attended: N,
    late: N,
    notCheckedIn: N,
    onLeave: N,
    absent: N,
    dayOff: N,
    list: z.array(z.object({ ...who, state: known(ATTENDANCE_TODAY_STATES), checkInAt: z.string().nullable(), lateMinutes: N.nullable() }).loose()),
    ...paged,
  })
  .loose();
const tasks = z.object({ open: N, dueToday: N, overdue: N }).loose();
const nullableGroup = <T extends z.ZodRawShape>(shape: T) => z.object(shape).loose().nullable();

const targetType = z.object({ code: z.string(), labels, unit: z.string(), aggregation: z.string(), kpiKey: z.string().nullable() }).loose();
const num = z.number().nullable();
/** `reason` open: a reason this web does not know says "not available", it never breaks the card. */
const targetValues = { target: num, actual: num, gap: num, achievementPct: num, reason: z.string().optional(), hiddenPeople: z.literal(true).optional(), direction: z.enum(['UP', 'DOWN', 'NONE']).optional(), level: z.enum(['GOOD', 'WARN', 'LOW']).optional() };
const targetsOf = z.object({ kind: z.string(), id: z.string().optional(), name: z.string().optional() }).loose();

/** The shape of `data`, per widget (§8.2). */
const DATA: Record<DataWidget, z.ZodType> = {
  kpi_row: kpiValuesSchema,
  my_kpis: kpiValuesSchema,
  visit_trend: kpiValuesSchema,
  node_comparison: kpiBreakdownSchema,
  ranking: z.intersection(kpiBreakdownSchema, z.object({ minBase: N, belowBase: N }).loose()),
  coverage: z.object({ figures: kpiValuesSchema, value: kpiValueSchema.nullable(), covered: N.nullable(), due: N.nullable(), notVisited: N.nullable() }).loose(),
  org_counts: z.object({ items: z.array(z.object({ key: known(ORG_COUNT_KEYS), value: N }).loose()) }).loose(),
  attendance_today: attendance,
  absent_today: attendance,
  visits_today: visits,
  my_visits: visits,
  missed_today: z
    .object({
      from: z.string(),
      to: z.string(),
      items: z.array(
        z
          .object({
            exceptionId: z.string(),
            date: z.string(),
            userId: z.string(),
            userName: z.string(),
            customerId: z.string().nullable(),
            customerName: z.string().nullable(),
            reason: z.string().nullable(),
          })
          .loose(),
      ),
      ...paged,
    })
    .loose(),
  team_live: z
    .object({
      generatedAt: z.string(),
      total: N,
      attendance: nullableGroup({ checkedIn: N, onBreak: N, checkedOut: N, notCheckedIn: N, late: N }),
      tracking: nullableGroup({ live: N, stale: N, offline: N, gpsOff: N, notTracking: N }),
      visits: nullableGroup({ planned: N, done: N, plannedDone: N, unplannedDone: N, missed: N, inProgress: N }),
      tasks: nullableGroup({ overdue: N }),
      exceptions: nullableGroup({ open: N }),
    })
    .loose(),
  approvals_waiting: z.object({ waiting: N, delegated: N, overdue: N, oldestAt: z.string().nullable() }).loose(),
  exceptions_open: z.object({ total: N, escalated: N, byKind: z.array(counted) }).loose(),
  replanning_actions: z
    .object({ items: z.array(z.object({ id: z.string(), userId: z.string(), userName: z.string(), from: z.string(), to: z.string(), trigger: z.string(), openVisits: N }).loose()), ...paged })
    .loose(),
  open_issues: z.object({ open: N, overdue: N, byState: z.array(counted) }).loose(),
  tasks_open: tasks,
  my_tasks: tasks,
  alerts: z.object({ items: z.array(z.object({ alert: known(DASHBOARD_ALERTS), count: N, windowDays: N.nullable() }).loose()) }).loose(),
  live_map: z.object({ points: z.array(z.object({ ...who, lat: z.number(), lng: z.number(), status: known(LIVE_STATUSES), lastSeenAt: z.string() }).loose()), total: N }).loose(),
  my_beat_today: z
    .object({
      date: z.string(),
      beats: z.array(z.object({ id: z.string(), name: z.string() }).loose()),
      visits,
      next: z.object({ visitId: z.string(), customerId: z.string(), customerName: z.string() }).loose().nullable(),
    })
    .loose(),
  my_target: z
    .object({
      periodKind: z.enum(['WEEK', 'MONTH']),
      from: z.string(),
      to: z.string(),
      items: z.array(
        z
          .object({
            type: targetType,
            target: z.number(),
            planned: z.number().nullable(),
            actual: z.number().nullable(),
            gap: z.number().nullable(),
            achievementPct: z.number().nullable(),
          })
          .loose(),
      ),
    })
    .loose(),
  target_achievement: z
    .object({
      of: targetsOf,
      periodKind: z.enum(['WEEK', 'MONTH']),
      from: z.string(),
      to: z.string(),
      closed: z.boolean(),
      count: N.optional(),
      items: z.array(
        z.object({ typeCode: z.string(), type: targetType, ...targetValues, planned: num, plannedReason: z.string().optional(), closedValueAvailable: z.literal(false).optional() }).loose(),
      ),
    })
    .loose(),
  target_trend: z.object({ of: targetsOf, type: targetType.nullable(), points: z.array(z.object({ from: z.string(), to: z.string(), ...targetValues }).loose()) }).loose(),
  my_pending_work: z.object({ visitsPending: N, visitsMissed: N, tasksOverdue: N, total: N }).loose(),
  my_attendance: z
    .object({
      date: z.string(),
      state: z.enum(['NOT_CHECKED_IN', 'CHECKED_IN', 'ON_BREAK', 'CHECKED_OUT']),
      dayOff: z.enum(['HOLIDAY', 'WEEKLY_OFF', 'LEAVE']).nullable(),
      checkInAt: z.string().nullable(),
      checkOutAt: z.string().nullable(),
      lateMinutes: N.nullable(),
    })
    .loose(),
};
const DATA_KEYS = Object.keys(DATA) as [DataWidget, ...DataWidget[]];

/** A card's answer: the head first, then `data` by the shape its `widget` says. */
export const widgetDataSchema: z.ZodType<WidgetData> = z
  .object({ id: z.string(), widget: known(DATA_KEYS), generatedAt: z.string(), filterIgnored: z.array(filter), data: z.unknown() })
  .loose()
  .superRefine((a, ctx) => {
    // a card of a later server: its data has no shape here, the card says that it is not known yet
    const shape = Object.hasOwn(DATA, a.widget) ? DATA[a.widget as DataWidget] : undefined;
    const r = shape?.safeParse(a.data);
    if (r && !r.success) for (const issue of r.error.issues) ctx.addIssue({ ...issue, path: ['data', ...issue.path] } as never);
  }) as unknown as z.ZodType<WidgetData>;

export const mobileDashboardSchema: z.ZodType<MobileDashboard> = z
  .object({
    templates: dashboardListSchema,
    layout: dashboardLayoutSchema,
    data: z.array(z.object({ id: z.string(), data: widgetDataSchema.nullable(), error: z.string().nullable() }).loose()),
  })
  .loose();

const templateHead = {
  key: z.string(),
  labels,
  surface,
  match: z.object({ permission: z.string().optional(), scopes: z.array(z.string()).optional(), limitedDepth: z.boolean().optional(), roleTemplateKeys: z.array(z.string()).optional() }).loose(),
  priority: N,
  active: z.boolean(),
  version: N,
  changed: z.boolean(),
};
export const templateListSchema: z.ZodType<DashboardTemplateList> = z.array(z.object({ ...templateHead, widgetCount: N }).loose());
const optionKey = z.object({ key: z.string(), requires: z.string(), module: z.string().nullable() }).loose();
export const templateSchema: z.ZodType<DashboardTemplate> = z
  .object({
    ...templateHead,
    widgets: z.array(
      z
        .object({
          id: z.string(),
          widget: widgetKey,
          labels: labels.nullable(),
          enabled: z.boolean(),
          size,
          surface,
          config: z.record(z.string(), z.unknown()),
          extraPermissions: z.array(z.string()),
        })
        .loose(),
    ),
    catalogue: z.array(
      z
        .object({
          widget: widgetKey,
          labels,
          requires: z.array(z.string()),
          anyOf: z.array(z.string()).optional(),
          module: z.string().nullable(),
          fields: z.array(
            z
              .object({
                key: z.string(),
                type: known(CONFIG_FIELD_TYPES),
                labels,
                options: z.array(z.string()).optional(),
                min: N.optional(),
                max: N.optional(),
                default: z.unknown(),
              })
              .loose(),
          ),
          available: z.literal(false).optional(),
        })
        .loose(),
    ),
    optionKeys: z.object({ alerts: z.array(optionKey), counts: z.array(optionKey) }).loose(),
    maxWidgets: N,
  })
  .loose();

const enc = encodeURIComponent;

export function dashboardsApiFor(client: () => HttpClient) {
  return {
    list: async (): Promise<DashboardList> => (await client().get('/dashboards', { schema: dashboardListSchema })).data,
    layout: async (key: string): Promise<DashboardLayout> => (await client().get(`/dashboards/${enc(key)}`, { schema: dashboardLayoutSchema })).data,
    /** My hidden cards, order and period; answers the new layout. */
    choose: async (key: string, req: DashboardChoiceRequest): Promise<DashboardLayout> =>
      (await client().put(`/dashboards/${enc(key)}/me`, req, { schema: dashboardLayoutSchema, idempotencyKey: newIdempotencyKey() })).data,
    data: async (widgetId: string, req: WidgetDataRequest): Promise<WidgetData> =>
      (await client().post(`/dashboards/widgets/${enc(widgetId)}/data`, req, { schema: widgetDataSchema, idempotencyKey: newIdempotencyKey() })).data,
    templates: async (): Promise<DashboardTemplateList> => (await client().get('/admin/dashboards', { schema: templateListSchema })).data,
    template: async (key: string): Promise<DashboardTemplate> => (await client().get(`/admin/dashboards/${enc(key)}`, { schema: templateSchema })).data,
    /** An old `version` answers 409 CONFLICT. */
    updateTemplate: async (key: string, req: DashboardTemplateUpdateRequest): Promise<DashboardTemplate> =>
      (await client().patch(`/admin/dashboards/${enc(key)}`, req, { schema: templateSchema, idempotencyKey: newIdempotencyKey() })).data,
    resetTemplate: async (key: string, req: DashboardResetRequest): Promise<DashboardTemplate> =>
      (await client().post(`/admin/dashboards/${enc(key)}/reset`, req, { schema: templateSchema, idempotencyKey: newIdempotencyKey() })).data,
  };
}

export const dashboardsApi = dashboardsApiFor(() => tenantAuth.client);
