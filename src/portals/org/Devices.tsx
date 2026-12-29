/**
 * Org → Devices (OA-28, PHASE2_CONTRACT §4): device list with filters, revoke (reason + optional
 * wipe) with confirmation, login-history drawer, and active sessions with revoke. Data comes from
 * `/admin/*` (live backend, or the in-browser mock backed by the sample workspace).
 */
import { DeviceLimitCell } from '@/features/security/DeviceLimit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Ban, Cpu, History, LogOut, MapPinOff, RefreshCw, RotateCcw, ShieldAlert, Smartphone } from 'lucide-react';
import { ApiError } from '@/api';
import { DEVICE_STATUSES, revokeDeviceForm, fieldErrors, type DeviceInfo, type LoginHistoryEntry, type SessionInfo } from '@/auth';
import { useAsync } from '@/auth/hooks';
import { usePerms, useTerm } from '@/hooks';
import { fmtDateTime } from '@/lib/time';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { confirmWithReason, toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, FilterBar, KeyValue, PageHeader, Panel, SearchInput, Select, StatCard, StatusBadge, Tabs, Textarea, type Column } from '@/components/ui';
import { PersonCell } from '@/components/domain/Common';
import { channelLabel, describeAgent, errorText, failureReasonLabel, methodLabel, securityApi } from '@/features/security/api';
import { LoadState, SessionsTable } from '@/features/security/SessionsPanels';
import { rbacApi } from '@/features/rbac/api';
import { orgAdminApi } from '@/features/platform/api';

type Tab = 'devices' | 'sessions';

const isForbidden = (e: unknown) => e instanceof ApiError && (e.code === 'FORBIDDEN' || e.status === 403);
const platformLabel = (p: string) => (p.toLowerCase() === 'ios' ? 'iOS' : p.toLowerCase() === 'android' ? 'Android' : p);
const statusLabel = (s: string) => {
  const key = `devices.status.${s}`;
  return hasMessage(key) ? t(key) : s;
};

export default function DevicesPage() {
  const term = useTerm();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') === 'sessions' ? 'sessions' : 'devices') as Tab;
  const setTab = (k: Tab) => {
    if (k === 'devices') params.delete('tab');
    else params.set('tab', k);
    setParams(params, { replace: true });
  };
  const canRevoke = perms.has('device.record.revoke');

  return (
    <>
      <PageHeader title={t('devices.title')} icon={Cpu} description={t('devices.description')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'devices', label: t('devices.tab.devices'), icon: Smartphone },
          { key: 'sessions', label: t('devices.tab.sessions'), icon: LogOut },
        ]}
      />
      {tab === 'devices' ? <DevicesTab canRevoke={canRevoke} employeeTerm={term.employee} /> : <SessionsTab canRevoke={canRevoke} employeeTerm={term.employee} />}
    </>
  );
}

/* ---------------- devices ---------------- */
/** Local view filters on the loaded rows (the server has no filter for these flags). */
type Flag = '' | 'wipe' | 'integrity';

interface DeviceListState {
  rows: DeviceInfo[];
  page: number;
  hasMore: boolean;
  total?: number;
}

/** Page-numbered device list: filter changes load page 1; "Load more" appends only the next page. */
function useDevicePages(status: string, userId: string) {
  const [data, setData] = useState<DeviceListState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    securityApi.devices({ status: status || undefined, userId: userId || undefined, page: 1 }).then(
      (p) => {
        if (id !== seq.current) return;
        setData({ rows: p.rows, page: p.page, hasMore: p.hasMore, total: p.total });
        setLoading(false);
      },
      (e) => {
        if (id !== seq.current) return;
        setError(e);
        setLoading(false);
      },
    );
  }, [status, userId, nonce]);

  const loadMore = async () => {
    if (!data?.hasMore || loadingMore) return;
    const id = seq.current;
    setLoadingMore(true);
    try {
      const p = await securityApi.devices({ status: status || undefined, userId: userId || undefined, page: data.page + 1 });
      if (id !== seq.current) return;
      const seen = new Set(data.rows.map((d) => d.id));
      setData({ rows: [...data.rows, ...p.rows.filter((d) => !seen.has(d.id))], page: p.page, hasMore: p.hasMore, total: p.total ?? data.total });
    } catch (e) {
      if (id === seq.current) toast.failed(e, t('devices.loadError'), errorText(e));
    } finally {
      setLoadingMore(false);
    }
  };

  return { data, error, loading, loadingMore, loadMore, reload: () => setNonce((n) => n + 1) };
}

function DevicesTab({ canRevoke, employeeTerm }: { canRevoke: boolean; employeeTerm: string }) {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState<Flag>('');
  const [userId, setUserId] = useState('');
  const [q, setQ] = useState('');
  const [revoking, setRevoking] = useState<DeviceInfo | null>(null);
  const [historyFor, setHistoryFor] = useState<{ id: string; name: string } | null>(null);

  const list = useDevicePages(status, userId);

  const all = useMemo(() => list.data?.rows ?? [], [list.data]);
  const users = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of all) m.set(d.user.id, d.user.name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  }, [all]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((d) => {
      if (flag === 'wipe' && !d.wipeRequested) return false;
      if (flag === 'integrity' && !(d.rooted || d.mockLocationDetected)) return false;
      return !needle || [d.user.name, d.user.employeeCode ?? '', d.model ?? '', d.appVersion ?? '', d.osVersion ?? ''].some((s) => s.toLowerCase().includes(needle));
    });
  }, [all, q, flag]);

  const openId = params.get('id');
  const current = openId ? all.find((d) => d.id === openId) : undefined;
  const open = (id: string | null) => {
    if (id) params.set('id', id);
    else params.delete('id');
    setParams(params, { replace: true });
  };

  const columns: Column<DeviceInfo>[] = [
    { key: 'employee', header: employeeTerm, cell: (d) => <PersonCell name={d.user.name} sub={d.user.employeeCode ?? undefined} />, sortValue: (d) => d.user.name },
    {
      key: 'model',
      header: t('devices.col.device'),
      cell: (d) => (
        <span className="flex items-center gap-2">
          <Smartphone size={15} className="shrink-0 text-ink-4" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium">{d.model ?? '—'}</span>
            <span className="block truncate text-xs text-ink-3">
              {platformLabel(d.platform)} · {d.osVersion ?? '—'}
            </span>
          </span>
          {d.rooted && <Badge tone="red" icon={<ShieldAlert size={11} />}>{t('devices.flag.rooted')}</Badge>}
          {d.mockLocationDetected && <Badge tone="amber" icon={<MapPinOff size={11} />}>{t('devices.flag.mockGps')}</Badge>}
        </span>
      ),
      sortValue: (d) => d.model ?? '',
    },
    { key: 'app', header: t('devices.col.app'), cell: (d) => <span className="tabular">{d.appVersion ?? '—'}</span>, sortValue: (d) => d.appBuild ?? 0, hideBelow: 'md' },
    { key: 'createdAt', header: t('devices.col.registered'), cell: (d) => fmtDateTime(d.createdAt), sortValue: (d) => d.createdAt, hideBelow: 'xl' },
    { key: 'lastSeenAt', header: t('devices.col.lastSeen'), cell: (d) => fmtDateTime(d.lastSeenAt), sortValue: (d) => d.lastSeenAt ?? '', hideBelow: 'lg' },
    { key: 'status', header: t('devices.col.status'), cell: (d) => <DeviceStatus device={d} /> },
    { key: 'limit', header: t('p11.device.col'), cell: (d) => <DeviceLimitCell limit={d.deviceLimit} />, sortValue: (d) => d.deviceLimit?.maxDevices ?? 0, hideBelow: 'lg' },
  ];

  const reactivate = async (d: DeviceInfo) => {
    const reason = await confirmWithReason({
      title: t('devices.reactivateTitle', { device: d.model ?? d.id }),
      message: t('devices.reactivateBody', { name: d.user.name }),
      confirmLabel: t('devices.reactivate'),
      requireReason: t('devices.reason'),
      reasonHint: t('devices.reasonHint'),
    });
    if (!reason) return;
    try {
      await securityApi.reactivateDevice(d.id, reason);
      toast.success(t('devices.reactivated'), `${d.user.name} · ${d.model ?? ''}`);
      list.reload();
    } catch (e) {
      toast.failed(e, t('devices.reactivateFailed'), errorText(e));
    }
  };

  const busy = list.loading && !list.data;
  const count = (pred: (d: DeviceInfo) => boolean) => (busy ? '…' : all.filter(pred).length);
  /** Every card applies its filter the same way: status (server) + flag (local), back to page 1. */
  const applyCard = (nextStatus: string, nextFlag: Flag) => {
    setStatus(nextStatus);
    setFlag(nextFlag);
    list.reload();
  };

  if (isForbidden(list.error)) return <EmptyState icon={Ban} title={t('devices.forbidden')} />;

  const shown = rows.length;
  const total = list.data?.total;

  return (
    <>
      <section aria-labelledby="device-summary" className="mb-4">
        <h2 id="device-summary" className="mb-2 text-xs font-medium text-ink-3">
          {t('devices.stat.inList')}
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={t('devices.stat.active')} value={count((d) => d.status === 'ACTIVE')} onClick={() => applyCard('ACTIVE', '')} />
          <StatCard label={t('devices.stat.revoked')} value={count((d) => d.status === 'REVOKED')} onClick={() => applyCard('REVOKED', '')} />
          <StatCard label={t('devices.stat.wipe')} value={count((d) => d.wipeRequested)} onClick={() => applyCard('', 'wipe')} />
          <StatCard label={t('devices.stat.flagged')} value={count((d) => Boolean(d.rooted || d.mockLocationDetected))} onClick={() => applyCard('', 'integrity')} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
        <Panel
          className="xl:col-span-3"
          title={total !== undefined && !q && !flag ? t('devices.countOf', { n: shown, total }) : t('devices.count', { n: shown })}
          bodyClassName="p-0"
          actions={
            <FilterBar>
              <SearchInput value={q} onChange={setQ} placeholder={t('devices.filter.search')} className="w-full sm:w-48" />
              <Select selectSize="sm" aria-label={t('devices.col.status')} value={status} onChange={setStatus} placeholder={t('devices.filter.status')} options={DEVICE_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} className="w-36" />
              <Select
                selectSize="sm"
                aria-label={t('devices.filter.flag')}
                value={flag}
                onChange={(v) => setFlag(v as Flag)}
                placeholder={t('devices.filter.anyFlag')}
                options={[
                  { value: 'wipe', label: t('devices.badge.wipe') },
                  { value: 'integrity', label: t('devices.stat.flagged') },
                ]}
                className="w-40"
              />
              <Select selectSize="sm" aria-label={employeeTerm} value={userId} onChange={setUserId} placeholder={t('devices.filter.user', { employee: employeeTerm })} options={users} className="w-44" />
            </FilterBar>
          }
          footer={
            list.data?.hasMore ? (
              <Button size="sm" variant="ghost" loading={list.loadingMore} onClick={() => void list.loadMore()}>
                {t('common.loadMore')}
              </Button>
            ) : undefined
          }
        >
          <LoadState loading={busy} error={list.data ? null : list.error} onRetry={list.reload} errorTitle={t('devices.loadError')}>
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(d) => d.id}
              onRowClick={(d) => open(d.id)}
              rowLabel={(d) => t('devices.openRow', { device: d.model ?? d.id, name: d.user.name })}
              initialSort={{ key: 'lastSeenAt', dir: 'desc' }}
              emptyTitle={t('devices.empty')}
              emptyDescription={t('devices.emptyHint', { employee: employeeTerm })}
              rowClassName={(d) => (d.status !== 'ACTIVE' ? 'bg-canvas' : undefined)}
            />
          </LoadState>
        </Panel>
        <DevicePolicyCard employeeTerm={employeeTerm} />
      </div>

      <Drawer
        open={Boolean(current)}
        onClose={() => open(null)}
        title={current ? (current.model ?? current.id) : ''}
        description={current ? `${current.user.name} · ${platformLabel(current.platform)} ${current.osVersion ?? ''}` : undefined}
        footer={
          current ? (
            <>
              <Button icon={History} onClick={() => setHistoryFor({ id: current.user.id, name: current.user.name })}>
                {t('devices.history')}
              </Button>
              {/* The server reactivates only REVOKED devices (BLOCKED is not reversible here). */}
              {current.status === 'REVOKED' && canRevoke && (
                <Button icon={RotateCcw} onClick={() => void reactivate(current)}>
                  {t('devices.reactivate')}
                </Button>
              )}
              {current.status === 'ACTIVE' && canRevoke && (
                <Button variant="danger" icon={Ban} onClick={() => setRevoking(current)}>
                  {t('devices.revoke')}
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {current && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <PersonCell name={current.user.name} sub={current.user.employeeCode ?? undefined} />
              <DeviceStatus device={current} />
            </div>
            {!canRevoke && current.status !== 'BLOCKED' && <p className="text-xs text-ink-3">{t('devices.noPermission')}</p>}
            {current.revokedAt && (
              <Callout tone="neutral" title={t('devices.revokedAt', { when: fmtDateTime(current.revokedAt) })}>
                {current.revokeReason ? t('devices.revokeReason', { reason: current.revokeReason }) : null}
              </Callout>
            )}
            {current.wipeRequested && <Callout tone="warning">{t('devices.wipePendingNote')}</Callout>}
            <KeyValue
              cols={2}
              items={[
                { label: t('devices.detail.platform'), value: platformLabel(current.platform) },
                { label: t('devices.detail.os'), value: current.osVersion ?? '—' },
                { label: t('devices.detail.app'), value: `${current.appVersion ?? '—'}${current.appBuild ? ` (${current.appBuild})` : ''}` },
                { label: t('devices.detail.lastSeen'), value: fmtDateTime(current.lastSeenAt) },
                { label: t('devices.detail.registered'), value: fmtDateTime(current.createdAt) },
                { label: t('devices.detail.id'), value: <span className="font-mono text-xs break-all">{current.id}</span> },
              ]}
            />
          </div>
        )}
      </Drawer>

      <RevokeDeviceDialog
        device={revoking}
        employeeTerm={employeeTerm}
        onClose={() => setRevoking(null)}
        onDone={() => {
          setRevoking(null);
          list.reload();
        }}
      />
      <LoginHistoryDrawer key={historyFor?.id ?? 'none'} user={historyFor} onClose={() => setHistoryFor(null)} />
    </>
  );
}

/** Status badge plus the wipe flag (C1: a wipe is a flag on a revoked device, never a status). */
/**
 * The organization's device limit from the server (review of eeab479: the card showed the sample workspace's default):
 * the organization setting (GET /admin/policies, effective `device.maxDevicesPerUser`) and the plan's limit (GET
 * /admin/entitlements, `max_devices_per_user`; the server allows the smaller of the two). Roles and people can have
 * their own setting. Without the right to read the policy (org.profile.view) the card is not shown.
 */
function DevicePolicyCard({ employeeTerm }: { employeeTerm: string }) {
  const perms = usePerms();
  const allowed = perms.has('org.profile.view');
  const pol = useAsync(allowed ? () => rbacApi.orgPolicy() : null, [allowed]);
  const ent = useAsync(allowed ? () => orgAdminApi.entitlements() : null, [allowed]);
  if (!allowed || isForbidden(pol.error)) return null;
  const raw = pol.data?.effective.device?.maxDevicesPerUser;
  const orgValue = typeof raw === 'number' ? raw : null;
  const plan = ent.data?.items.find((i) => i.key === 'max_devices_per_user');
  const planFailed = !ent.data && Boolean(ent.error);
  return (
    <Card data-testid="devices-policy">
      <CardHeader title={t('devices.policy')} />
      <LoadState loading={pol.loading && !pol.data} error={pol.data ? null : pol.error} onRetry={pol.reload} errorTitle={t('devices.policyLoadError')}>
        {orgValue !== null && (
          <KeyValue
            cols={1}
            items={[
              { label: t('devices.policyMax', { employee: employeeTerm }), value: <span data-testid="devices-policy-org">{orgValue}</span> },
              ...(plan
                ? [{ label: t('devices.policyPlan'), value: <span data-testid="devices-policy-plan">{plan.limit === null ? t('devices.policyUnlimited') : plan.limit}</span> }]
                : planFailed
                  ? [
                      {
                        label: t('devices.policyPlan'),
                        value: (
                          <span className="inline-flex flex-wrap items-center gap-2" data-testid="devices-policy-plan-error">
                            <span className="text-danger-700">{t('devices.policyPlanError')}</span>
                            <Button size="xs" variant="ghost" icon={RefreshCw} onClick={ent.reload}>
                              {t('common.retry')}
                            </Button>
                          </span>
                        ),
                      },
                    ]
                  : []),
            ]}
          />
        )}
        {/* "The smaller of the two" only when both are known (review of 9e7203e). */}
        <p className="mt-2 text-xs text-ink-3">{plan ? t('devices.policyHint') : planFailed ? t('devices.policyHintPlanError') : ent.data ? t('devices.policyHintOrgOnly') : null}</p>
      </LoadState>
      <Link to="/org/settings?tab=policies" className="mt-3 inline-block text-xs font-medium text-brand-700 hover:underline">
        {t('devices.policyChange')}
      </Link>
    </Card>
  );
}

function DeviceStatus({ device }: { device: DeviceInfo }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge status={device.status} label={statusLabel(device.status)} />
      {device.wipeRequested && <Badge tone="amber">{t('devices.badge.wipe')}</Badge>}
    </span>
  );
}

function RevokeDeviceDialog({ device, employeeTerm, onClose, onDone }: { device: DeviceInfo | null; employeeTerm: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [wipe, setWipe] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReason('');
    setWipe(false);
    setError(null);
    setApiError(null);
    onClose();
  };
  const submit = async () => {
    if (!device) return;
    setError(null);
    setApiError(null);
    const parsed = revokeDeviceForm.safeParse({ reason, wipe });
    if (!parsed.success) return setError(fieldErrors(parsed.error).reason ?? null);
    setBusy(true);
    try {
      await securityApi.revokeDevice(device.id, parsed.data);
      toast.success(parsed.data.wipe ? t('devices.revokedWipe') : t('devices.revoked'), `${device.user.name} · ${device.model ?? ''}`);
      setReason('');
      setWipe(false);
      onDone();
    } catch (e) {
      setApiError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <Dialog
      open={Boolean(device)}
      onClose={close}
      title={device ? t('devices.revokeTitle', { device: device.model ?? device.id }) : ''}
      tone="danger"
      icon={Ban}
      size="sm"
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={submit}>
            {wipe ? t('devices.confirmRevokeWipe') : t('devices.confirmRevoke')}
          </Button>
        </>
      }
    >
      {device && (
        <div className="space-y-3">
          <p className="text-[13px] text-ink-2">{t('devices.revokeBody', { name: device.user.name })}</p>
          <Field label={t('devices.reason')} required htmlFor="revoke-reason" error={error ? t(error) : null}>
            <Textarea id="revoke-reason" value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} placeholder={t('devices.reasonPlaceholder', { employee: employeeTerm })} invalid={Boolean(error)} rows={2} />
          </Field>
          <Checkbox checked={wipe} onChange={setWipe} label={t('devices.wipe')} description={t('devices.wipeHint')} />
          {apiError && <Callout tone="danger">{apiError}</Callout>}
        </div>
      )}
    </Dialog>
  );
}

function LoginHistoryDrawer({ user, onClose }: { user: { id: string; name: string } | null; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LoginHistoryEntry[]>([]);
  // Rendered with key={user id}: a different user starts again at page 1 with no rows.
  const userId = user?.id;
  const history = useAsync(userId ? () => securityApi.loginHistory(userId, page) : null, [userId, page]);
  // Page 1 replaces, later pages append only the next page's rows.
  useEffect(() => {
    const data = history.data;
    if (!data) return;
    setRows((prev) => (data.page === 1 ? data.rows : [...prev, ...data.rows.filter((r) => !prev.some((p) => p.id === r.id))]));
  }, [history.data]);

  const columns: Column<LoginHistoryEntry>[] = [
    { key: 'createdAt', header: t('devices.history.col.time'), cell: (h) => fmtDateTime(h.createdAt), sortValue: (h) => h.createdAt },
    {
      key: 'result',
      header: t('devices.history.col.result'),
      cell: (h) =>
        h.success ? (
          <Badge tone="green">{t('devices.history.success')}</Badge>
        ) : (
          <Badge tone="red">{h.failureReason ? t('devices.history.failedWith', { reason: failureReasonLabel(h.failureReason) }) : t('devices.history.failure')}</Badge>
        ),
    },
    { key: 'method', header: t('devices.history.col.how'), cell: (h) => [h.channel ? channelLabel(h.channel) : '', methodLabel(h.method)].filter(Boolean).join(' · ') || '—' },
    { key: 'identifier', header: t('devices.history.col.identifier'), cell: (h) => <span className="font-mono text-xs">{h.identifier ?? '—'}</span>, hideBelow: 'lg' },
    { key: 'agent', header: t('sessions.col.device'), cell: (h) => <span className="text-xs">{describeAgent(h.userAgent)}</span>, hideBelow: 'md' },
  ];
  const first = history.loading && rows.length === 0;
  return (
    <Drawer
      open={Boolean(user)}
      onClose={onClose}
      width="lg"
      title={user ? t('devices.history.title', { name: user.name }) : ''}
      footer={
        history.data?.hasMore ? (
          <Button size="sm" variant="ghost" loading={history.loading} onClick={() => setPage((p) => p + 1)}>
            {t('common.loadMore')}
          </Button>
        ) : undefined
      }
    >
      <LoadState loading={first} error={rows.length ? null : history.error} onRetry={history.reload} errorTitle={t('devices.history.loadError')}>
        <DataTable rows={rows} columns={columns} rowKey={(h) => h.id} dense initialSort={{ key: 'createdAt', dir: 'desc' }} emptyTitle={t('devices.history.empty')} />
      </LoadState>
    </Drawer>
  );
}

/* ---------------- active sessions ---------------- */
function SessionsTab({ canRevoke, employeeTerm }: { canRevoke: boolean; employeeTerm: string }) {
  const [userId, setUserId] = useState('');
  const list = useAsync(() => securityApi.adminSessions(), []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const users = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of list.data ?? []) if (s.user) m.set(s.user.id, s.user.name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  }, [list.data]);
  const rows = (list.data ?? []).filter((s) => !userId || (s.user?.id ?? s.userId) === userId);

  const revoke = async (s: SessionInfo) => {
    if (!canRevoke) return;
    const reason = await confirmWithReason({
      title: t('devices.sessions.revokeTitle', { name: s.user?.name ?? '' }),
      message: t('devices.sessions.revokeBody'),
      confirmLabel: t('sessions.revoke'),
      tone: 'danger',
      requireReason: t('devices.reason'),
      reasonHint: t('devices.reasonHint'),
    });
    if (!reason) return;
    setBusyId(s.id);
    try {
      await securityApi.revokeAdminSession(s.id, reason);
      toast.success(t('sessions.revoked'));
      list.reload();
    } catch (e) {
      toast.failed(e, t('sessions.revokeFailed'), errorText(e));
    }
    setBusyId(null);
  };

  if (isForbidden(list.error)) return <EmptyState icon={Ban} title={t('devices.forbidden')} />;
  return (
    <Panel
      title={t('devices.tab.sessions')}
      bodyClassName="p-0"
      actions={
        <FilterBar>
          <Select selectSize="sm" aria-label={employeeTerm} value={userId} onChange={setUserId} placeholder={t('devices.filter.user', { employee: employeeTerm })} options={users} className="w-48" />
        </FilterBar>
      }
    >
      {!canRevoke && <p className="border-b border-line px-4 py-2 text-xs text-ink-3">{t('devices.sessions.noPermission')}</p>}
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} errorTitle={t('sessions.loadError')}>
        <SessionsTable rows={rows} onRevoke={canRevoke ? revoke : undefined} busyId={busyId} showUser userHeader={employeeTerm} />
      </LoadState>
    </Panel>
  );
}

/* ---------------- one employee (P7-S3) ---------------- */
/**
 * The Devices tab of an employee (OA-04 / P7-S3): that person's devices (`GET /admin/devices?userId=`) with revoke /
 * reactivate, and their sign-in history (`GET /admin/users/:id/login-history`). Same dialogs as the device register.
 */
export function EmployeeDevicesPanel({ userId, name }: { userId: string; name: string }) {
  const term = useTerm();
  const perms = usePerms();
  const canRevoke = perms.has('device.record.revoke');
  const list = useDevicePages('', userId);
  const [revoking, setRevoking] = useState<DeviceInfo | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [history, setHistory] = useState<LoginHistoryEntry[]>([]);
  const hist = useAsync(() => securityApi.loginHistory(userId, historyPage), [userId, historyPage]);
  useEffect(() => {
    const data = hist.data;
    if (!data) return;
    setHistory((prev) => (data.page === 1 ? data.rows : [...prev, ...data.rows.filter((r) => !prev.some((p) => p.id === r.id))]));
  }, [hist.data]);

  const reactivate = async (d: DeviceInfo) => {
    const reason = await confirmWithReason({
      title: t('devices.reactivateTitle', { device: d.model ?? d.id }),
      message: t('devices.reactivateBody', { name }),
      confirmLabel: t('devices.reactivate'),
      requireReason: t('devices.reason'),
      reasonHint: t('devices.reasonHint'),
    });
    if (!reason) return;
    try {
      await securityApi.reactivateDevice(d.id, reason);
      toast.success(t('devices.reactivated'), `${name} · ${d.model ?? ''}`);
      list.reload();
    } catch (e) {
      toast.failed(e, t('devices.reactivateFailed'), errorText(e));
    }
  };

  const devCols: Column<DeviceInfo>[] = [
    {
      key: 'model',
      header: t('devices.col.device'),
      cell: (d) => (
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium">{d.model ?? '—'}</span>
          <span className="block truncate text-xs text-ink-3">
            {platformLabel(d.platform)} · {d.osVersion ?? '—'}
          </span>
        </span>
      ),
    },
    { key: 'app', header: t('devices.col.app'), cell: (d) => <span className="tabular">{d.appVersion ?? '—'}</span>, hideBelow: 'md' },
    { key: 'lastSeenAt', header: t('devices.col.lastSeen'), cell: (d) => fmtDateTime(d.lastSeenAt), hideBelow: 'md' },
    { key: 'status', header: t('devices.col.status'), cell: (d) => <DeviceStatus device={d} /> },
    {
      key: 'act',
      header: '',
      sortable: false,
      cell: (d) =>
        canRevoke && d.status === 'ACTIVE' ? (
          <Button size="xs" variant="danger" icon={Ban} onClick={() => setRevoking(d)} data-testid="p7-emp-device-revoke">
            {t('devices.revoke')}
          </Button>
        ) : canRevoke && d.status === 'REVOKED' ? (
          <Button size="xs" icon={RotateCcw} onClick={() => void reactivate(d)}>
            {t('devices.reactivate')}
          </Button>
        ) : null,
    },
  ];
  const histCols: Column<LoginHistoryEntry>[] = [
    { key: 'createdAt', header: t('devices.history.col.time'), cell: (h) => fmtDateTime(h.createdAt) },
    {
      key: 'result',
      header: t('devices.history.col.result'),
      cell: (h) => (h.success ? <Badge tone="green">{t('devices.history.success')}</Badge> : <Badge tone="red">{h.failureReason ? t('devices.history.failedWith', { reason: failureReasonLabel(h.failureReason) }) : t('devices.history.failure')}</Badge>),
    },
    { key: 'method', header: t('devices.history.col.how'), cell: (h) => [h.channel ? channelLabel(h.channel) : '', methodLabel(h.method)].filter(Boolean).join(' · ') || '—' },
    { key: 'agent', header: t('sessions.col.device'), cell: (h) => <span className="text-xs">{describeAgent(h.userAgent)}</span>, hideBelow: 'md' },
  ];

  return (
    <div className="space-y-4" data-testid="p7-emp-devices">
      <Panel title={t('devices.tab.devices')} bodyClassName="p-0" footer={list.data?.hasMore ? <Button size="sm" variant="ghost" loading={list.loadingMore} onClick={() => void list.loadMore()}>{t('common.loadMore')}</Button> : undefined}>
        {isForbidden(list.error) ? (
          <EmptyState compact icon={Ban} title={t('devices.forbidden')} />
        ) : (
          <LoadState loading={list.loading && !list.data} error={list.data ? null : list.error} onRetry={list.reload} errorTitle={t('devices.loadError')}>
            <DataTable rows={list.data?.rows ?? []} columns={devCols} rowKey={(d) => d.id} sortMode="none" emptyTitle={t('devices.empty')} emptyDescription={t('devices.emptyHint', { employee: term.employee })} />
          </LoadState>
        )}
      </Panel>
      <Panel title={t('devices.history.title', { name })} bodyClassName="p-0" footer={hist.data?.hasMore ? <Button size="sm" variant="ghost" loading={hist.loading} onClick={() => setHistoryPage((p) => p + 1)}>{t('common.loadMore')}</Button> : undefined}>
        {isForbidden(hist.error) ? (
          <EmptyState compact icon={History} title={t('devices.forbidden')} />
        ) : (
          <LoadState loading={hist.loading && history.length === 0} error={history.length ? null : hist.error} onRetry={hist.reload} errorTitle={t('devices.history.loadError')}>
            <DataTable rows={history} columns={histCols} rowKey={(h) => h.id} dense sortMode="none" emptyTitle={t('devices.history.empty')} />
          </LoadState>
        )}
      </Panel>
      <RevokeDeviceDialog
        device={revoking}
        employeeTerm={term.employee}
        onClose={() => setRevoking(null)}
        onDone={() => {
          setRevoking(null);
          list.reload();
        }}
      />
    </div>
  );
}
