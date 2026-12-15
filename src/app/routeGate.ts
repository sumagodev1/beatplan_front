import { matchPath } from 'react-router';
import type { PortalKey } from '@/store/session';
import { navItemForPath, type NavGroup, type NavItem } from './nav';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, type ScreenRoute } from './screens';

/**
 * The menu item that gates a path (UI review H1). Organization routes name their item (`navKey`); a route without one
 * that is neither `open` nor found by path is refused (`closed`) — a new screen is never reachable by accident.
 */
export function routeGate(portal: Exclude<PortalKey, 'MOBILE' | 'SUPER_ADMIN'>, groups: NavGroup[], pathname: string): { item?: NavItem; closed: boolean } {
  if (portal !== 'ORG') return { item: navItemForPath(groups, pathname), closed: false };
  const route = ORG_ROUTES.find((r) => matchPath({ path: `/org${r.path ? `/${r.path}` : ''}`, end: true }, pathname));
  if (!route) return { item: navItemForPath(groups, pathname), closed: false }; // unknown path → the router's 404
  if (route.open) return { closed: false };
  if (route.navKey) {
    const item = groups.flatMap((g) => g.items).find((i) => i.key === route.navKey);
    return item ? { item, closed: false } : { closed: true };
  }
  if (route.navByPath) {
    const item = navItemForPath(groups, pathname);
    return item ? { item, closed: false } : { closed: true };
  }
  return { closed: true };
}

const PORTAL_ROUTES: [string, ScreenRoute[]][] = [
  ['/org', ORG_ROUTES],
  ['/mgr', MANAGER_ROUTES],
  ['/me', EMPLOYEE_ROUTES],
];

/** True when the screen at `path` works on the API (live mode shows only those in the menu). */
export function isLivePath(path: string): boolean {
  const clean = path.split('?')[0];
  for (const [base, routes] of PORTAL_ROUTES) {
    const r = routes.find((x) => matchPath({ path: `${base}${x.path ? `/${x.path}` : ''}`, end: true }, clean));
    if (r) return Boolean(r.live);
  }
  return false;
}
