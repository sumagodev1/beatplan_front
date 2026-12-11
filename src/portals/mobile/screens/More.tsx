/* "More" menu (permission-driven) and the in-app notification inbox. */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import { Bell, BellRing, CalendarCheck, ClipboardList, CloudUpload, FileText, Inbox, Map, Receipt, Store, UserRound, Users } from 'lucide-react';
import { pendingFor } from '@/lib/approvals';
import { isTaskOverdue } from '@/lib/kpi';
import { relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Avatar } from '@/components/ui';
import { resolveLink } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { useMobile } from '../store';
import { useMobileCtx } from '../lib';
import { ChipGroup, IconTile, MEmpty, MHeader, MList, MRow, MScreen, MSection } from '../ui';

interface MenuEntry {
  to: string;
  icon: LucideIcon;
  label: string;
  sub?: string;
  badge?: number;
  tone?: 'brand' | 'green' | 'amber' | 'red' | 'slate' | 'violet' | 'sky';
  show: boolean;
}

export function MoreScreen() {
  const { ws, me, perms, term, isManager } = useMobileCtx();
  const navigate = useNavigate();
  const queue = useMobile((s) => s.queue.filter((q) => q.status !== 'SYNCED').length);
  const conflicts = useMobile((s) => s.conflicts.length);
  const unread = ws.notifications.filter((n) => (n.userId === me.id || n.userId === '*') && !n.read).length;
  const overdue = ws.tasks.filter((t) => t.assigneeId === me.id && isTaskOverdue(t.status, t.dueDate)).length;
  const groups: { title: string; items: MenuEntry[] }[] = [
    {
      title: 'Field work',
      items: [
        { to: '/m/attendance', icon: CalendarCheck, label: 'Attendance & leave', sub: 'Check-in, history, leave, corrections', show: perms.has('att.record.mark') || perms.has('leave.request.create'), tone: 'green' },
        { to: '/m/map', icon: Map, label: 'My location', sub: 'GPS map, day timeline, distance', show: true, tone: 'sky' },
        { to: '/m/tasks', icon: ClipboardList, label: `My ${term.tasks.toLowerCase()}`, badge: overdue, show: perms.has('task.record.execute') || perms.has('task.record.view'), tone: 'violet' },
        { to: '/m/customers', icon: Store, label: term.customers, sub: 'Search, near me, onboarding', show: perms.has('customer.record.view'), tone: 'brand' },
        { to: '/m/forms', icon: FileText, label: 'Forms', sub: 'Surveys, orders, inspections', show: true, tone: 'amber' },
        { to: '/m/expenses', icon: Receipt, label: term.claims, show: perms.has('exp.claim.submit') || perms.has('exp.claim.view'), tone: 'amber' },
      ],
    },
    {
      title: 'Team',
      items: [
        { to: '/m/team', icon: Users, label: 'My team', sub: 'Live status & location', show: perms.has('gps.live.view'), tone: 'brand' },
        { to: '/m/approvals', icon: Inbox, label: 'Approvals', badge: pendingFor(ws, me.id).length, show: true, tone: 'red' },
      ],
    },
    {
      title: 'App',
      items: [
        { to: '/m/notifications', icon: Bell, label: 'Notifications', badge: unread, show: true, tone: 'slate' },
        { to: '/m/sync', icon: CloudUpload, label: 'Sync & offline', sub: conflicts ? `${conflicts} conflict(s)` : queue ? `${queue} queued` : 'All synced', badge: conflicts || undefined, show: true, tone: conflicts ? 'red' : 'slate' },
        { to: '/m/profile', icon: UserRound, label: 'Profile & settings', show: true, tone: 'slate' },
      ],
    },
  ];
  return (
    <MScreen header={<MHeader title="More" />}>
      <button type="button" onClick={() => navigate('/m/profile')} className="flex w-full items-center gap-3 border-b border-line bg-surface px-4 py-4 text-left active:bg-slate-50">
        <Avatar name={me.fullName} size="lg" />
        <div className="min-w-0">
          <div className="truncate text-[16px] font-semibold">{me.fullName}</div>
          <div className="truncate text-[13px] text-ink-3">
            {me.designation}
            {isManager ? ' · manager view' : ''}
          </div>
        </div>
      </button>
      {groups.map((g) => {
        const items = g.items.filter((i) => i.show);
        if (!items.length) return null;
        return (
          <MSection key={g.title} title={g.title} className={g.title === 'App' ? 'pb-6' : undefined}>
            <MList>
              {items.map((i) => (
                <MRow
                  key={i.to}
                  onClick={() => navigate(i.to)}
                  left={<IconTile icon={i.icon} tone={i.tone} size={38} />}
                  title={i.label}
                  subtitle={i.sub}
                  right={i.badge ? <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-red-600 px-1.5 text-[12px] font-semibold text-white">{i.badge}</span> : undefined}
                />
              ))}
            </MList>
          </MSection>
        );
      })}
    </MScreen>
  );
}

export function NotificationsScreen() {
  const { ws, me } = useMobileCtx();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const mine = ws.notifications.filter((n) => n.userId === me.id || n.userId === '*').sort((a, b) => b.at.localeCompare(a.at));
  const list = (tab === 'unread' ? mine.filter((n) => !n.read) : mine).slice(0, 60);
  const unread = mine.filter((n) => !n.read).length;
  const markRead = (ids: string[]) =>
    mutateWs(
      (d) => {
        for (const n of d.notifications) if (ids.includes(n.id)) n.read = true;
      },
      { quiet: true, actor: { id: me.id, name: me.fullName, type: 'TENANT_USER' } },
    );
  const quiet = me.quietHours.enabled;
  return (
    <MScreen
      header={
        <MHeader
          title="Notifications"
          subtitle={quiet ? `Quiet hours ${me.quietHours.start}–${me.quietHours.end}` : undefined}
          back
          right={
            unread > 0 ? (
              <button type="button" onClick={() => markRead(mine.filter((n) => !n.read).map((n) => n.id))} className="h-11 rounded-full px-3 text-[13px] font-semibold text-brand-700 active:bg-brand-50">
                Mark all read
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup value={tab} onChange={setTab} options={[{ key: 'all', label: 'All' }, { key: 'unread', label: 'Unread', count: unread }]} />
      </div>
      {list.length === 0 ? (
        <MEmpty icon={BellRing} title={tab === 'unread' ? 'No unread notifications' : 'No notifications yet'} />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {list.map((n) => (
              <MRow
                key={n.id}
                onClick={() => {
                  if (!n.read) markRead([n.id]);
                  navigate(resolveLink('MOBILE', n.link));
                }}
                left={<span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', n.read ? 'bg-transparent' : n.priority === 'HIGH' ? 'bg-red-500' : 'bg-brand-600')} />}
                title={<span className={n.read ? 'font-normal text-ink-2' : 'font-semibold'}>{n.title}</span>}
                subtitle={n.body}
                meta={<span className="text-[12px] text-ink-3">{n.module} · {relativeTime(n.at)}{n.mandatory ? ' · mandatory' : ''}</span>}
              />
            ))}
          </MList>
        </div>
      )}
    </MScreen>
  );
}
