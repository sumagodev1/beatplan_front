import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Bell, BellRing, CheckCheck, ExternalLink, Lock, MailOpen, Mail, Send, ShieldAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  FilterBar,
  IconButton,
  Panel,
  SearchInput,
  Segmented,
  Select,
  SimulatedBadge,
  StatCard,
  Switch,
  Callout,
} from '@/components/ui';
import { useMe, usePerms, useTerm, useWorkspace, resolveLink } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { notify } from '@/lib/notify';
import { fmtDateTime, localDateOf, todayISO, addDays, relativeTime, hhmm, nowISO } from '@/lib/time';
import { cn, uniq } from '@/lib/utils';
import type { AppNotification } from '@/types';
import { getPushSettings, inQuietWindow, localeLabel, renderText, sampleVars } from './meta';

/** Route key used for deep links when a test notification is generated for an event's module. */
export const MODULE_LINK: Record<string, string> = {
  Approvals: 'approvals',
  'Beat plans': 'beat-plans',
  Attendance: 'attendance',
  Visits: 'visits',
  Tasks: 'tasks',
  Expenses: 'expenses',
  Customers: 'customers',
  GPS: 'tracking',
  Security: 'devices',
  Configuration: 'settings',
  Platform: 'settings',
};

function dayBucket(at: string): string {
  const d = localDateOf(at);
  const today = todayISO();
  if (d === today) return 'Today';
  if (d === addDays(today, -1)) return 'Yesterday';
  if (d >= addDays(today, -7)) return 'Earlier this week';
  return 'Older';
}

export function NotificationCenter() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const [view, setView] = useState<'mine' | 'all'>('mine');
  const [q, setQ] = useState('');
  const [module, setModule] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [priority, setPriority] = useState('');
  const [limit, setLimit] = useState(40);
  const [testOpen, setTestOpen] = useState(false);
  const canAll = perms.isOrgAdmin;
  const effView = canAll ? view : 'mine';

  const empName = useMemo(() => new Map(ws.employees.map((e) => [e.id, e.fullName])), [ws.employees]);
  const base = useMemo(() => ws.notifications.filter((n) => (effView === 'all' ? true : n.userId === me.id || n.userId === '*')), [ws.notifications, effView, me.id]);
  const modules = useMemo(() => uniq(base.map((n) => n.module)).sort(), [base]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return base
      .filter((n) => (!module || n.module === module) && (!unreadOnly || !n.read) && (!priority || (priority === 'MANDATORY' ? n.mandatory : n.priority === priority)))
      .filter((n) => !s || `${n.title} ${n.body} ${empName.get(n.userId) ?? ''}`.toLowerCase().includes(s))
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [base, q, module, unreadOnly, priority, empName]);

  const unread = base.filter((n) => !n.read).length;
  const high = base.filter((n) => !n.read && n.priority === 'HIGH').length;
  const today = base.filter((n) => localDateOf(n.at) === todayISO()).length;

  const setRead = (ids: string[], read: boolean) =>
    mutateWs(
      (d) => {
        const set = new Set(ids);
        for (const n of d.notifications) if (set.has(n.id)) n.read = read;
      },
      { quiet: true },
    );

  const markAll = () => {
    const ids = rows.filter((n) => !n.read).map((n) => n.id);
    if (!ids.length) return;
    if (setRead(ids, true)) toast.success(`${ids.length} notification${ids.length === 1 ? '' : 's'} marked as read`);
  };

  const open = (n: AppNotification) => {
    if (!n.read) setRead([n.id], true);
    navigate(resolveLink('ORG', n.link));
  };

  const shown = rows.slice(0, limit);
  const groups: { label: string; items: AppNotification[] }[] = [];
  for (const n of shown) {
    const label = dayBucket(n.at);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(n);
    else groups.push({ label, items: [n] });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Unread" value={unread} icon={Bell} hint={effView === 'all' ? 'across all users' : 'in your inbox'} onClick={() => setUnreadOnly(true)} />
        <StatCard label="High priority unread" value={high} icon={BellRing} onClick={() => { setPriority('HIGH'); setUnreadOnly(true); }} />
        <StatCard label="Mandatory alerts" value={base.filter((n) => n.mandatory).length} icon={ShieldAlert} hint="bypass quiet hours" onClick={() => setPriority('MANDATORY')} />
        <StatCard label="Received today" value={today} icon={Mail} />
      </div>

      <FilterBar
        right={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={CheckCheck} onClick={markAll} disabled={!rows.some((n) => !n.read)}>
              Mark all read
            </Button>
            <Button size="sm" variant="primary" icon={Send} onClick={() => setTestOpen(true)}>
              Send test to me
            </Button>
          </div>
        }
      >
        {canAll && (
          <Segmented ariaLabel="Whose notifications"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { key: 'mine', label: 'My inbox' },
              { key: 'all', label: 'All users' },
            ]}
          />
        )}
        <SearchInput value={q} onChange={setQ} placeholder="Search notifications…" className="w-full sm:w-60" />
        <Select selectSize="sm" value={module} onChange={setModule} options={[{ value: '', label: 'All modules' }, ...modules.map((m) => ({ value: m, label: m }))]} className="w-40" />
        <Select
          selectSize="sm"
          value={priority}
          onChange={setPriority}
          options={[
            { value: '', label: 'Any priority' },
            { value: 'HIGH', label: 'High priority' },
            { value: 'NORMAL', label: 'Normal' },
            { value: 'MANDATORY', label: 'Mandatory only' },
          ]}
          className="w-40"
        />
        <Switch size="sm" checked={unreadOnly} onChange={setUnreadOnly} label="Unread only" />
      </FilterBar>

      <Panel
        title={effView === 'all' ? 'All notifications in this organization' : 'Your notifications'}
        description={`${rows.length} shown · in-app delivery is local to this demo; push, email, SMS and WhatsApp copies are simulated`}
        bodyClassName="p-0"
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={base.length === 0 ? 'No notifications yet' : 'Nothing matches these filters'}
            description={base.length === 0 ? 'Send yourself a test notification to see how events are delivered.' : 'Clear the filters to see everything.'}
            action={
              base.length === 0 ? (
                <Button size="sm" icon={Send} onClick={() => setTestOpen(true)}>
                  Send test to me
                </Button>
              ) : (
                <Button size="sm" onClick={() => { setQ(''); setModule(''); setUnreadOnly(false); setPriority(''); }}>
                  Clear filters
                </Button>
              )
            }
          />
        ) : (
          <div>
            {groups.map((g) => (
              <div key={g.label}>
                <div className="border-b border-line bg-slate-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{g.label}</div>
                <ul className="divide-y divide-line">
                  {g.items.map((n) => (
                    <li key={n.id} className={cn('flex items-start gap-3 px-4 py-3', !n.read && 'bg-brand-50/40')}>
                      <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-slate-200' : n.priority === 'HIGH' ? 'bg-red-500' : 'bg-brand-600')} aria-label={n.read ? 'Read' : 'Unread'} />
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(n)}>
                        <span className={cn('block text-sm', n.read ? 'text-ink-2' : 'font-medium text-ink')}>{n.title}</span>
                        <span className="mt-0.5 block text-[13px] text-ink-3">{n.body}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-4">
                          <Badge tone="neutral">{n.module}</Badge>
                          {n.priority === 'HIGH' && <Badge tone="red">High</Badge>}
                          {n.mandatory && (
                            <Badge tone="amber" icon={<Lock size={10} />}>
                              Mandatory
                            </Badge>
                          )}
                          {effView === 'all' && <span>To {n.userId === '*' ? 'everyone' : empName.get(n.userId) ?? n.userId}</span>}
                          <span title={fmtDateTime(n.at)}>{relativeTime(n.at)}</span>
                          <span className="font-mono">{n.eventKey}</span>
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconButton size="sm" icon={n.read ? Mail : MailOpen} label={n.read ? 'Mark as unread' : 'Mark as read'} onClick={() => setRead([n.id], !n.read)} />
                        <IconButton size="sm" icon={ExternalLink} label="Open linked page" onClick={() => open(n)} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {rows.length > limit && (
              <div className="border-t border-line p-3 text-center">
                <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + 40)}>
                  Show more ({rows.length - limit} remaining)
                </Button>
              </div>
            )}
          </div>
        )}
      </Panel>

      <SendTestDialog open={testOpen} onClose={() => setTestOpen(false)} />
    </div>
  );
}

/** "Send test notification to me" — renders the template in my language and drops it into my inbox. */
export function SendTestDialog({ open, onClose, eventKey }: { open: boolean; onClose: () => void; eventKey?: string }) {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const [key, setKey] = useState(eventKey ?? ws.notificationEvents[0]?.key ?? '');
  const [locale, setLocale] = useState(me.language || 'en');
  const ev = ws.notificationEvents.find((e) => e.key === (eventKey ?? key));
  const locales = uniq([...(ws.localization.languagesEnabled ?? ['en']), ...Object.keys(ev?.templates ?? {})]);
  const tpl = ev ? ev.templates[locale] ?? ev.templates.en : undefined;
  const vars = useMemo(() => ({ ...sampleVars(ws), employee: me.fullName }), [ws, me.fullName]);
  const push = getPushSettings(ws);
  const nowT = hhmm(nowISO());
  const myQuiet = me.quietHours.enabled ? me.quietHours : { start: ws.policies.notification.quietHoursStart, end: ws.policies.notification.quietHoursEnd };
  const quietNow = inQuietWindow(nowT, myQuiet.start, myQuiet.end);
  const held = quietNow && !ev?.mandatory;

  const send = () => {
    if (!ev || !tpl) return;
    const title = renderText(tpl.subject, vars, ws.terminology);
    const body = renderText(tpl.body, vars, ws.terminology);
    const ok = mutateWs(
      (d) => {
        notify(d, [me.id], { title: `[Test] ${title}`, body, eventKey: ev.key, module: ev.module, link: MODULE_LINK[ev.module] ?? 'settings', priority: ev.mandatory ? 'HIGH' : 'NORMAL', mandatory: ev.mandatory });
      },
      { audit: { module: 'Notifications', action: 'notification.test_sent', target: term.t(ev.name), after: { locale, channels: Object.entries(ev.channels).filter(([, v]) => v).map(([k]) => k) } } },
    );
    if (!ok) return;
    const others = (['push', 'email', 'sms', 'whatsapp'] as const).filter((c) => ev.channels[c] && ws.channels.find((x) => x.key === c)?.enabled);
    toast.success(
      'Test notification delivered to your inbox',
      others.length
        ? `${others.map((c) => (c === 'push' ? (held && push.quietBehaviour === 'HOLD' ? 'push (held for quiet hours)' : 'push') : c)).join(', ')} — simulated, no provider was contacted.`
        : 'In-app only for this event.',
    );
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send test notification to me"
      description="Renders the event template with sample data and delivers it to your in-app inbox."
      icon={Send}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Send} onClick={send} disabled={!tpl}>
            Send test
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!eventKey && (
          <Field label="Event">
            <Select value={key} onChange={setKey} options={ws.notificationEvents.map((e) => ({ value: e.key, label: `${term.t(e.name)} · ${e.module}` }))} />
          </Field>
        )}
        <Field label="Language" hint={ev && !ev.templates[locale] ? `No ${localeLabel(locale)} template — English will be used.` : undefined}>
          <Select value={locale} onChange={setLocale} options={locales.map((l) => ({ value: l, label: localeLabel(l) }))} />
        </Field>
        {tpl && (
          <div className="rounded-lg border border-line bg-slate-50 p-3">
            <div className="text-[13px] font-semibold text-ink">{renderText(tpl.subject, vars, ws.terminology)}</div>
            <div className="mt-0.5 text-[13px] text-ink-2">{renderText(tpl.body, vars, ws.terminology)}</div>
          </div>
        )}
        {ev && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
            Channels for this event:
            {(Object.keys(ev.channels) as (keyof typeof ev.channels)[])
              .filter((c) => ev.channels[c])
              .map((c) => (
                <Badge key={c} tone="blue">
                  {c === 'inApp' ? 'In-app' : c.toUpperCase()}
                </Badge>
              ))}
            <SimulatedBadge label="External channels simulated" />
          </div>
        )}
        {quietNow && (
          <Callout tone={ev?.mandatory ? 'info' : 'warning'} title={`Your quiet hours are active (${myQuiet.start}–${myQuiet.end})`}>
            {ev?.mandatory ? 'This is a mandatory alert, so it bypasses quiet hours.' : `Push would be ${push.quietBehaviour === 'HOLD' ? 'held until the window ends' : push.quietBehaviour === 'SILENT' ? 'delivered silently' : 'rolled into the morning digest'}; the in-app copy is still delivered.`}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
