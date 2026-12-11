import type { AppNotification, Workspace } from '@/types';
import { nowISO } from './time';
import { uid } from './utils';

export interface NotifyInput {
  title: string;
  body: string;
  eventKey: string;
  module: string;
  /** Portal-relative route key (e.g. "approvals", "tasks"). Resolved per portal by resolveLink(). */
  link: string;
  priority?: 'NORMAL' | 'HIGH';
  mandatory?: boolean;
  at?: string;
}

/** Push in-app notifications (FCM/APNs/email/SMS delivery is simulated). */
export function notify(ws: Workspace, userIds: string[], input: NotifyInput) {
  const at = input.at ?? nowISO();
  for (const userId of new Set(userIds)) {
    const n: AppNotification = {
      id: uid('ntf'),
      userId,
      title: input.title,
      body: input.body,
      eventKey: input.eventKey,
      module: input.module,
      link: input.link,
      read: false,
      at,
      priority: input.priority ?? 'NORMAL',
      mandatory: input.mandatory ?? false,
    };
    ws.notifications.unshift(n);
  }
  if (ws.notifications.length > 600) ws.notifications.length = 600;
}
