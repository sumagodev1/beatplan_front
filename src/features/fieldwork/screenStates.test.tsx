/**
 * PHASE9_CONTRACT §10.11 screen states: every Phase 9 web screen shows loading, empty, error (with retry) and
 * permission-denied states. The fieldwork API is replaced by `vi.fn`s (quiet empty answers by default); permissions
 * come from `grant()` of the shared Phase 8 harness.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { expectDenied, expectErrorWithRetry, expectLoading, grant, never, pageOf, renderScreen, resetApis, serverError, stubBrowser } from '@/features/planning/screenStates.helpers';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const f = (): Fn => vi.fn<(...a: never[]) => Promise<unknown>>();
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);

vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockPlatformApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  const wrap = (group: string, methods: string[]) => ({ ...real[group], ...Object.fromEntries(methods.map((m) => [m, (...a: never[]) => fw[`${group}.${m}`](...a)])) });
  return {
    ...real,
    notificationsApi: wrap('notificationsApi', ['list', 'count', 'preferences']),
    notifyAdminApi: wrap('notifyAdminApi', ['events', 'templates', 'channels', 'deliveries']),
    attendanceApi: wrap('attendanceApi', ['today', 'register', 'corrections']),
    leaveApi: wrap('leaveApi', ['requests', 'balances', 'calendar']),
    trackingApi: wrap('trackingApi', ['live', 'compliance', 'alerts']),
    visitsApi: wrap('visitsApi', ['list', 'summary', 'get']),
    tasksApi: wrap('tasksApi', ['list', 'get']),
    expensesApi: wrap('expensesApi', ['claims', 'policies', 'exports']),
    teamApi: wrap('teamApi', ['live']),
  };
});

const { NotificationCentrePage, NotificationSettingsPage } = await import('./Notifications');
const { AttendancePage } = await import('./Attendance');
const { LeavePage } = await import('./Leave');
const { TrackingPage } = await import('./Tracking');
const { VisitMonitorPage, VisitDetailPage } = await import('./Visits');
const { TasksPage } = await import('./Tasks');
const { ExpensesPage } = await import('./Expenses');
const { TeamLivePage } = await import('./TeamLive');

const LOADING = () => t('common.loading');
const RETRY = () => t('common.retry');
const today = { date: '2026-12-21', counts: { checkedIn: 0, notCheckedIn: 0, onBreak: 0, checkedOut: 0, onLeave: 0, offDay: 0, late: 0, absent: 0 }, people: [], total: 0, page: 1, pageSize: 100 };
const summary = { date: '2026-12-21', planned: 0, completed: 0, plannedDone: 0, unplannedDone: 0, inProgress: 0, missed: 0, pending: 0, unplanned: 0, productive: 0, outOfRadius: 0, evidenceMissing: 0, byStatus: [], byUser: [] };

function quiet() {
  for (const k of Object.keys(fw)) delete fw[k];
  const set = (k: string, v: unknown) => (fw[k] = f().mockResolvedValue(v) as Fn);
  set('notificationsApi.list', { items: [], nextCursor: null, hasMore: false });
  set('notificationsApi.count', { unread: 0 });
  set('notificationsApi.preferences', { version: 1, quietHours: { start: null, end: null }, events: [] });
  set('notifyAdminApi.events', []);
  set('notifyAdminApi.templates', []);
  set('notifyAdminApi.channels', []);
  set('notifyAdminApi.deliveries', pageOf());
  set('attendanceApi.today', today);
  set('attendanceApi.register', pageOf());
  set('attendanceApi.corrections', pageOf());
  set('leaveApi.requests', pageOf());
  set('leaveApi.balances', pageOf());
  set('leaveApi.calendar', []);
  set('trackingApi.live', []);
  set('trackingApi.compliance', pageOf());
  set('trackingApi.alerts', pageOf());
  set('visitsApi.list', pageOf());
  set('visitsApi.summary', summary);
  fw['visitsApi.get'] = f().mockImplementation(never) as Fn;
  set('tasksApi.list', pageOf());
  fw['tasksApi.get'] = f().mockImplementation(never) as Fn;
  set('expensesApi.claims', pageOf());
  set('expensesApi.policies', []);
  set('expensesApi.exports', pageOf());
  set('teamApi.live', { generatedAt: '2026-12-21T09:00:00.000Z', root: { id: 'u1', name: 'Me' }, people: [], total: 0, page: 1, pageSize: 200 });
}

beforeEach(() => {
  stubBrowser();
  resetApis();
  quiet();
  useSession.setState({ userId: 'u1' });
});
afterEach(() => {
  invalidateStudio();
  useSession.setState({ userId: '' });
});

interface Case {
  name: string;
  perms: string[];
  render: () => void;
  call: string;
  empty: () => string;
  /** Own data of any signed-in user (§2 own inbox): no permission-denied state. */
  open?: boolean;
}
const CASES: Case[] = [
  { name: 'Notification centre', perms: ['notify.center.view'], render: () => renderScreen(<NotificationCentrePage />, { path: '/org/notifications' }), call: 'notificationsApi.list', empty: () => t('p9.notif.empty'), open: true },
  { name: 'Notification settings', perms: ['notify.template.manage', 'notify.channel.manage'], render: () => renderScreen(<NotificationSettingsPage />, { path: '/org/notifications/settings' }), call: 'notifyAdminApi.events', empty: () => t('p9.nset.noEvents') },
  { name: 'Attendance today', perms: ['att.record.view'], render: () => renderScreen(<AttendancePage />, { path: '/org/attendance' }), call: 'attendanceApi.today', empty: () => t('p9.att.nobody') },
  { name: 'Leave requests', perms: ['leave.request.approve'], render: () => renderScreen(<LeavePage />, { path: '/org/leave' }), call: 'leaveApi.requests', empty: () => t('p9.leave.empty') },
  { name: 'Live tracking', perms: ['gps.live.view'], render: () => renderScreen(<TrackingPage />, { path: '/org/tracking' }), call: 'trackingApi.live', empty: () => t('p9.trk.nobody') },
  { name: 'Tracking compliance', perms: ['gps.alert.view'], render: () => renderScreen(<TrackingPage compliance />, { path: '/org/tracking/compliance' }), call: 'trackingApi.compliance', empty: () => t('p9.trk.noCompliance') },
  { name: 'Visit monitor', perms: ['visit.record.view'], render: () => renderScreen(<VisitMonitorPage />, { path: '/org/visits' }), call: 'visitsApi.list', empty: () => t('p9.vis.empty') },
  { name: 'Tasks', perms: ['task.record.view'], render: () => renderScreen(<TasksPage />, { path: '/org/tasks' }), call: 'tasksApi.list', empty: () => t('p9.task.empty') },
  { name: 'Expense claims', perms: ['exp.claim.view'], render: () => renderScreen(<ExpensesPage />, { path: '/org/expenses' }), call: 'expensesApi.claims', empty: () => t('p9.exp.empty') },
  { name: 'Expense policies', perms: ['exp.policy.manage'], render: () => renderScreen(<ExpensesPage policies />, { path: '/org/expenses/policies' }), call: 'expensesApi.policies', empty: () => t('p9.exp.noPolicies') },
  { name: 'Team live', perms: ['gps.live.view'], render: () => renderScreen(<TeamLivePage />, { path: '/mgr/team' }), call: 'teamApi.live', empty: () => t('p9.team.empty') },
];

describe.each(CASES)('$name', (c) => {
  it('loading', async () => {
    grant(...c.perms);
    fw[c.call].mockImplementation(never);
    c.render();
    await expectLoading(LOADING());
  });
  it('empty', async () => {
    grant(...c.perms);
    c.render();
    expect(await screen.findByText(c.empty())).toBeInTheDocument();
  });
  it('error with retry', async () => {
    grant(...c.perms);
    fw[c.call].mockRejectedValue(serverError());
    c.render();
    await expectErrorWithRetry(fw[c.call], RETRY());
  });
  it(c.open ? 'own data without any permission' : 'permission denied', async () => {
    grant();
    c.render();
    if (c.open) expect(await screen.findByText(c.empty())).toBeInTheDocument();
    else expectDenied();
  });
});

describe('Visit detail', () => {
  const show = () => renderScreen(<VisitDetailPage />, { path: '/org/visits/:id', at: '/org/visits/v1' });
  it('loading', async () => {
    grant('visit.record.view');
    show();
    await expectLoading(LOADING());
  });
  it('error with retry', async () => {
    grant('visit.record.view');
    fw['visitsApi.get'].mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(fw['visitsApi.get'], RETRY());
  });
  it('permission denied', () => {
    grant();
    show();
    expectDenied();
  });
  it('shows the trail and the carry-forward history', async () => {
    grant('visit.record.view');
    fw['visitsApi.get'].mockResolvedValue({
      id: 'v1', date: '2026-12-21', sequence: 1, userId: 'u2', userName: 'Asha Rao', customerId: 'c1', customerCode: 'C1', customerName: 'Shree Stores', purposeCode: null,
      status: 'COMPLETED', statusLabels: { en: 'Completed' }, statusCategory: 'DONE', source: 'PLANNED', checkInAt: '2026-12-21T04:30:00.000Z', checkOutAt: '2026-12-21T05:00:00.000Z',
      durationMin: 30, outcomeCodes: [], productive: true, radiusResult: 'INSIDE', checkInDistanceM: 20, flags: [], participantCount: 1, planItemId: 'i1', carryForwardCount: 1, exceptionId: null, version: 1,
      notes: null, customer: null, outcomes: [], form: null, evidence: [], participants: [], followUps: [], exception: null, unplannedApproval: null, customData: {},
      events: [{ id: 'e1', kind: 'CHECK_IN', at: '2026-12-21T04:30:00.000Z', clientAt: null, lat: null, lng: null, accuracyM: null, fromState: null, toState: null, actor: null, source: 'MOBILE', operationId: null, data: {} }],
      planItem: { id: 'i1', planId: 'p1', source: 'CARRIED_FORWARD', state: 'DONE', origin: { itemId: 'i0', date: '2026-12-19', userId: 'u2', userName: 'Asha Rao', planId: 'p0', reasonCode: null, carryForwardCount: 1, moves: [{ action: 'CARRY_FORWARD', fromDate: '2026-12-19', toDate: '2026-12-21', fromUserId: null, toUserId: null, reasonCode: null, remark: null, at: '2026-12-19T13:00:00.000Z' }] } },
    });
    show();
    expect(await screen.findByTestId('p9-visit-trail')).toHaveTextContent(t('p9.visitEvent.CHECK_IN'));
    expect(screen.getByTestId('p9-visit-history')).toHaveTextContent(t('p9.move.CARRY_FORWARD'));
  });
});
