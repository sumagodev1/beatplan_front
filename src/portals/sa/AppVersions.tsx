/**
 * Super Admin → app versions & forced update (J.2 SA-11; PHASE2_CONTRACT /platform/app-versions, wired in Phase 3).
 * One row per published build; minimum supported / latest / blocked builds and force update are the platform's
 * current policy. Every change sends a reason (stored in the audit row); history comes from the platform audit log.
 */
import { useState } from 'react';
import { Pencil, Plus, Smartphone } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Callout, DataTable, EmptyState, Field, Input, NumberInput, PageHeader, Panel, Select, Switch, Textarea } from '@/components/ui';
import { platformApi, type AppVersionInput } from '@/features/platform/api';
import { codeLabel, isForbidden } from '@/features/platform/errors';
import { CLOSEOUT_REASON_MIN, APP_PLATFORMS, type AppVersionRow } from '@/features/platform/schemas';
import { Async, ErrorState, Pager, ReasonDialog, WriteButton, WriteIconButton, usePaged } from '@/features/platform/ui';

type Builds = Record<string, number>;

/** Devices per build for a platform from the dashboard's `deviceBuilds` (keys may be lower case). */
export function buildsFor(deviceBuilds: Record<string, Record<string, number>> | undefined, platform: string): Builds | null {
  if (!deviceBuilds) return null;
  const k = Object.keys(deviceBuilds).find((x) => x.toUpperCase() === platform.toUpperCase());
  return k ? deviceBuilds[k] : {};
}

/**
 * W-M7: what a version-policy change does to devices in the field — raising the minimum build, blocking builds or
 * forcing the update sends the affected devices to the update screen. Device counts come from the dashboard
 * (`null` when unknown).
 */
export function appVersionImpact(
  before: { minimumSupportedBuild: number; blockedBuilds: number[]; forceUpdate: boolean; deviceTimeRequiredFromBuild?: number | null } | undefined,
  after: { minimumSupportedBuild: number; blockedBuilds: number[]; forceUpdate: boolean; latestBuild: number; deviceTimeRequiredFromBuild?: number | null },
  builds: Builds | null,
) {
  const count = (pred: (b: number) => boolean) => (builds ? Object.entries(builds).reduce((n, [b, c]) => (pred(Number(b)) ? n + c : n), 0) : null);
  const minRaised = Boolean(before && after.minimumSupportedBuild > before.minimumSupportedBuild);
  const newlyBlocked = after.blockedBuilds.filter((b) => !(before?.blockedBuilds ?? []).includes(b));
  const forceOn = after.forceUpdate && !before?.forceUpdate;
  // Phase 10 (UI review M8): requiring the phone time from a build that phones already run makes the server refuse
  // their sync when they do not send it; above the latest build it has no effect yet.
  const dt = after.deviceTimeRequiredFromBuild ?? null;
  const deviceTimeChanged = dt !== null && dt !== (before?.deviceTimeRequiredFromBuild ?? null);
  const deviceTimeNow = deviceTimeChanged && dt! <= after.latestBuild && dt! > after.minimumSupportedBuild;
  return {
    deviceTimeNow,
    deviceTimeLater: dt !== null && dt > after.latestBuild,
    onDeviceTime: deviceTimeNow ? count((b) => b >= dt!) : 0,
    minRaised,
    belowMin: minRaised ? count((b) => b < after.minimumSupportedBuild && (before ? b >= before.minimumSupportedBuild : true)) : 0,
    newlyBlocked,
    onBlocked: newlyBlocked.length ? count((b) => newlyBlocked.includes(b)) : 0,
    forceOn,
    belowLatest: after.forceUpdate ? count((b) => b < after.latestBuild) : 0,
    risky: minRaised || newlyBlocked.length > 0 || forceOn || deviceTimeNow,
  };
}

type Platform = (typeof APP_PLATFORMS)[number];

export default function AppVersionsPage() {
  const versions = useAsync(() => platformApi.appVersions(), []);
  // Device counts per build (optional: a viewer without dashboard access just sees no numbers).
  const dash = useAsync(() => platformApi.dashboard().catch((e) => (isForbidden(e) ? null : Promise.reject(e))), []);
  const [editing, setEditing] = useState<AppVersionRow | Platform | null>(null);
  const [nonce, setNonce] = useState(0);
  const history = usePaged((page) => platformApi.appVersionHistory(page), [nonce]);
  const saved = () => {
    versions.reload();
    setNonce((n) => n + 1);
  };
  return (
    <>
      <PageHeader title={t('sa.app.title')} icon={Smartphone} description={t('sa.app.description')} />
      <Callout tone="info" className="mb-4">
        {t('sa.app.help')}
      </Callout>
      <Async state={versions}>
        {(rows) => (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {APP_PLATFORMS.map((p) => {
              const list = rows.filter((r) => r.platform === p).sort((a, b) => b.buildNumber - a.buildNumber);
              const policy = list[0];
              return (
                <Panel
                  key={p}
                  title={codeLabel('p.platform', p)}
                  description={policy ? t('sa.app.policy', { min: policy.minimumSupportedBuild, latest: policy.latestBuild }) : t('sa.app.noPolicy')}
                  bodyClassName="p-0"
                  actions={
                    <WriteButton size="sm" icon={Plus} onClick={() => setEditing(p)}>
                      {t('sa.app.add')}
                    </WriteButton>
                  }
                >
                  {policy && (
                    <div className="flex flex-wrap gap-1 border-b border-line px-4 py-2">
                      {policy.forceUpdate ? <Badge tone="red">{t('sa.app.forced')}</Badge> : <Badge tone="neutral">{t('sa.app.notForced')}</Badge>}
                      {policy.gracePeriodHours !== null && <Badge tone="amber">{t('sa.app.grace', { h: policy.gracePeriodHours })}</Badge>}
                      {/* Phase 10 §11.1 (D-12): sync push from these builds needs the phone's time */}
                      {policy.deviceTimeRequiredFromBuild != null && (
                        <span data-testid={`app-device-time-${p}`}>
                          <Badge tone="sky">{t('sa.app.deviceTimeFrom', { build: policy.deviceTimeRequiredFromBuild })}</Badge>
                        </span>
                      )}
                      {policy.blockedBuilds.length > 0 && <Badge tone="red">{t('sa.app.blocked', { builds: policy.blockedBuilds.join(', ') })}</Badge>}
                      <Badge tone="neutral">{t('sa.app.configVersion', { v: policy.configurationVersion })}</Badge>
                    </div>
                  )}
                  {list.length === 0 ? (
                    <EmptyState icon={Smartphone} title={t('sa.app.none')} compact />
                  ) : (
                    <DataTable
                      rows={list}
                      rowKey={(r) => r.id}
                      dense
                      columns={[
                        { key: 'v', header: t('sa.app.version'), cell: (r) => <span className="font-mono">{r.versionName} ({r.buildNumber})</span>, sortValue: (r) => r.buildNumber },
                        { key: 'flags', header: t('p.col.status'), cell: (r) => (r.blockedBuilds.includes(r.buildNumber) ? <Badge tone="red">{t('sa.app.isBlocked')}</Badge> : r.buildNumber < r.minimumSupportedBuild ? <Badge tone="amber">{t('sa.app.belowMin')}</Badge> : r.buildNumber === r.latestBuild ? <Badge tone="green">{t('sa.app.latest')}</Badge> : <Badge tone="neutral">{t('sa.app.supported')}</Badge>), sortable: false },
                        { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortValue: (r) => r.createdAt, hideBelow: 'md' },
                        { key: 'edit', header: <span className="sr-only">{t('p.col.actions')}</span>, sortable: false, cell: (r) => <WriteIconButton icon={Pencil} size="sm" label={t('sa.app.editNamed', { v: r.versionName })} onClick={() => setEditing(r)} /> },
                      ]}
                    />
                  )}
                </Panel>
              );
            })}
          </div>
        )}
      </Async>
      <Panel className="mt-4" title={t('sa.app.history')} bodyClassName="p-0" footer={history.data ? <Pager page={history.page} pageSize={history.data.pageSize} total={history.data.total} hasMore={history.data.hasMore} onPage={history.setPage} className="p-0" /> : undefined}>
        {history.error ? (
          <ErrorState error={history.error} onRetry={history.reload} />
        ) : (
          <DataTable
            rows={history.data?.rows ?? []}
            rowKey={(r) => r.id}
            dense
            pageSize={100}
            emptyTitle={history.loading ? t('common.loading') : t('sa.app.noHistory')}
            columns={[
              { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
              { key: 'action', header: t('p.col.action'), cell: (r) => codeLabel('p.auditAction', r.action), sortable: false },
              { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? '—', sortable: false, hideBelow: 'md' },
              { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
            ]}
          />
        )}
      </Panel>
      {editing && <VersionDialog row={typeof editing === 'string' ? null : editing} platform={typeof editing === 'string' ? editing : editing.platform} latest={(versions.data ?? []).filter((r) => r.platform === (typeof editing === 'string' ? editing : editing.platform)).sort((a, b) => b.buildNumber - a.buildNumber)[0]} builds={buildsFor(dash.data?.usage.deviceBuilds, typeof editing === 'string' ? editing : editing.platform)} onClose={() => setEditing(null)} onSaved={saved} />}
    </>
  );
}

function VersionDialog({ row, platform, latest, builds, onClose, onSaved }: { row: AppVersionRow | null; platform: Platform; latest?: AppVersionRow; builds: Builds | null; onClose: () => void; onSaved: () => void }) {
  const base = row ?? latest;
  const [f, setF] = useState({
    platform,
    versionName: row?.versionName ?? '',
    buildNumber: row?.buildNumber ?? (latest ? latest.buildNumber + 1 : 1),
    releaseNotes: row?.releaseNotes ?? '',
    storeUrl: base?.storeUrl ?? '',
    minimumSupportedBuild: base?.minimumSupportedBuild ?? 1,
    latestBuild: row?.latestBuild ?? (latest ? latest.buildNumber + 1 : 1),
    blocked: base?.blockedBuilds.join(', ') ?? '',
    forceUpdate: base?.forceUpdate ?? false,
    gracePeriodHours: base?.gracePeriodHours ?? null,
    deviceTimeRequiredFromBuild: base?.deviceTimeRequiredFromBuild ?? null,
  });
  const blockedBuilds = f.blocked
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const errs = {
    versionName: /^\d+\.\d+\.\d+([-.+][\w.]+)?$/.test(f.versionName) ? null : t('v.versionName'),
    storeUrl: /^https:\/\/\S+$/.test(f.storeUrl) ? null : t('v.https'),
    min: f.minimumSupportedBuild <= f.latestBuild ? null : t('v.minAboveLatest'),
    blocked: blockedBuilds.every((n) => Number.isInteger(n) && n > 0) ? null : t('v.builds'),
    deviceTime: f.deviceTimeRequiredFromBuild === null || (Number.isInteger(f.deviceTimeRequiredFromBuild) && f.deviceTimeRequiredFromBuild >= 0) ? null : t('sa.app.deviceTimeWhole'),
  };
  const labels: Record<keyof typeof errs, string> = { versionName: t('sa.app.versionName'), storeUrl: t('sa.app.storeUrl'), min: t('sa.app.minBuild'), blocked: t('sa.app.blockedBuilds'), deviceTime: t('sa.app.deviceTime') };
  const missing = [...(Object.keys(errs) as (keyof typeof errs)[]).filter((k) => errs[k]).map((k) => labels[k]), ...(f.buildNumber >= 1 ? [] : [t('sa.app.buildNumber')])];
  const impact = appVersionImpact(base, { minimumSupportedBuild: f.minimumSupportedBuild, blockedBuilds, forceUpdate: f.forceUpdate, latestBuild: f.latestBuild, deviceTimeRequiredFromBuild: f.deviceTimeRequiredFromBuild }, builds);
  const devices = (n: number | null) => (n === null ? t('sa.app.devicesUnknown') : tn('sa.app.devices', n));
  const save = async (reason: string) => {
    const body: AppVersionInput = { versionName: f.versionName, releaseNotes: f.releaseNotes || null, storeUrl: f.storeUrl, minimumSupportedBuild: f.minimumSupportedBuild, latestBuild: f.latestBuild, blockedBuilds, forceUpdate: f.forceUpdate, gracePeriodHours: f.gracePeriodHours, deviceTimeRequiredFromBuild: f.deviceTimeRequiredFromBuild, reason };
    if (row) await platformApi.updateAppVersion(row.id, body);
    else await platformApi.createAppVersion({ ...body, platform: f.platform, buildNumber: f.buildNumber });
    toast.success(t('sa.app.saved', { v: f.versionName }));
    onClose();
    onSaved();
  };
  return (
    <ReasonDialog
      open
      title={row ? t('sa.app.editNamed', { v: row.versionName }) : t('sa.app.addFor', { platform: codeLabel('p.platform', platform) })}
      confirmLabel={t('p.save')}
      minReason={CLOSEOUT_REASON_MIN}
      tone={impact.risky ? 'danger' : 'primary'}
      missing={missing}
      onClose={onClose}
      onConfirm={save}
    >
      {impact.risky && (
        <Callout tone="warning" className="mb-3" title={t('sa.app.impactTitle')}>
          <span data-testid="app-version-impact">
            {impact.minRaised && <span className="block">{t('sa.app.impactMin', { min: f.minimumSupportedBuild, devices: devices(impact.belowMin) })}</span>}
            {impact.newlyBlocked.length > 0 && <span className="block">{t('sa.app.impactBlocked', { builds: impact.newlyBlocked.join(', '), devices: devices(impact.onBlocked) })}</span>}
            {impact.forceOn && <span className="block">{t('sa.app.impactForce', { latest: f.latestBuild, devices: devices(impact.belowLatest) })}</span>}
            {impact.deviceTimeNow && <span className="block">{t('sa.app.impactDeviceTime', { build: f.deviceTimeRequiredFromBuild ?? 0, min: f.minimumSupportedBuild, devices: devices(impact.onDeviceTime) })}</span>}
          </span>
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('sa.app.platform')}>
          <Select value={f.platform} disabled onChange={() => undefined} options={APP_PLATFORMS.map((p) => ({ value: p, label: codeLabel('p.platform', p) }))} />
        </Field>
        <Field label={t('sa.app.versionName')} required error={f.versionName ? errs.versionName : null}>
          <Input value={f.versionName} placeholder="1.4.0" onChange={(e) => setF((x) => ({ ...x, versionName: e.target.value }))} />
        </Field>
        <Field label={t('sa.app.buildNumber')} required hint={row ? t('sa.app.immutable') : undefined}>
          <NumberInput value={f.buildNumber} min={1} disabled={Boolean(row)} onChange={(v) => setF((x) => ({ ...x, buildNumber: v ?? 1 }))} />
        </Field>
        <Field label={t('sa.app.storeUrl')} required error={f.storeUrl ? errs.storeUrl : null}>
          <Input value={f.storeUrl} placeholder="https://" onChange={(e) => setF((x) => ({ ...x, storeUrl: e.target.value.trim() }))} />
        </Field>
        <Field label={t('sa.app.minBuild')} error={errs.min}>
          <NumberInput value={f.minimumSupportedBuild} min={1} onChange={(v) => setF((x) => ({ ...x, minimumSupportedBuild: v ?? 1 }))} />
        </Field>
        <Field label={t('sa.app.latestBuild')}>
          <NumberInput value={f.latestBuild} min={1} onChange={(v) => setF((x) => ({ ...x, latestBuild: v ?? 1 }))} />
        </Field>
        <Field label={t('sa.app.blockedBuilds')} hint={t('sa.app.blockedHint')} error={errs.blocked}>
          <Input value={f.blocked} onChange={(e) => setF((x) => ({ ...x, blocked: e.target.value }))} />
        </Field>
        <Field label={t('sa.app.graceHours')} hint={t('p.optional')}>
          <NumberInput value={f.gracePeriodHours} min={0} max={720} onChange={(v) => setF((x) => ({ ...x, gracePeriodHours: v }))} />
        </Field>
        <Field label={t('sa.app.deviceTime')} hint={impact.deviceTimeLater ? t('sa.app.deviceTimeLater', { latest: f.latestBuild }) : t('sa.app.deviceTimeHint')} error={errs.deviceTime} className="sm:col-span-2">
          <NumberInput value={f.deviceTimeRequiredFromBuild} min={0} step={1} onChange={(v) => setF((x) => ({ ...x, deviceTimeRequiredFromBuild: v }))} />
        </Field>
        <Field label={t('sa.app.notes')} className="sm:col-span-2">
          <Textarea value={f.releaseNotes} rows={2} onChange={(e) => setF((x) => ({ ...x, releaseNotes: e.target.value }))} />
        </Field>
      </div>
      <Switch checked={f.forceUpdate} onChange={(v) => setF((x) => ({ ...x, forceUpdate: v }))} label={t('sa.app.forceUpdate')} description={t('sa.app.forceHint')} />
    </ReasonDialog>
  );
}
