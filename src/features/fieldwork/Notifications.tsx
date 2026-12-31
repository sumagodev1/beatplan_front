/**
 * Phase 9 notifications on the web (PHASE9_CONTRACT §2, A2.7 OA-27): the notification centre (my inbox, keyset pages,
 * mark read / all read, deep links that the target screen re-checks), my preferences (event × channel, mandatory
 * events locked, quiet hours from the policy), and the organization's notification settings — events (on / off,
 * urgent, default channels), templates per channel and language with a live preview, channels and the delivery log.
 * The header bell reads the unread count (polling every 60 s and on focus — the WebSocket `notification.count` event
 * replaces polling once the realtime client lands).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Bell, BellOff, CheckCheck, FileText, Inbox, Radio, ScrollText, Settings2, SlidersHorizontal } from 'lucide-react';
import { getLocale, hasMessage, t, type MessageKey } from '@/i18n';
import { usePerms } from '@/hooks';
import { useSession } from '@/store/session';
import { ApiError } from '@/api';
import { Badge, Button, Card, Checkbox, DataTable, Drawer, EmptyState, Field, FilterBar, Input, PageHeader, SavingFieldset, Select, Switch, Tabs, Textarea, type Column } from '@/components/ui';
import { ActionError, LoadingState, Pager, useDebounced, usePaged } from '@/features/platform/ui';
import { errorMessage } from '@/features/platform/errors';
import { labelOf } from '@/features/studio/hooks';
import { PERMS8 } from '@/features/planning/perms';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { confirm, toast } from '@/store/toast';
import { useCloseGuard } from '@/features/orgcore/ui';
import { notificationsApi, notifyAdminApi, type NotificationStatus } from './api';
import { CHANNELS, DELIVERY_STATUSES, type AdminEvent, type AdminTemplate, type Delivery, type NotificationItem, type NotificationPreferences } from './schemas';
import { codeWord, useData, useFieldFormat, useP9, useP9Paths } from './ui';

const channelText = (c: string) => codeWord('channel', c);
/** A provider in words (review UI M10): known providers have a friendly name, others show as the server sent them. */
const providerText = (p: string) => codeWord('provider', p);
/** A language in its own name (`p9.lang.<code>` when the app has it, else Intl.DisplayNames, else the code). */
const languageText = (code: string) => {
  if (hasMessage(`p9.lang.${code}`)) return t(`p9.lang.${code}` as MessageKey);
  try {
    return new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
};

/* ---------------- bell (header) ---------------- */
let bellListeners: (() => void)[] = [];
/** Ask every mounted bell to read the count again (after marking read on a screen). */
export function bumpNotificationBell() {
  bellListeners.forEach((f) => f());
}
export function useUnreadCount(enabled: boolean): number | null {
  const userId = useSession((s) => s.userId);
  const [n, setN] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const again = () => setTick((x) => x + 1);
    bellListeners.push(again);
    const timer = window.setInterval(again, 60_000);
    window.addEventListener('focus', again);
    return () => {
      bellListeners = bellListeners.filter((f) => f !== again);
      window.clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !userId) return;
    let live = true;
    notificationsApi.count().then(
      (c) => live && setN(c.unread),
      () => live && setN(null),
    );
    return () => {
      live = false;
    };
  }, [enabled, userId, tick]);
  return n;
}

/**
 * Notices the server sends without a link whose place the client knows by the notice code (no server change): the
 * productive-rule notice (§13.B1) opens the Policy Center of the organization portal — only its policy editors get it;
 * an export notice (§6.7) opens my exports.
 */
const exportsPage = (paths: ReturnType<typeof useP9Paths>) => (paths.portal === 'ORG' ? '/org/reports/exports' : paths.portal === 'MANAGER' ? '/mgr/reports/exports' : null);
const NOTICE_LINKS: Record<string, (paths: ReturnType<typeof useP9Paths>) => string | null> = {
  'policy.productive_rule_option': (paths) => (paths.portal === 'ORG' ? '/org/settings?tab=policies' : null),
  // Phase 11 §6.7: an export of mine is ready or failed — my exports list (organization and team portal, §9).
  'export.ready': exportsPage,
  'export.failed': exportsPage,
};

/** Where a notification's link opens in this portal (the target screen re-checks permission and scope). */
export function linkTarget(n: Pick<NotificationItem, 'link'> & { templateKey?: string }, paths: ReturnType<typeof useP9Paths>): string | null {
  if (!n.link?.route && n.templateKey && Object.hasOwn(NOTICE_LINKS, n.templateKey)) return NOTICE_LINKS[n.templateKey](paths);
  const r = n.link?.route;
  const p = n.link?.params ?? {};
  // §11.2: params come from the event data (`id`, `date`, `userId`); older keys are read too.
  const pick = (...keys: string[]) => {
    for (const k of keys) if (typeof p[k] === 'string' && p[k]) return encodeURIComponent(p[k] as string);
    return null;
  };
  const id = (...more: string[]) => pick('id', ...more);
  const org = paths.portal === 'ORG';
  const mgr = paths.portal === 'MANAGER';
  switch (r) {
    case 'tasks':
      return id('taskId') ? `${paths.tasks}?task=${id('taskId')}` : paths.tasks;
    case 'visit':
    case 'visits':
      return id('visitId') ? paths.visit(decodeURIComponent(id('visitId')!)) : paths.visits;
    case 'attendance': {
      // UI review M3: the day the alert is about (date, person, day id); a correction (id only) opens Corrections.
      if (paths.portal === 'EMPLOYEE') return paths.attendance;
      const q = new URLSearchParams();
      const date = typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : null;
      const user = typeof p.userId === 'string' && p.userId ? p.userId : null;
      const rawId = typeof p.id === 'string' && p.id ? p.id : null;
      if (date || user) {
        q.set('tab', 'register');
        if (date) q.set('date', date);
        if (user) q.set('user', user);
        if (rawId && date) q.set('day', rawId);
      } else if (rawId) {
        q.set('tab', 'corrections');
      }
      const s = q.toString();
      return s ? `${paths.attendance}?${s}` : paths.attendance;
    }
    case 'leave':
      return paths.leave;
    case 'expenses':
      return id('claimId') ? `${paths.expenses}?claim=${id('claimId')}` : paths.expenses;
    case 'tracking':
      return paths.portal === 'EMPLOYEE' ? null : paths.tracking;
    case 'tracking.alerts': {
      // M3: "Employee offline" and other tracking alerts → the Alerts tab (the person kept as focus).
      if (paths.portal === 'EMPLOYEE') return null;
      const user = pick('userId');
      return `${paths.tracking}?tab=alerts${user ? `&user=${user}` : ''}`;
    }
    case 'approvals': {
      const base = org ? '/org/approvals' : mgr ? '/mgr/approvals' : null;
      return base && id('requestId') ? `${base}?request=${id('requestId')}` : base;
    }
    case 'exceptions':
      return paths.portal === 'EMPLOYEE' ? null : id('exceptionId') ? `${paths.exceptions}?exception=${id('exceptionId')}` : paths.exceptions;
    case 'replanning':
      return org ? '/org/exceptions/replanning' : mgr ? '/mgr/replanning' : null;
    case 'issues':
      return org ? (id('issueId') ? `/org/issues/${id('issueId')}` : '/org/issues') : mgr ? (id('issueId') ? `/mgr/issues/${id('issueId')}` : '/mgr/issues') : null;
    case 'plans':
      return org
        ? id('planId')
          ? `/org/beat-plans/${id('planId')}`
          : '/org/beat-plans'
        : mgr
          ? id('planId')
            ? `/mgr/plan-builder/${id('planId')}`
            : '/mgr/plan-builder'
          : id('planId')
            ? `/me/beat-plan/${id('planId')}`
            : '/me/beat-plan';
    case 'targets': {
      // `target.shortfall` (B10): the achievement of the person or unit the notice is about, in its period
      const period = pick('periodId');
      const subject = pick('subjectId');
      const kind = p.subjectKind === 'USER' ? 'user' : p.subjectKind === 'NODE' ? 'node' : null;
      if (paths.portal === 'EMPLOYEE') return period ? `/me/targets?period=${period}` : '/me/targets';
      const base = org ? '/org/targets' : '/mgr/targets';
      return period && subject && kind ? `${base}?tab=achievement&period=${period}&${kind}=${subject}` : base;
    }
    case 'customer':
      return org ? (id('customerId') ? `/org/customers/${id('customerId')}` : '/org/customers') : null;
    case 'roles':
      // `role.permissions_not_added` (server a4df908): `{ id }` opens the role, `{}` the list; roles live in the
      // organization portal only
      return org ? (id('roleId') ? `/org/roles/${id('roleId')}` : '/org/roles') : null;
    case 'notifications':
      return paths.notifications;
    case 'record': {
      // Phase 10 §11.5 / §11.8: workflow notify / SLA reminders → the record in its entity's records page (org and
      // manager portals; the server checks access again when the record opens).
      const key = pick('entityKey');
      if (!paths.records || !key) return null;
      return id('recordId') ? `${paths.records}/${key}?record=${id('recordId')}` : `${paths.records}/${key}`;
    }
    default:
      // `sync` and unknown routes belong to the phone: the item shows without a link.
      return null;
  }
}

/* ---------------- inbox ---------------- */
export function NotificationInbox({ compact = false, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const fmt = useFieldFormat();
  const paths = useP9Paths();
  // a target shortfall also reaches people whose role has no targets screen (the demo's Field Employee): text without a link
  const seesTargets = usePerms().any(...PERMS8.targetView);
  const [status, setStatus] = useState<NotificationStatus>('all');
  const [rows, setRows] = useState<NotificationItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setError(null);
    notificationsApi.list({ status, limit: compact ? 8 : 30 }).then(
      (p) => {
        if (!live) return;
        setRows(p.items);
        setCursor(p.nextCursor);
        setHasMore(p.hasMore);
      },
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [status, reload, compact]);
  const more = async () => {
    try {
      const p = await notificationsApi.list({ status, cursor, limit: 30 });
      setRows((r) => [...(r ?? []), ...p.items]);
      setCursor(p.nextCursor);
      setHasMore(p.hasMore);
    } catch (e) {
      toast.failed(e, errorMessage(e));
    }
  };
  const markRead = async (body: { ids?: string[]; all?: true }) => {
    setBusy(true);
    try {
      await notificationsApi.read(body);
      bumpNotificationBell();
      setRows((r) => (r ?? []).map((n) => (body.all || body.ids?.includes(n.id) ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)).filter((n) => status === 'all' || !n.readAt));
    } catch (e) {
      toast.failed(e, errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  if (error && !rows) return <ErrorState error={error} onRetry={() => setReload((x) => x + 1)} compact={compact} />;
  if (!rows) return <LoadingState />;
  const unread = rows.filter((n) => !n.readAt);
  return (
    <div data-testid="p9-inbox">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Tabs
          size="sm"
          value={status}
          onChange={setStatus}
          items={[
            { key: 'all', label: t('p9.notif.all') },
            { key: 'unread', label: t('p9.notif.unread') },
          ]}
        />
        <Button size="sm" variant="ghost" icon={CheckCheck} disabled={!unread.length} loading={busy} onClick={() => void markRead({ all: true })} data-testid="p9-inbox-readall">
          {t('p9.notif.readAll')}
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState compact={compact} icon={BellOff} title={t(status === 'unread' ? 'p9.notif.emptyUnread' : 'p9.notif.empty')} description={t('p9.notif.emptyHint')} />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-label={t('p9.notif.list')}>
          {rows.map((n) => {
            const to = n.link?.route === 'targets' && !seesTargets ? null : linkTarget(n, paths);
            const { title: nTitle, body: nBody } = notificationText(n);
            const title = (
              <span className="flex flex-wrap items-center gap-1.5">
                {!n.readAt && <span className="h-2 w-2 rounded-full bg-brand-600" role="img" aria-label={t('p9.notif.unreadDot')} />}
                <span className={n.readAt ? 'text-ink-2' : 'font-semibold text-ink-1'}>{nTitle}</span>
                {n.urgent && <Badge tone="red">{t('p9.notif.urgent')}</Badge>}
                {n.mandatory && <Badge tone="violet">{t('p9.notif.mandatory')}</Badge>}
              </span>
            );
            return (
              <li key={n.id} className="flex items-start justify-between gap-3 px-3 py-2.5" data-testid="p9-notif" data-read={Boolean(n.readAt)}>
                <div className="min-w-0">
                  {to ? (
                    <Link
                      to={to}
                      className="hover:underline"
                      onClick={() => {
                        if (!n.readAt) void markRead({ ids: [n.id] });
                        onNavigate?.();
                      }}
                    >
                      {title}
                    </Link>
                  ) : (
                    title
                  )}
                  <p className="mt-0.5 text-[13px] text-ink-2">{nBody}</p>
                  <p className="mt-0.5 text-xs text-ink-3">
                    {labelOf(n.eventLabels, n.eventCode)} · {fmt.dateTime(n.createdAt)}
                  </p>
                </div>
                {!n.readAt && (
                  <Button size="xs" variant="ghost" onClick={() => void markRead({ ids: [n.id] })} aria-label={t('p9.notif.markReadOne', { title: nTitle })}>
                    {t('p9.notif.markRead')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && !compact && (
        <div className="mt-2 text-center">
          <Button size="sm" variant="secondary" onClick={() => void more()} data-testid="p9-inbox-more">
            {t('common.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ---------------- my preferences ---------------- */
export function PreferencesPanel() {
  const res = useData(() => notificationsApi.preferences(), []);
  const [draft, setDraft] = useState<NotificationPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const prefs = draft ?? res.data;
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!prefs) return <LoadingState />;
  const changes = draft && res.data ? diffPrefs(res.data, draft) : [];
  const toggle = (eventCode: string, channel: string, enabled: boolean) =>
    setDraft({ ...prefs, events: prefs.events.map((e) => (e.eventCode !== eventCode ? e : { ...e, channels: e.channels.map((c) => (c.channel === channel ? { ...c, enabled } : c)) })) });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await notificationsApi.savePreferences({ version: prefs.version, events: changes });
      res.setData(next);
      setDraft(null);
      toast.success(t('p9.pref.saved'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="p9-prefs">
      <p className="mb-3 text-sm text-ink-2">
        {prefs.quietHours.start && prefs.quietHours.end ? t('p9.pref.quiet', { start: prefs.quietHours.start, end: prefs.quietHours.end }) : t('p9.pref.noQuiet')}
      </p>
      <Card padded={false}>
        <SavingFieldset busy={busy} className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('p9.pref.caption')}</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-3">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('p9.pref.event')}
                </th>
                {CHANNELS.map((c) => (
                  <th key={c} scope="col" className="px-3 py-2 text-center font-medium">
                    {channelText(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {prefs.events.map((e) => (
                <tr key={e.eventCode} className="border-b border-line last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-normal text-ink-1">
                    {labelOf(e.labels, e.eventCode)}
                    {e.mandatory && (
                      <Badge tone="violet" className="ml-1.5">
                        {t('p9.notif.mandatory')}
                      </Badge>
                    )}
                  </th>
                  {CHANNELS.map((ch) => {
                    const c = e.channels.find((x) => x.channel === ch);
                    if (!c || !c.available)
                      return (
                        <td key={ch} className="px-3 py-2 text-center text-ink-4" aria-label={t('p9.pref.unavailable')}>
                          —
                        </td>
                      );
                    return (
                      <td key={ch} className="px-3 py-2 text-center">
                        <span className="inline-flex">
                          <Checkbox
                            checked={c.enabled}
                            disabled={c.locked}
                            onChange={(v) => toggle(e.eventCode, ch, v)}
                            label={<span className="sr-only">{t('p9.pref.cell', { event: labelOf(e.labels, e.eventCode), channel: channelText(ch) })}</span>}
                          />
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </SavingFieldset>
      </Card>
      <div className="mt-3 flex items-center gap-2">
        <Button disabled={!changes.length} loading={busy} onClick={() => void save()} data-testid="p9-prefs-save">
          {t('p9.pref.save')}
        </Button>
        {draft && (
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
            {t('common.cancel')}
          </Button>
        )}
      </div>
      <ActionError
        error={error}
        onAlreadySaved={() => {
          setDraft(null);
          setError(null);
          res.reload();
        }}
      />
    </div>
  );
}
export function diffPrefs(a: NotificationPreferences, b: NotificationPreferences) {
  const out: { eventCode: string; channel: string; enabled: boolean }[] = [];
  for (const e of b.events)
    for (const c of e.channels) {
      const was = a.events.find((x) => x.eventCode === e.eventCode)?.channels.find((x) => x.channel === c.channel)?.enabled;
      if (was !== undefined && was !== c.enabled) out.push({ eventCode: e.eventCode, channel: c.channel, enabled: c.enabled });
    }
  return out;
}

/* ---------------- page: notification centre (every portal) ---------------- */
type CentreTab = 'inbox' | 'prefs';
/**
 * Phase 10 §11.5 deep link `…/notifications?open=<id>` (push / e-mail): opens the notification through GET
 * /me/notifications/:id (marks it read) and goes to its link; a notification without a web link stays on the inbox.
 */
function OpenNotification({ id, onDone }: { id: string; onDone: () => void }) {
  const paths = useP9Paths();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    notificationsApi.open(id).then(
      (n) => {
        if (!live) return;
        bumpNotificationBell();
        const to = linkTarget(n, paths);
        if (to) navigate(to, { replace: true });
        else onDone();
      },
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [id, paths, navigate, onDone, tick]);
  // UI review L10: a malformed or unknown id (400 / 404) is a notification that is gone, not a form or page error.
  const gone = error instanceof ApiError && (error.status === 404 || error.status === 400);
  if (error && gone)
    return (
      <div className="mb-4" data-testid="p10-notif-open-error">
        <EmptyState icon={BellOff} title={t('p10.notif.gone')} description={t('p10.notif.goneBody')} compact />
        <Button variant="secondary" size="sm" className="mt-2" onClick={onDone}>
          {t('p10.notif.toInbox')}
        </Button>
      </div>
    );
  if (error)
    return (
      <div className="mb-4" data-testid="p10-notif-open-error">
        <ErrorState
          error={error}
          onRetry={() => {
            setError(null);
            setTick((n) => n + 1);
          }}
        />
        <Button variant="secondary" size="sm" className="mt-2" onClick={onDone}>
          {t('p10.notif.toInbox')}
        </Button>
      </div>
    );
  return <LoadingState />;
}

export function NotificationCentrePage() {
  const [params, setParams] = useSearchParams();
  const tab: CentreTab = params.get('tab') === 'prefs' ? 'prefs' : 'inbox';
  const openId = params.get('open');
  const clearOpen = useCallback(() => setParams({}, { replace: true }), [setParams]);
  const p = useP9();
  const portal = useP9Paths().portal;
  return (
    <>
      <PageHeader
        icon={Bell}
        title={t('p9.notif.title')}
        description={t('p9.notif.subtitle')}
        actions={
          p.notifyAdmin && portal === 'ORG' ? (
            <Link to="/org/notifications/settings" className="text-sm font-medium text-brand-700 hover:underline">
              {t('p9.nset.title')}
            </Link>
          ) : undefined
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParams(k === 'inbox' ? {} : { tab: k }, { replace: true })}
        items={[
          { key: 'inbox', label: t('p9.notif.inbox'), icon: Inbox },
          { key: 'prefs', label: t('p9.pref.title'), icon: SlidersHorizontal },
        ]}
      />
      {openId ? <OpenNotification id={openId} onDone={clearOpen} /> : tab === 'inbox' ? <NotificationInbox /> : <PreferencesPanel />}
    </>
  );
}

/* ---------------- page: notification settings (OA-27) ---------------- */
type SettingsTab = 'events' | 'templates' | 'channels' | 'log';
export function NotificationSettingsPage() {
  const p = useP9();
  const [params, setParams] = useSearchParams();
  const tabs: SettingsTab[] = [...(p.notifyAdmin ? (['events', 'templates'] as const) : []), ...(p.notifyChannels ? (['channels', 'log'] as const) : [])];
  const raw = params.get('tab') as SettingsTab | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0];
  return (
    <>
      <PageHeader icon={Settings2} title={t('p9.nset.title')} description={t('p9.nset.subtitle')} />
      {!tab ? (
        <DeniedState />
      ) : (
        <>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(k) => setParams({ tab: k }, { replace: true })}
            items={[
              { key: 'events', label: t('p9.nset.events'), icon: Bell, hidden: !tabs.includes('events') },
              { key: 'templates', label: t('p9.nset.templates'), icon: FileText, hidden: !tabs.includes('templates') },
              { key: 'channels', label: t('p9.nset.channels'), icon: Radio, hidden: !tabs.includes('channels') },
              { key: 'log', label: t('p9.nset.log'), icon: ScrollText, hidden: !tabs.includes('log') },
            ]}
          />
          {tab === 'events' && <EventsPanel canEdit={p.notifyChannels} />}
          {tab === 'templates' && <TemplatesPanel canEdit={p.notifyTemplates} />}
          {tab === 'channels' && <ChannelsPanel />}
          {tab === 'log' && <DeliveryLog />}
        </>
      )}
    </>
  );
}

function EventsPanel({ canEdit }: { canEdit: boolean }) {
  const res = useData(() => notifyAdminApi.events(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const update = async (e: AdminEvent, patch: { enabled?: boolean; urgent?: boolean; defaultChannels?: string[] }) => {
    // Review UI H3: switching an event on / off or urgent changes it for everyone — say so and ask first.
    const event = labelOf(e.labels, e.eventCode);
    const ask =
      patch.enabled !== undefined
        ? {
            title: t(patch.enabled ? 'p9.nset.eventOnTitle' : 'p9.nset.eventOffTitle', { event }),
            message: t(patch.enabled ? 'p9.nset.eventOnBody' : 'p9.nset.eventOffBody', { event }),
            danger: !patch.enabled,
          }
        : patch.urgent !== undefined
          ? { title: t(patch.urgent ? 'p9.nset.urgentOnTitle' : 'p9.nset.urgentOffTitle', { event }), message: t(patch.urgent ? 'p9.nset.urgentOnBody' : 'p9.nset.urgentOffBody'), danger: false }
          : null;
    if (ask && !(await confirm({ title: ask.title, message: ask.message, confirmLabel: t('p9.nset.confirmChange'), cancelLabel: t('p9.nset.keepAsIs'), tone: ask.danger ? 'danger' : 'primary' })))
      return;
    setBusy(e.eventCode);
    try {
      const next = await notifyAdminApi.updateEvent(e.eventCode, { ...(e.version ? { version: e.version } : {}), ...patch });
      res.setData((res.data ?? []).map((x) => (x.eventCode === next.eventCode ? next : x)));
      toast.success(t('p9.nset.eventSaved', { event: labelOf(next.labels, next.eventCode) }));
    } catch (err) {
      toast.failed(err, errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const cols: Column<AdminEvent>[] = [
    {
      key: 'event',
      header: t('p9.pref.event'),
      cell: (e) => (
        <span>
          <span className="font-medium text-ink-1">{labelOf(e.labels, e.eventCode)}</span>
          {e.platformMandatory && (
            <Badge tone="violet" className="ml-1.5">
              {t('p9.notif.mandatory')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'enabled',
      header: t('p9.nset.enabled'),
      cell: (e) => (
        <Switch
          checked={e.enabled}
          disabled={!canEdit || e.platformMandatory || busy === e.eventCode}
          onChange={(v) => void update(e, { enabled: v })}
          aria-label={t('p9.nset.enableEvent', { event: labelOf(e.labels, e.eventCode) })}
        />
      ),
    },
    {
      key: 'urgent',
      header: t('p9.notif.urgent'),
      cell: (e) => (
        <Switch
          checked={e.urgent}
          disabled={!canEdit || busy === e.eventCode}
          onChange={(v) => void update(e, { urgent: v })}
          aria-label={t('p9.nset.urgentEvent', { event: labelOf(e.labels, e.eventCode) })}
        />
      ),
    },
    {
      key: 'channels',
      header: t('p9.nset.defaultChannels'),
      cell: (e) => (
        <span className="flex flex-wrap gap-2">
          {CHANNELS.map((ch) => (
            <Checkbox
              key={ch}
              checked={e.defaultChannels.includes(ch)}
              disabled={!canEdit || ch === 'IN_APP' || busy === e.eventCode}
              onChange={(v) => void update(e, { defaultChannels: v ? [...e.defaultChannels, ch] : e.defaultChannels.filter((x) => x !== ch) })}
              label={channelText(ch)}
            />
          ))}
        </span>
      ),
    },
  ];
  return (
    <div data-testid="p9-events">
      {!canEdit && <p className="mb-2 text-sm text-ink-3">{t('p9.nset.readOnly')}</p>}
      <DataTable rows={res.data} columns={cols} rowKey={(e) => e.eventCode} pageSize={100} sortMode="none" emptyTitle={t('p9.nset.noEvents')} />
    </div>
  );
}

function TemplatesPanel({ canEdit }: { canEdit: boolean }) {
  const [channel, setChannel] = useState<string>('IN_APP');
  const [pick, setLocale] = useState<string>('');
  // Review UI L3: the languages are the ones the organization's templates exist in (the server's list), not a fixed set.
  const all = useData(() => notifyAdminApi.templates({ channel }), [channel]);
  const events = useData(() => notifyAdminApi.events(), []);
  const eventName = useMemo(() => new Map((events.data ?? []).map((e) => [e.eventCode, labelOf(e.labels, e.eventCode)])), [events.data]);
  const locales = useMemo(() => [...new Set((all.data ?? []).map((r) => r.locale))], [all.data]);
  const locale = pick && locales.includes(pick) ? pick : (locales[0] ?? '');
  const res = { ...all, data: all.data ? all.data.filter((r) => r.locale === locale) : null };
  const [open, setOpen] = useState<AdminTemplate | null>(null);
  return (
    <div data-testid="p9-templates">
      <FilterBar>
        <Select value={channel} onChange={setChannel} options={CHANNELS.map((c) => ({ value: c, label: channelText(c) }))} aria-label={t('p9.nset.channel')} data-testid="p9-tpl-channel" />
        <Select value={locale} onChange={setLocale} options={locales.map((l) => ({ value: l, label: languageText(l) }))} aria-label={t('p9.nset.language')} data-testid="p9-tpl-locale" />
      </FilterBar>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={res.data}
          rowKey={(r) => `${r.templateKey}|${r.channel}|${r.locale}`}
          onRowClick={setOpen}
          rowLabel={(r) => t('p9.nset.openTemplate', { key: eventName.get(r.eventCode ?? '') ?? r.templateKey })}
          pageSize={50}
          emptyTitle={t('p9.nset.noTemplates')}
          columns={[
            {
              key: 'event',
              header: t('p9.pref.event'),
              cell: (r) => (
                <span className="flex flex-col">
                  <span className="font-medium text-ink-1">{eventName.get(r.eventCode ?? '') ?? r.templateKey}</span>
                  <code className="text-xs text-ink-3">{r.templateKey}</code>
                </span>
              ),
            },
            { key: 'subject', header: t('p9.nset.subject'), cell: (r) => r.subject ?? '—', hideBelow: 'md' },
            { key: 'source', header: t('p9.nset.source'), cell: (r) => <Badge tone={r.source === 'TENANT' ? 'teal' : 'neutral'}>{codeWord('tplSource', r.source)}</Badge> },
          ]}
        />
      )}
      {open && (
        <TemplateEditor
          tpl={open}
          eventName={eventName.get(open.eventCode ?? '') ?? open.templateKey}
          canEdit={canEdit}
          onClose={(changed) => {
            setOpen(null);
            if (changed) res.reload();
          }}
        />
      )}
    </div>
  );
}

function TemplateEditor({ tpl, eventName, canEdit, onClose }: { tpl: AdminTemplate; eventName: string; canEdit: boolean; onClose: (changed: boolean) => void }) {
  const [subject, setSubject] = useState(tpl.subject ?? '');
  const [body, setBody] = useState(tpl.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const hasSubject = tpl.channel === 'EMAIL' || tpl.channel === 'IN_APP';
  // §11.2: PUSH bodies render only `pushVariables`; the lists come from the server catalogue.
  const allowed = useMemo(() => (tpl.channel === 'PUSH' ? tpl.pushVariables : tpl.variables), [tpl]);
  // Unknown variables are flagged while typing (the server refuses them with UNKNOWN_VARIABLE on save).
  const unknown = useMemo(() => {
    const out = new Set<string>();
    for (const m of `${hasSubject ? subject : ''} ${body}`.matchAll(/\{\{\s*(term\.)?([\w.]+)\s*\}\}/g)) if (!m[1] && !allowed.includes(m[2])) out.add(m[2]);
    return [...out];
  }, [subject, body, hasSubject, allowed]);
  const dirty = body !== tpl.body || (hasSubject && subject !== (tpl.subject ?? ''));
  // §11.12: the server renders the draft (`{ subject?, body? }`) with the catalogue's sample data — debounced while
  // typing; UNKNOWN_VARIABLE / PUSH_VARIABLE_NOT_ALLOWED come back as errors. The saved text renders when unchanged.
  const draftKey = useDebounced(dirty ? JSON.stringify({ subject: hasSubject ? subject : undefined, body }) : '', 400);
  const draft = draftKey ? (JSON.parse(draftKey) as { subject?: string; body: string }) : null;
  const preview = useData(
    () => notifyAdminApi.preview(tpl.templateKey, tpl.channel, tpl.locale, draft ? { ...(draft.subject !== undefined ? { subject: draft.subject } : {}), body: draft.body } : {}),
    [tpl.templateKey, tpl.channel, tpl.locale, draftKey],
  );
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await notifyAdminApi.saveTemplate(tpl.templateKey, tpl.channel, tpl.locale, { ...(tpl.version ? { version: tpl.version } : {}), ...(hasSubject ? { subject } : {}), body });
      toast.success(t('p9.nset.templateSaved'));
      onClose(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  // Review UI M10: closing with typed changes asks first.
  const guardedClose = useCloseGuard(dirty, () => onClose(false));
  const reset = async () => {
    // Review UI H3: resetting throws the organization's text away — show it and ask first.
    const ok = await confirm({
      title: t('p9.nset.resetTitle', { event: eventName }),
      message: t('p9.nset.resetBody', { text: [tpl.subject, tpl.body].filter(Boolean).join(' — ') }),
      confirmLabel: t('p9.nset.resetTemplate'),
      cancelLabel: t('p9.nset.keepAsIs'),
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await notifyAdminApi.resetTemplate(tpl.templateKey, tpl.channel, tpl.locale);
      toast.success(t('p9.nset.templateReset'));
      onClose(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrawerLike title={t('p9.nset.editTemplate', { key: eventName })} onClose={() => void guardedClose()}>
      <p className="mb-2 text-xs text-ink-3">
        {channelText(tpl.channel)} · {languageText(tpl.locale)} · {codeWord('tplSource', tpl.source)} · <code>{tpl.templateKey}</code>
      </p>
      <p className="mb-3 text-[13px] text-ink-2" data-testid="p9-tpl-vars">
        {t('p9.nset.variables')} {allowed.map((v) => `{{${v}}}`).join(', ') || '—'} · {t('p9.nset.termHint')}
      </p>
      <SavingFieldset busy={busy}>
        {hasSubject && (
          <Field label={t('p9.nset.subject')} htmlFor="p9-tpl-subject">
            <Input id="p9-tpl-subject" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!canEdit} maxLength={300} />
          </Field>
        )}
        <Field label={t('p9.nset.body')} htmlFor="p9-tpl-body" required>
          <Textarea
            id="p9-tpl-body"
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={!canEdit}
            maxLength={4000}
            data-testid="p9-tpl-body"
            aria-describedby={unknown.length ? 'p9-tpl-unknown' : undefined}
          />
        </Field>
      </SavingFieldset>
      {unknown.length > 0 && (
        <p id="p9-tpl-unknown" role="alert" className="mt-1 text-[13px] text-danger-700" data-testid="p9-tpl-unknown">
          {t('p9.nset.unknownVars', { list: unknown.map((v) => `{{${v}}}`).join(', ') })}
        </p>
      )}
      <Card className="mt-3" data-testid="p9-tpl-preview">
        <p className="mb-1 text-xs font-medium text-ink-3">{t('p9.nset.preview')}</p>
        {dirty && <p className="mb-1 text-xs text-ink-3">{t('p9.nset.previewDraft')}</p>}
        {preview.error ? (
          <ActionError error={preview.error} />
        ) : preview.data ? (
          <div data-testid={dirty ? 'p9-tpl-draft' : undefined} aria-live="polite">
            {hasSubject && preview.data.subject && <p className="font-semibold text-ink-1">{preview.data.subject}</p>}
            <p className="text-sm whitespace-pre-wrap text-ink-2">{preview.data.body}</p>
          </div>
        ) : (
          <LoadingState />
        )}
      </Card>
      <ActionError error={error} onAlreadySaved={() => onClose(true)} />
      {canEdit && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button loading={busy} disabled={!body.trim() || !dirty || unknown.length > 0} onClick={() => void save()} data-testid="p9-tpl-save">
            {t('p9.nset.saveTemplate')}
          </Button>
          {tpl.source === 'TENANT' && (
            <Button variant="secondary" disabled={busy} onClick={() => void reset()} data-testid="p9-tpl-reset">
              {t('p9.nset.resetTemplate')}
            </Button>
          )}
        </div>
      )}
    </DrawerLike>
  );
}

/** A side panel (keyboard: Escape closes; focus returns to the opener through the shared Drawer). */
/** §11.14: a notification in the current language — `titleLabels[lang] ?? title`, `bodyLabels[lang] ?? body`. */
export function notificationText(n: Pick<NotificationItem, 'title' | 'body' | 'titleLabels' | 'bodyLabels'>, lang: string = getLocale()): { title: string; body: string } {
  return { title: n.titleLabels?.[lang] || n.title, body: n.bodyLabels?.[lang] || n.body };
}

function DrawerLike({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Drawer open onClose={onClose} title={title} width="lg">
      {children}
    </Drawer>
  );
}

function ChannelsPanel() {
  const res = useData(() => notifyAdminApi.channels(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [testEvent, setTestEvent] = useState('');
  const events = useData(() => notifyAdminApi.events(), []);
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const set = async (channel: string, enabled: boolean) => {
    // Review UI H3: a channel is switched for the whole organization — say what happens, ask, then confirm it.
    const name = channelText(channel);
    const ok = await confirm({
      title: t(enabled ? 'p9.nset.channelOnTitle' : 'p9.nset.channelOffTitle', { channel: name }),
      message: t(enabled ? 'p9.nset.channelOnBody' : 'p9.nset.channelOffBody', { channel: name }),
      confirmLabel: t(enabled ? 'p9.nset.turnOn' : 'p9.nset.turnOff'),
      cancelLabel: t('p9.nset.keepAsIs'),
      tone: enabled ? 'primary' : 'danger',
    });
    if (!ok) return;
    setBusy(channel);
    try {
      const cur = res.data?.find((c) => c.channel === channel);
      const next = await notifyAdminApi.updateChannel(channel, { enabled, ...(cur ? { version: cur.version } : {}) });
      res.setData((res.data ?? []).map((c) => (c.channel === channel ? next : c)));
      toast.success(t(enabled ? 'p9.nset.channelOn' : 'p9.nset.channelOff', { channel: name }));
    } catch (e) {
      toast.failed(e, errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const test = async (channel: string) => {
    if (!testEvent) return;
    try {
      await notifyAdminApi.test({ eventCode: testEvent, channel });
      toast.success(t('p9.nset.testSent'));
      bumpNotificationBell();
    } catch (e) {
      toast.failed(e, errorMessage(e));
    }
  };
  return (
    <div data-testid="p9-channels">
      <div className="mb-3 max-w-sm">
        <Field label={t('p9.nset.testEvent')} hint={t('p9.nset.testHint')}>
          <Select
            value={testEvent}
            onChange={setTestEvent}
            options={(events.data ?? []).filter((e) => e.templateKeys.length).map((e) => ({ value: e.eventCode, label: labelOf(e.labels, e.eventCode) }))}
            placeholder={t('p7.choose')}
            aria-label={t('p9.nset.testEvent')}
          />
        </Field>
      </div>
      <DataTable
        rows={res.data}
        rowKey={(c) => c.channel}
        pageSize={10}
        sortMode="none"
        columns={[
          { key: 'channel', header: t('p9.nset.channel'), cell: (c) => <span className="font-medium">{channelText(c.channel)}</span> },
          { key: 'provider', header: t('p9.nset.provider'), cell: (c) => providerText(c.provider), hideBelow: 'sm' },
          { key: 'configured', header: t('p9.nset.configured'), cell: (c) => <Badge tone={c.configured ? 'green' : 'amber'}>{c.configured ? t('p9.yes') : t('p9.nset.notConfigured')}</Badge> },
          {
            key: 'enabled',
            header: t('p9.nset.enabled'),
            cell: (c) => (
              <Switch
                checked={c.enabled}
                disabled={busy === c.channel || c.channel === 'IN_APP'}
                onChange={(v) => void set(c.channel, v)}
                aria-label={t('p9.nset.enableChannel', { channel: channelText(c.channel) })}
              />
            ),
          },
          {
            key: 'test',
            header: <span className="sr-only">{t('p9.nset.test')}</span>,
            align: 'right',
            cell: (c) => (
              <Button size="xs" variant="secondary" disabled={!testEvent || !c.enabled} onClick={() => void test(c.channel)} aria-label={t('p9.nset.testOn', { channel: channelText(c.channel) })}>
                {t('p9.nset.test')}
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}

function DeliveryLog() {
  const fmt = useFieldFormat();
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const list = usePaged((pg) => notifyAdminApi.deliveries({ status: status || undefined, channel: channel || undefined, page: pg, pageSize: 25 }), [status, channel]);
  const events = useData(() => notifyAdminApi.events(), []);
  const eventName = useMemo(() => new Map((events.data ?? []).map((e) => [e.eventCode, labelOf(e.labels, e.eventCode)])), [events.data]);
  const cols: Column<Delivery>[] = useMemo(
    () => [
      { key: 'at', header: t('p9.nset.when'), cell: (d) => fmt.dateTime(d.createdAt) },
      { key: 'event', header: t('p9.pref.event'), cell: (d) => <span title={d.templateKey}>{eventName.get(d.eventCode ?? '') ?? d.templateKey}</span> },
      { key: 'channel', header: t('p9.nset.channel'), cell: (d) => channelText(d.channel) },
      {
        key: 'to',
        header: t('p9.nset.recipient'),
        cell: (d) => (
          <span className="flex flex-col">
            <span>{d.userName ?? '—'}</span>
            {d.recipientMasked && d.recipientMasked !== d.userName && <span className="text-xs text-ink-3">{d.recipientMasked}</span>}
          </span>
        ),
        hideBelow: 'md',
      },
      {
        key: 'status',
        header: t('p9.nset.status'),
        cell: (d) => (
          <span className="flex flex-wrap gap-1">
            <Badge tone={d.status === 'DELIVERED' || d.status === 'SENT' ? 'green' : d.status === 'FAILED' || d.status === 'DEAD' ? 'red' : d.status === 'SUPPRESSED' ? 'neutral' : 'amber'}>
              {codeWord('delivery', d.status)}
            </Badge>
            {d.suppressedReason && <span className="text-xs text-ink-3">{codeWord('suppressed', d.suppressedReason)}</span>}
          </span>
        ),
      },
      { key: 'attempts', header: t('p9.nset.attempts'), cell: (d) => String(d.attempts), hideBelow: 'lg' },
      { key: 'error', header: t('p9.nset.error'), cell: (d) => d.lastError ?? '—', hideBelow: 'xl' },
    ],
    [fmt, eventName],
  );
  return (
    <div data-testid="p9-deliveries">
      <FilterBar>
        <Select
          value={status}
          onChange={setStatus}
          options={[{ value: '', label: t('p9.allStatuses') }, ...DELIVERY_STATUSES.map((s) => ({ value: s, label: codeWord('delivery', s) }))]}
          aria-label={t('p9.nset.status')}
        />
        <Select
          value={channel}
          onChange={setChannel}
          options={[{ value: '', label: t('p9.nset.allChannels') }, ...CHANNELS.map((c) => ({ value: c, label: channelText(c) }))]}
          aria-label={t('p9.nset.channel')}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(d) => d.id} pageSize={100} sortMode="none" emptyTitle={t('p9.nset.noDeliveries')} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
    </div>
  );
}
