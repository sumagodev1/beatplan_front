/**
 * Organization detail → configuration versions (PHASE3_CONTRACT §5): snapshot list, diff of a version against the
 * current one, and rollback (confirm + reason; recorded as a new version).
 */
import { useEffect, useState } from 'react';
import { FileClock, History, RotateCcw } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Callout, Checkbox, DataTable, Drawer, EmptyState, Panel, Spinner } from '@/components/ui';
import { cn } from '@/lib/utils';
import { platformApi } from '../api';
import { codeLabel, isMissingEndpoint } from '../errors';
import type { RollbackPreview, SnapshotRow } from '../schemas';
import { ActionError, Async, DiffTable, ErrorState, LoadingState, Pager, ReasonDialog, TEXT_TONE, WriteButton, usePaged } from '../ui';

const show = (v: unknown) => (v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

/** D6: the changes a rollback makes, from GET …/rollback-preview (null = endpoint missing; fall back to the snapshot diff). */
function RollbackPreviewView({ preview }: { preview: RollbackPreview }) {
  if (preview.changes.length === 0) return <p className="text-[13px] text-ink-3">{t('sa.config.noChanges')}</p>;
  return (
    <div className="max-h-64 overflow-auto rounded-lg border border-line" data-testid="rollback-diff">
      <table className="w-full text-xs">
        <caption className="sr-only">{t('sa.config.previewTitle')}</caption>
        <thead className="bg-mint text-left text-ink-3">
          <tr>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {t('sa.config.area')}
            </th>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {t('sa.config.key')}
            </th>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {t('p.from')}
            </th>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {t('p.to')}
            </th>
          </tr>
        </thead>
        <tbody>
          {preview.changes.map((c) => (
            <tr key={`${c.area}.${c.key}`} className="border-t border-line">
              <td className="px-2.5 py-1.5 align-top">{codeLabel('sa.config.areaName', c.area)}</td>
              <td className="px-2.5 py-1.5 align-top font-mono break-all">{c.key}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', TEXT_TONE.danger)}>{show(c.from)}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', TEXT_TONE.success)}>{show(c.to)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RollbackDialog({ tenantId, row, currentVersion, onClose, onDone }: { tenantId: string; row: SnapshotRow | null; currentVersion?: number; onClose: () => void; onDone: () => void }) {
  const [preview, setPreview] = useState<RollbackPreview | null | 'missing'>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [confirmSecurity, setConfirmSecurity] = useState(false);
  const version = row?.configVersion;
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    setConfirmSecurity(false);
    if (version === undefined) return;
    let live = true;
    platformApi
      .rollbackPreview(tenantId, version)
      .then((p) => live && setPreview(p))
      .catch((e) => {
        if (!live) return;
        if (isMissingEndpoint(e)) setPreview('missing');
        else setPreviewError(e);
      });
    return () => {
      live = false;
    };
  }, [tenantId, version]);
  const security = preview !== null && preview !== 'missing' && preview.securityChanges;
  const missing = [...(preview === null && !previewError ? [t('sa.config.previewPending')] : []), ...(security && !confirmSecurity ? [t('sa.config.confirmSecurity')] : [])];
  return (
    <ReasonDialog
      open={Boolean(row)}
      tone="danger"
      title={row ? t('sa.config.rollbackTo', { v: row.configVersion }) : ''}
      description={t('sa.config.rollbackBody')}
      confirmLabel={t('sa.config.rollback')}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (!row) return;
        const r = await platformApi.rollback(tenantId, row.configVersion, reason, security ? confirmSecurity : undefined);
        toast.success(t('sa.config.rolledBack', { from: r.restoredFromVersion, v: r.configVersion }), r.warnings.length ? r.warnings.join(' · ') : undefined);
        onDone();
      }}
    >
      <div className="space-y-3">
        <Callout tone="warning">{t('sa.config.rollbackNote')}</Callout>
        <h3 className="text-[13px] font-semibold">{t('sa.config.previewTitle')}</h3>
        {previewError ? (
          <ActionError error={previewError} />
        ) : preview === null ? (
          <Spinner label={t('common.loading')} />
        ) : preview === 'missing' ? (
          row && currentVersion !== undefined && <FallbackDiff tenantId={tenantId} version={row.configVersion} currentVersion={currentVersion} />
        ) : (
          <>
            <RollbackPreviewView preview={preview} />
            {preview.securityChanges && (
              <div className="rounded-lg border border-red-200 p-3" data-testid="rollback-security">
                <Checkbox checked={confirmSecurity} onChange={setConfirmSecurity} label={t('sa.config.confirmSecurity')} description={t('sa.config.confirmSecurityHint')} />
              </div>
            )}
          </>
        )}
      </div>
    </ReasonDialog>
  );
}

/** Before the backend serves the preview: the snapshot diff (current → target). */
function FallbackDiff({ tenantId, version, currentVersion }: { tenantId: string; version: number; currentVersion: number }) {
  const target = useAsync(() => platformApi.configVersion(tenantId, version), [tenantId, version]);
  const current = useAsync(() => platformApi.configVersion(tenantId, currentVersion), [tenantId, currentVersion]);
  return (
    <Async state={target}>
      {(d) => (
        <Async state={current}>
          {(c) => <DiffTable before={c.data} after={d.data} beforeLabel={t('sa.config.currentCol', { v: c.configVersion })} afterLabel={t('sa.config.thisCol', { v: d.configVersion })} />}
        </Async>
      )}
    </Async>
  );
}

export function ConfigVersionsTab({ tenantId, onChanged }: { tenantId: string; onChanged: () => void }) {
  const [nonce, setNonce] = useState(0);
  const versions = usePaged((page) => platformApi.configVersions(tenantId, page), [tenantId, nonce]);
  const [open, setOpen] = useState<SnapshotRow | null>(null);
  const [rollback, setRollback] = useState<SnapshotRow | null>(null);
  const current = versions.data?.rows.find((r) => r.current);

  const afterRollback = () => {
    setRollback(null);
    setOpen(null);
    setNonce((n) => n + 1);
    onChanged();
  };

  return (
    <>
      <Panel
        title={t('sa.config.title')}
        description={t('sa.config.help')}
        bodyClassName="p-0"
        footer={
          versions.data ? (
            <Pager page={versions.page} pageSize={versions.data.pageSize} total={versions.data.total} hasMore={versions.data.hasMore} onPage={versions.setPage} className="p-0" />
          ) : undefined
        }
      >
        {versions.error ? (
          <ErrorState error={versions.error} onRetry={versions.reload} />
        ) : !versions.data ? (
          <LoadingState />
        ) : versions.data.rows.length === 0 ? (
          <EmptyState icon={FileClock} title={t('sa.config.none')} compact />
        ) : (
          <DataTable
            rows={versions.data.rows}
            rowKey={(r) => String(r.configVersion)}
            dense
            pageSize={100}
            onRowClick={setOpen}
            rowLabel={(r) => t('sa.config.openVersion', { v: r.configVersion })}
            columns={[
              {
                key: 'v',
                header: t('sa.config.version'),
                cell: (r) => (
                  <span className="flex items-center gap-1.5 font-mono">
                    v{r.configVersion} {r.current && <Badge tone="green">{t('sa.config.current')}</Badge>}
                  </span>
                ),
                sortable: false,
              },
              { key: 'type', header: t('sa.config.change'), cell: (r) => codeLabel('p.changeType', r.changeType), sortable: false },
              { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false, hideBelow: 'md' },
              { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false, hideBelow: 'lg' },
              {
                key: 'actions',
                header: <span className="sr-only">{t('p.col.actions')}</span>,
                sortable: false,
                cell: (r) =>
                  r.current ? null : (
                    <WriteButton
                      size="xs"
                      variant="danger"
                      icon={RotateCcw}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRollback(r);
                      }}
                      aria-label={t('sa.config.rollbackTo', { v: r.configVersion })}
                    >
                      {t('sa.config.rollback')}
                    </WriteButton>
                  ),
              },
            ]}
          />
        )}
      </Panel>
      {open && <VersionDrawer tenantId={tenantId} row={open} currentVersion={current?.configVersion} onClose={() => setOpen(null)} onRollback={() => setRollback(open)} />}
      <RollbackDialog tenantId={tenantId} row={rollback} currentVersion={current?.configVersion} onClose={() => setRollback(null)} onDone={afterRollback} />
    </>
  );
}

function VersionDrawer({ tenantId, row, currentVersion, onClose, onRollback }: { tenantId: string; row: SnapshotRow; currentVersion?: number; onClose: () => void; onRollback: () => void }) {
  const detail = useAsync(() => platformApi.configVersion(tenantId, row.configVersion), [tenantId, row.configVersion]);
  const current = useAsync(currentVersion && currentVersion !== row.configVersion ? () => platformApi.configVersion(tenantId, currentVersion) : null, [tenantId, currentVersion, row.configVersion]);
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={t('sa.config.versionTitle', { v: row.configVersion })}
      description={`${codeLabel('p.changeType', row.changeType)} · ${fmtDateTime(row.createdAt)}`}
      footer={
        row.current ? undefined : (
          <WriteButton variant="danger" icon={RotateCcw} onClick={onRollback}>
            {t('sa.config.rollbackTo', { v: row.configVersion })}
          </WriteButton>
        )
      }
    >
      <Async state={detail}>
        {(d) =>
          row.current || !currentVersion ? (
            <Callout tone="info" icon={History}>
              {t('sa.config.isCurrent')}
            </Callout>
          ) : (
            <Async state={current}>
              {(c) => (
                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold">{t('sa.config.diffTitle', { v: d.configVersion, current: c.configVersion })}</h3>
                  <DiffTable before={c.data} after={d.data} beforeLabel={t('sa.config.currentCol', { v: c.configVersion })} afterLabel={t('sa.config.thisCol', { v: d.configVersion })} />
                </div>
              )}
            </Async>
          )
        }
      </Async>
    </Drawer>
  );
}
