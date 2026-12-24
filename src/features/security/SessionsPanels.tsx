/** "My sessions" (tenant profile) and platform sessions (SA security) with revoke. */
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { LogOut, MonitorSmartphone, RefreshCw } from 'lucide-react';
import { Badge, Button, Callout, DataTable, EmptyState, Panel, Spinner, type Column } from '@/components/ui';
import { confirm, toast } from '@/store/toast';
import { formatOrgDateTime } from '@/lib/orgFormat';
import { t } from '@/i18n';
import { platformAuth, tenantAuth, type SessionInfo } from '@/auth';
import { useAsync } from '@/auth/hooks';
import { channelLabel, describeAgent, errorText, securityApi } from './api';

/** Loading / error wrapper shared by the security screens. */
export function LoadState({ loading, error, onRetry, errorTitle, children }: { loading: boolean; error: unknown; onRetry: () => void; errorTitle: string; children: ReactNode }) {
  if (error)
    return (
      <div className="p-4">
        <Callout
          tone="danger"
          title={errorTitle}
          action={
            <Button size="xs" icon={RefreshCw} onClick={onRetry}>
              {t('common.retry')}
            </Button>
          }
        >
          {errorText(error)}
        </Callout>
      </div>
    );
  if (loading)
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-ink-3" role="status">
        <Spinner /> {t('common.loading')}
      </div>
    );
  return <>{children}</>;
}

/**
 * `userHeader` lets a tenant page show its own term for the person (e.g. the employee term). Without `onRevoke`
 * (no permission) the action column is not rendered at all. At tablet width the least important columns hide so
 * the action stays visible.
 */
function SessionsTable({ rows, onRevoke, busyId, showUser, userHeader }: { rows: SessionInfo[]; onRevoke?: (s: SessionInfo) => void; busyId: string | null; showUser?: boolean; userHeader?: string }) {
  const columns: Column<SessionInfo>[] = [
    ...(showUser ? [{ key: 'user', header: userHeader ?? t('sessions.col.user'), cell: (s: SessionInfo) => <span className="font-medium">{s.user?.name ?? '—'}</span>, sortValue: (s: SessionInfo) => s.user?.name ?? '' }] : []),
    {
      key: 'agent',
      header: t('sessions.col.device'),
      cell: (s) => (
        <span className="flex items-center gap-2">
          <MonitorSmartphone size={15} className="shrink-0 text-ink-4" aria-hidden />
          <span className="truncate">{describeAgent(s.userAgent)}</span>
          {s.current && <Badge tone="green">{t('sessions.current')}</Badge>}
        </span>
      ),
      sortValue: (s) => describeAgent(s.userAgent),
    },
    { key: 'channel', header: t('sessions.col.channel'), cell: (s) => channelLabel(s.channel), hideBelow: 'md' },
    { key: 'ip', header: t('sessions.col.ip'), cell: (s) => <span className="tabular">{s.ip ?? '—'}</span>, hideBelow: 'lg' },
    { key: 'createdAt', header: t('sessions.col.started'), cell: (s) => formatOrgDateTime(s.createdAt), sortValue: (s) => s.createdAt, hideBelow: 'lg' },
    { key: 'lastUsedAt', header: t('sessions.col.lastUsed'), cell: (s) => formatOrgDateTime(s.lastUsedAt), sortValue: (s) => s.lastUsedAt ?? '' },
    ...(onRevoke
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('sessions.col.actions')}</span>,
            sortable: false,
            cell: (s: SessionInfo) =>
              s.current ? null : (
                <Button size="xs" variant="ghost" icon={LogOut} loading={busyId === s.id} onClick={() => onRevoke(s)} aria-label={`${t('sessions.revoke')} ${s.user?.name ? `${s.user.name} · ` : ''}${describeAgent(s.userAgent)}`}>
                  {t('sessions.revoke')}
                </Button>
              ),
          } satisfies Column<SessionInfo>,
        ]
      : []),
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(s) => s.id} dense initialSort={{ key: 'lastUsedAt', dir: 'desc' }} emptyTitle={t('sessions.empty')} />;
}

function OwnSessions({ realm, title, description, needText }: { realm: 'tenant' | 'platform'; title: string; description: string; needText: string }) {
  const auth = realm === 'tenant' ? tenantAuth : platformAuth;
  const status = auth.use((s) => s.status);
  const location = useLocation();
  const signedIn = status === 'authenticated';
  const list = useAsync(signedIn ? (realm === 'tenant' ? securityApi.mySessions : securityApi.platformSessions) : null, [realm, signedIn]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const revokeFn = realm === 'tenant' ? securityApi.revokeMySession : securityApi.revokePlatformSession;

  const revoke = async (s: SessionInfo) => {
    if (!(await confirm({ title: t('sessions.confirmTitle'), message: t('sessions.confirmBody'), confirmLabel: t('sessions.revoke'), tone: 'danger' }))) return;
    setBusyId(s.id);
    try {
      await revokeFn(s.id);
      toast.success(t('sessions.revoked'));
      list.reload();
    } catch (e) {
      toast.failed(e, t('sessions.revokeFailed'), errorText(e));
    }
    setBusyId(null);
  };

  const others = (list.data ?? []).filter((s) => !s.current);
  const revokeOthers = async () => {
    if (!(await confirm({ title: t('sessions.confirmAllTitle'), message: t('sessions.confirmAllBody', { n: others.length }), confirmLabel: t('sessions.revokeAllOthers'), tone: 'danger' }))) return;
    setBusyId('*');
    // Every session is tried even when one fails; the result says how many were signed out.
    const results = await Promise.allSettled(others.map((s) => revokeFn(s.id)));
    const done = results.filter((r) => r.status === 'fulfilled').length;
    const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (!firstError) toast.success(t('sessions.revokedAll', { n: done, m: others.length }));
    else toast.failed(firstError.reason, t('sessions.revokedSome', { n: done, m: others.length }), errorText(firstError.reason));
    setBusyId(null);
    list.reload();
  };

  const loginPath = realm === 'tenant' ? '/login' : '/sa/login';
  return (
    <Panel
      title={title}
      description={description}
      bodyClassName="p-0"
      actions={
        signedIn && others.length > 0 ? (
          <Button size="sm" variant="ghost" icon={LogOut} loading={busyId === '*'} onClick={revokeOthers}>
            {t('sessions.revokeAllOthers')}
          </Button>
        ) : undefined
      }
    >
      {!signedIn ? (
        <EmptyState
          compact
          icon={MonitorSmartphone}
          title={t('sessions.empty')}
          description={needText}
          action={
            <Link to={`${loginPath}?next=${encodeURIComponent(location.pathname)}`} className="text-[13px] font-medium text-brand-700 hover:underline">
              {t('sessions.signIn')}
            </Link>
          }
        />
      ) : (
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} errorTitle={t('sessions.loadError')}>
          <SessionsTable rows={list.data ?? []} onRevoke={revoke} busyId={busyId} />
        </LoadState>
      )}
    </Panel>
  );
}

export function MySessionsPanel() {
  return <OwnSessions realm="tenant" title={t('sessions.title')} description={t('sessions.description')} needText={t('sessions.needTenant')} />;
}

export function PlatformSessionsPanel() {
  return <OwnSessions realm="platform" title={t('sessions.platformTitle')} description={t('sessions.platformDescription')} needText={t('sessions.needPlatform')} />;
}

export { SessionsTable };
