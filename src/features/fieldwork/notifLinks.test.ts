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
});
const link = (route: string, params: Record<string, unknown> = {}) => ({ link: { route, params } }) as never;

describe('notification links', () => {
  it('record → the entity records page with the record open (org portal only)', () => {
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1' }), paths('ORG', '/org'))).toBe('/org/records/asset?record=r-1');
    expect(linkTarget(link('record', { entityKey: 'shelf check' }), paths('ORG', '/org'))).toBe('/org/records/shelf%20check');
    expect(linkTarget(link('record', { id: 'r-1' }), paths('ORG', '/org'))).toBeNull();
    expect(linkTarget(link('record', { entityKey: 'asset', id: 'r-1' }), paths('MANAGER', '/mgr'))).toBeNull();
  });
  it('assignment.new → plans and target.shortfall → targets in each portal; phone-only routes have no web link', () => {
    expect(linkTarget(link('plans'), paths('MANAGER', '/mgr'))).toBe('/mgr/plan-builder');
    expect(linkTarget(link('targets'), paths('EMPLOYEE', '/me'))).toBe('/me/targets');
    expect(linkTarget(link('sync'), paths('ORG', '/org'))).toBeNull();
  });
});
