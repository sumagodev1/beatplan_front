/**
 * Phase 11 W3: the dashboard client checks B5's answers (docs/openapi.json of phase-11-back-b5 f11bfef): a card's data
 * by the shape its `widget` says, the phone's answer with a failed card, the settings of the organization.
 */
import { describe, expect, it } from 'vitest';
import { dashboardLayoutSchema, mobileDashboardSchema, templateSchema, widgetDataSchema } from './api';

const head = (widget: string, data: unknown) => ({ id: 'w1', widget, generatedAt: '2027-01-06T09:00:00Z', filterIgnored: [], data });
const kpis = {
  subject: { kind: 'ORG' },
  period: { from: '2027-01-01', to: '2027-01-31', kind: 'MONTH', preset: 'THIS_MONTH', running: true, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-06T09:00:00Z',
  asOf: '2027-01-06T09:00:00Z',
  omitted: [],
  items: [],
};
const visits = { date: '2027-01-06', planned: 4, done: 3, plannedDone: 2, unplannedDone: 1, inProgress: 1, missed: 0 };

describe('dashboard answers', () => {
  it.each([
    ['kpi_row', kpis],
    ['visits_today', visits],
    ['my_beat_today', { date: '2027-01-06', beats: [{ id: 'b1', name: 'North 1' }], visits, next: null }],
    ['alerts', { items: [{ alert: 'GPS_SILENT', count: 0, windowDays: null }] }],
    ['team_live', { generatedAt: 'x', total: 3, attendance: null, tracking: { live: 1, stale: 0, offline: 1, gpsOff: 0, notTracking: 1 }, visits: null, tasks: null, exceptions: null }],
    ['my_attendance', { date: '2027-01-06', state: 'CHECKED_IN', dayOff: null, checkInAt: '09:01', checkOutAt: null, lateMinutes: 1 }],
  ])('%s: the data of its shape is taken', (widget, data) => {
    expect(widgetDataSchema.safeParse(head(widget, data)).success).toBe(true);
  });

  it('a card whose data has another shape than its widget says is refused, with the path into data', () => {
    const r = widgetDataSchema.safeParse(head('visits_today', { open: 1, dueToday: 0, overdue: 0 }));
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.path[0]).toBe('data');
  });

  it('a widget without data yet (target_achievement, B4b) or an unknown one is refused', () => {
    expect(widgetDataSchema.safeParse(head('target_achievement', {})).success).toBe(false);
    expect(widgetDataSchema.safeParse(head('nope', {})).success).toBe(false);
  });

  it('a layout keeps hidden cards and fields the server adds later', () => {
    const r = dashboardLayoutSchema.parse({
      key: 'MANAGER',
      title: 'My team',
      version: 3,
      period: { preset: 'THIS_MONTH' },
      filters: ['nodeId'],
      widgets: [{ id: 'w1', widget: 'team_live', title: 'Team', size: 'M', config: {}, usesPeriod: false, usesFilters: ['nodeId'], hidden: true, later: 1 }],
    });
    expect(r.widgets[0]).toMatchObject({ hidden: true, later: 1 });
  });

  it('the phone: a failed card has its error code and no data; the others are checked', () => {
    const layout = { key: 'EMPLOYEE', title: 'My day', version: 1, period: { preset: 'THIS_MONTH' }, filters: [], widgets: [] };
    const ok = mobileDashboardSchema.safeParse({
      templates: [{ key: 'EMPLOYEE', title: 'My day', surface: 'BOTH' }],
      layout,
      data: [
        { id: 'w1', data: head('my_visits', visits), error: null },
        { id: 'w2', data: null, error: 'MODULE_NOT_ENABLED' },
      ],
    });
    expect(ok.success).toBe(true);
    expect(mobileDashboardSchema.safeParse({ templates: [], layout, data: [{ id: 'w1', data: head('my_visits', {}), error: null }] }).success).toBe(false);
  });

  it('settings of the organization: the limit of cards comes from the server', () => {
    const t = templateSchema.parse({
      key: 'MANAGER',
      labels: { en: 'My team' },
      surface: 'BOTH',
      match: { permission: 'dashboard.team.view', scopes: ['REPORTING_SUBTREE'] },
      priority: 50,
      active: true,
      version: 2,
      changed: false,
      widgets: [{ id: 'w1', widget: 'ranking', labels: null, enabled: true, size: 'M', surface: 'BOTH', config: { minBase: 5 }, extraPermissions: [] }],
      catalogue: [
        {
          widget: 'ranking',
          labels: { en: 'Ranking' },
          requires: ['kpi.view.team'],
          module: null,
          fields: [{ key: 'minBase', type: 'INT', labels: { en: 'Smallest base' }, min: 1, max: 100, default: 5 }],
        },
      ],
      optionKeys: { alerts: [], counts: [] },
      maxWidgets: 20,
    });
    expect(t.maxWidgets).toBe(20);
  });
});
