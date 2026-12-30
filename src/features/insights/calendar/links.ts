/**
 * Phase 11 W7: where a calendar item or a map object opens in this portal. The target screen checks permission and scope
 * again; a kind without a screen in this portal has no link (plain text), never a link that ends in "not found".
 */
import type { useP9Paths } from '@/features/fieldwork/ui';
import type { CalendarItem, MapLinkKind } from './types';

type Paths = ReturnType<typeof useP9Paths>;

export function calendarItemLink(link: CalendarItem['link'], paths: Paths): string | null {
  const id = encodeURIComponent(link.id);
  switch (link.kind) {
    case 'VISIT':
      return paths.visit(link.id);
    case 'TASK':
      return `${paths.tasks}?task=${id}`;
    case 'LEAVE':
      return paths.leave;
    case 'ATTENDANCE':
      return paths.portal === 'EMPLOYEE' ? paths.attendance : `${paths.attendance}?tab=register&date=${link.date}`;
    case 'PLAN_ITEM':
      return paths.portal === 'ORG' ? '/org/beat-plans' : paths.portal === 'EMPLOYEE' ? '/me/beat-plan' : null;
  }
}

export function mapObjectLink(link: { kind: MapLinkKind; id: string }, paths: Paths): string | null {
  const id = encodeURIComponent(link.id);
  const org = paths.portal === 'ORG';
  switch (link.kind) {
    case 'VISIT':
      return paths.visit(link.id);
    case 'CUSTOMER':
      return org ? `/org/customers/${id}` : null;
    case 'BEAT':
      return org ? `/org/beats/${id}` : null;
    case 'PLAN_ITEM':
      return org ? '/org/beat-plans' : null;
    case 'TERRITORY':
    case 'GEOFENCE':
      return null;
  }
}
