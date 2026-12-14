/**
 * Super Admin → app versions & forced update (J.2 SA-11; PHASE2_CONTRACT /platform/app-versions, wired in Phase 3).
 * One row per published build; minimum supported / latest / blocked builds and force update are the platform's
 * current policy. Every change sends a reason (stored in the audit row); history comes from the platform audit log.
 */
import { useState } from 'react';
import { Pencil, Plus, Smartphone } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, EmptyState, Field, IconButton, Input, NumberInput, PageHeader, Panel, Select, Switch, Textarea } from '@/components/ui';
import { platformApi, type AppVersionInput } from '@/features/platform/api';
import { codeLabel } from '@/features/platform/errors';
import { APP_PLATFORMS, type AppVersionRow } from '@/features/platform/schemas';
import { Async, ErrorState, Pager, ReasonDialog, usePaged } from '@/features/platform/ui';

type Platform = (typeof APP_PLATFORMS)[number];

export default function AppVersionsPage() {
  const versions = useAsync(() => platformApi.appVersions(), []);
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
                    <Button size="sm" icon={Plus} onClick={() => setEditing(p)}>
                      {t('sa.app.add')}
                    </Button>
                  }
                >
                  {policy && (
                    <div className="flex flex-wrap gap-1 border-b border-line px-4 py-2">
                      {policy.forceUpdate ? <Badge tone="red">{t('sa.app.forced')}</Badge> : <Badge tone="neutral">{t('sa.app.notForced')}</Badge>}
                      {policy.gracePeriodHours !== null && <Badge tone="amber">{t('sa.app.grace', { h: policy.gracePeriodHours })}</Badge>}
                      {policy.blockedBuilds.length > 0 && <Badge tone="red">{t('sa.app.blocked', { builds: policy.blockedBuilds.join(', ') })}</Badge>}
                      <Badge tone="violet">{t('sa.app.configVersion', { v: policy.configurationVersion })}</Badge>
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
                        { key: 'edit', header: <span className="sr-only">{t('p.col.actions')}</span>, sortable: false, cell: (r) => <IconButton icon={Pencil} size="sm" label={t('sa.app.editNamed', { v: r.versionName })} onClick={() => setEditing(r)} /> },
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
              { key: 'action', header: t('p.col.action'), cell: (r) => r.action, sortable: false },
              { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? '—', sortable: false, hideBelow: 'md' },
              { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
            ]}
          />
        )}
      </Panel>
      {editing && <VersionDialog row={typeof editing === 'string' ? null : editing} platform={typeof editing === 'string' ? editing : editing.platform} latest={(versions.data ?? []).filter((r) => r.platform === (typeof editing === 'string' ? editing : editing.platform)).sort((a, b) => b.buildNumber - a.buildNumber)[0]} onClose={() => setEditing(null)} onSaved={saved} />}
    </>
  );
}

function VersionDialog({ row, platform, latest, onClose, onSaved }: { row: AppVersionRow | null; platform: Platform; latest?: AppVersionRow; onClose: () => void; onSaved: () => void }) {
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
  };
  const valid = Object.values(errs).every((e) => !e) && f.buildNumber >= 1;
  const save = async (reason: string) => {
    const body: AppVersionInput = { versionName: f.versionName, releaseNotes: f.releaseNotes || null, storeUrl: f.storeUrl, minimumSupportedBuild: f.minimumSupportedBuild, latestBuild: f.latestBuild, blockedBuilds, forceUpdate: f.forceUpdate, gracePeriodHours: f.gracePeriodHours, reason };
    if (row) await platformApi.updateAppVersion(row.id, body);
    else await platformApi.createAppVersion({ ...body, platform: f.platform, buildNumber: f.buildNumber });
    toast.success(t('sa.app.saved', { v: f.versionName }));
    onClose();
    onSaved();
  };
  return (
    <ReasonDialog open title={row ? t('sa.app.editNamed', { v: row.versionName }) : t('sa.app.addFor', { platform: codeLabel('p.platform', platform) })} confirmLabel={t('p.save')} canConfirm={valid} onClose={onClose} onConfirm={save}>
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
        <Field label={t('sa.app.notes')} className="sm:col-span-2">
          <Textarea value={f.releaseNotes} rows={2} onChange={(e) => setF((x) => ({ ...x, releaseNotes: e.target.value }))} />
        </Field>
      </div>
      <Switch checked={f.forceUpdate} onChange={(v) => setF((x) => ({ ...x, forceUpdate: v }))} label={t('sa.app.forceUpdate')} description={t('sa.app.forceHint')} />
    </ReasonDialog>
  );
}
