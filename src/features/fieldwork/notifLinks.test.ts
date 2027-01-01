/** Phase 10 §11.5: notification links of the web portals (record route, plans / targets catalogue links). */
import { describe, expect, it } from 'vitest';
import { linkTarget } from './Notifications';
import type { P9Paths } from './ui';

const paths = (portal: P9Paths['portal'], base: string): P9Paths => ({
  portal,
  visits: `${base}/visits`,
  visit: (id) => `${base}/visits/${id}`,
  tasks: `${base}/tasks`,
  attendance: `${base}/attendance`,
  leave: `${base}/leave`,
  tracking: `${base}/tracking`,
  expenses: `${base}/expenses`,
  notifications: `${base}/notifications`,
  exceptions: `${base}/exceptions`,
  approvals: portal === 'EMPLOYEE' ? null : `${base}/approvals`,
  records: portal === 'EMPLOYEE' ? null : `${base}/records`,
});
const link = (route: string, params: Record<string, unknown> = {}) => ({ link: { route, params } }) as never;

describe('notification links', () => {
  it('record → the entity records page with the record open (org and manager portals, §11.8)', () => {
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1' }), paths('ORG', '/org'))).toBe('/org/records/asset?record=r-1');
    expect(linkTarget(link('record', { entityKey: 'shelf check' }), paths('ORG', '/org'))).toBe('/org/records/shelf%20check');
    expect(linkTarget(link('record', { id: 'r-1' }), paths('ORG', '/org'))).toBeNull();
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1' }), paths('MANAGER', '/mgr'))).toBe('/mgr/records/asset?record=r-1');
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1' }), paths('EMPLOYEE', '/me'))).toBeNull();
  });
  it('UI review M3: approvals, attendance, exceptions and tracking alerts open the item where the screen can', () => {
    expect(linkTarget(link('approvals', { id: 'rq-1' }), paths('ORG', '/org'))).toBe('/org/approvals?request=rq-1');
    expect(linkTarget(link('approvals', { id: 'rq-1' }), paths('MANAGER', '/mgr'))).toBe('/mgr/approvals?request=rq-1');
    expect(linkTarget(link('approvals'), paths('EMPLOYEE', '/me'))).toBeNull();
    expect(linkTarget(link('attendance', { id: 'd-1', userId: 'u-1', date: '2026-12-22' }), paths('ORG', '/org'))).toBe('/org/attendance?tab=register&date=2026-12-22&user=u-1&day=d-1');
    expect(linkTarget(link('attendance', { date: '2026-12-22' }), paths('MANAGER', '/mgr'))).toBe('/mgr/attendance?tab=register&date=2026-12-22');
    expect(linkTarget(link('attendance', { id: 'c-1' }), paths('ORG', '/org'))).toBe('/org/attendance?tab=corrections');
    expect(linkTarget(link('attendance', { date: '2026-12-22' }), paths('EMPLOYEE', '/me'))).toBe('/me/attendance');
    expect(linkTarget(link('exceptions', { id: 'e-1' }), paths('MANAGER', '/mgr'))).toBe('/mgr/exceptions?exception=e-1');
    expect(linkTarget(link('tracking.alerts', { id: 'a-1', userId: 'u-1' }), paths('MANAGER', '/mgr'))).toBe('/mgr/tracking?tab=alerts&user=u-1');
    expect(linkTarget(link('tracking.alerts', { id: 'a-1' }), paths('EMPLOYEE', '/me'))).toBeNull();
    expect(linkTarget(link('leave', { id: 'l-1' }), paths('ORG', '/org'))).toBe('/org/leave');
  });
  it('assignment.new → plans and target.shortfall → targets in each portal; phone-only routes have no web link', () => {
    expect(linkTarget(link('plans'), paths('MANAGER', '/mgr'))).toBe('/mgr/plan-builder');
    expect(linkTarget(link('targets'), paths('EMPLOYEE', '/me'))).toBe('/me/targets');
    expect(linkTarget(link('sync'), paths('ORG', '/org'))).toBeNull();
  });
  it('Phase 11 B10: target.shortfall opens the achievement of its person or unit in its period', () => {
    const user = { periodId: 'pe-1', subjectKind: 'USER', subjectId: 'u-1' };
    expect(linkTarget(link('targets', user), paths('ORG', '/org'))).toBe('/org/targets?tab=achievement&period=pe-1&user=u-1');
    expect(linkTarget(link('targets', { ...user, subjectKind: 'NODE', subjectId: 'n-1' }), paths('MANAGER', '/mgr'))).toBe('/mgr/targets?tab=achievement&period=pe-1&node=n-1');
    expect(linkTarget(link('targets', user), paths('EMPLOYEE', '/me'))).toBe('/me/targets?period=pe-1');
    // a kind this web does not know: the page, never a wrong subject
    expect(linkTarget(link('targets', { ...user, subjectKind: 'TEAM' }), paths('ORG', '/org'))).toBe('/org/targets');
  });
  it('sim run 2 N3: approval.decided opens the requester’s own item (every params object also carries requestId)', () => {
    const me = paths('EMPLOYEE', '/me');
    const rq = { requestId: 'rq-1' };
    expect(linkTarget(link('leave', { id: 'lv-1', ...rq }), me)).toBe('/me/leave');
    expect(linkTarget(link('expenses', { id: 'cl-1', ...rq }), me)).toBe('/me/expenses?claim=cl-1');
    expect(linkTarget(link('attendance', { date: '2026-12-22', ...rq }), me)).toBe('/me/attendance');
    expect(linkTarget(link('plans', { id: 'p-1', date: '2026-12-23', ...rq }), me)).toBe('/me/beat-plan/p-1');
    expect(linkTarget(link('visit', { id: 'v-1', ...rq }), me)).toBe('/me/visits/v-1');
    expect(linkTarget(link('tasks', { id: 't-1', ...rq }), me)).toBe('/me/tasks?task=t-1');
    expect(linkTarget(link('targets', rq), me)).toBe('/me/targets');
    expect(linkTarget(link('customer', { id: 'c-1', ...rq }), paths('ORG', '/org'))).toBe('/org/customers/c-1');
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1', ...rq }), paths('MANAGER', '/mgr'))).toBe('/mgr/records/asset?record=r-1');
  });

  it('Phase 11 W4: a finished or failed export opens my exports in the organization portal (the server sends no link)', () => {
    for (const templateKey of ['export.ready', 'export.failed']) {
      expect(linkTarget({ templateKey, link: null } as never, paths('ORG', '/org'))).toBe('/org/reports/exports');
      expect(linkTarget({ templateKey, link: null } as never, paths('MANAGER', '/mgr'))).toBe('/mgr/reports/exports');
      expect(linkTarget({ templateKey, link: null } as never, paths('EMPLOYEE', '/me'))).toBeNull();
    }
  });

  it('opens the Policy Center for the productive-rule notice by its code (the server sends no link)', () => {
    const notice = { templateKey: 'policy.productive_rule_option', link: null } as never;
    expect(linkTarget(notice, paths('ORG', '/org'))).toBe('/org/settings?tab=policies');
    expect(linkTarget(notice, paths('MANAGER', '/mgr'))).toBeNull();
    // other notices without a link stay without one
    expect(linkTarget({ templateKey: 'visit.missed', link: null } as never, paths('ORG', '/org'))).toBeNull();
    // a link the server sends wins
    expect(linkTarget({ templateKey: 'policy.productive_rule_option', link: { route: 'notifications', params: {} } } as never, paths('ORG', '/org'))).toBe('/org/notifications');
  });
  it('roles (role.permissions_not_added): the role by its `id`, else the list; organization portal only', () => {
    expect(linkTarget(link('roles', { id: 'role-1' }), paths('ORG', '/org'))).toBe('/org/roles/role-1');
    expect(linkTarget(link('roles', {}), paths('ORG', '/org'))).toBe('/org/roles');
    expect(linkTarget(link('roles', { id: 'role-1' }), paths('MANAGER', '/mgr'))).toBeNull();
    expect(linkTarget(link('roles', { id: 'role-1' }), paths('EMPLOYEE', '/me'))).toBeNull();
  });
});

