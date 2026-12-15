/**
 * Dynamic sidebar (PHASE4_CONTRACT §8): the menu comes from GET /me/navigation?surface=…, already filtered by the
 * server to the caller's permissions and enabled modules. Server items whose key matches a built-in menu item reuse
 * its icon, translated label (tenant terminology), badge and `end`; other items use the server's labels and icon name.
 * While the server menu loads, or when the endpoint is unavailable (404, offline, error), the built-in menu filtered
 * by the caller's permissions is shown, so the sidebar never disappears.
 */
import { Circle, type LucideIcon } from 'lucide-react';
import type { NavGroup, NavItem } from '@/app/nav';
import { pickLabel } from '@/features/platform/errors';
import type { NavNode } from './schemas';

export type NavSurface = 'WEB_ORG' | 'WEB_MANAGER' | 'WEB_EMPLOYEE';
export const SURFACE_OF = { ORG: 'WEB_ORG', MANAGER: 'WEB_MANAGER', EMPLOYEE: 'WEB_EMPLOYEE' } as const;

function staticIndex(groups: NavGroup[]) {
  const items = new Map<string, NavItem>();
  const icons = new Map<string, LucideIcon>();
  const groupLabels = new Map<string, string>();
  for (const g of groups) {
    groupLabels.set(g.label, g.label);
    for (const it of g.items) {
      items.set(it.key, it);
      if (it.icon.displayName) icons.set(it.icon.displayName, it.icon);
    }
  }
  return { items, icons, groupLabels };
}

/** Maps the server menu onto NavGroups; top-level nodes are groups, a top-level node with a route is its own group. */
export function serverNavToGroups(nodes: NavNode[], builtIn: NavGroup[]): NavGroup[] {
  const idx = staticIndex(builtIn);
  const item = (n: NavNode): NavItem | null => {
    if (!n.route) return null;
    const known = idx.items.get(n.key);
    if (known && known.to === n.route) return known;
    return {
      key: n.key,
      label: known?.label ?? pickLabel(n.labels, undefined, n.key),
      to: n.route,
      icon: (n.icon && idx.icons.get(n.icon)) || known?.icon || Circle,
      end: known?.end,
      badge: known?.badge,
      orgScope: known?.orgScope,
    };
  };
  const byOrder = (a: NavNode, b: NavNode) => a.order - b.order;
  const groups: NavGroup[] = [];
  for (const top of [...nodes].sort(byOrder)) {
    const label = pickLabel(top.labels, undefined, top.key);
    const items = (top.children.length ? [...top.children].sort(byOrder) : [top]).map(item).filter((x): x is NavItem => x !== null);
    if (items.length) groups.push({ label: top.children.length ? label : '', items });
  }
  return groups;
}
