import { describe, expect, it } from 'vitest';
import { ORG_NAV } from './nav';
import { ORG_ROUTES } from './screens';
import { routeGate } from './routeGate';

/** UI review H1: every organization route is gated by a menu item (or is explicitly open / found by path). */
describe('organization route gating', () => {
  const keys = new Set(ORG_NAV.flatMap((g) => g.items.map((i) => i.key)));
  it.each(ORG_ROUTES.map((r) => [r.path || '(index)', r] as const))('%s names an existing menu item', (_p, r) => {
    expect(Boolean(r.open) || Boolean(r.navByPath) || (r.navKey !== undefined && keys.has(r.navKey))).toBe(true);
  });
  it('deep links resolve to their menu item (report view, user detail, index)', () => {
    expect(routeGate('ORG', ORG_NAV, '/org/reports/view/R1').item?.key).toBe('org-reports');
    expect(routeGate('ORG', ORG_NAV, '/org/users/u1').item?.key).toBe('org-users');
    expect(routeGate('ORG', ORG_NAV, '/org').item?.key).toBe('org-dash');
    expect(routeGate('ORG', ORG_NAV, '/org/profile')).toEqual({ closed: false });
  });
  it('fails closed when the item is missing (records without the entity menu)', () => {
    expect(routeGate('ORG', ORG_NAV, '/org/records/outlet_audit').closed).toBe(true);
  });
});
