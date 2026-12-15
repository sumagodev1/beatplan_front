import { matchPath } from 'react-router';
import type { PortalKey } from '@/store/session';
import { navItemForPath, type NavGroup, type NavItem } from './nav';
import { ORG_ROUTES } from './screens';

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
