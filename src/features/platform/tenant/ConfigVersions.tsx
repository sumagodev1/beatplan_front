/**
 * Organization detail → configuration versions (PHASE3_CONTRACT §5): snapshot list, diff of a version against the
 * current one, and rollback (confirm + reason; recorded as a new version).
 */
import { useState } from 'react';
import { FileClock, History, RotateCcw } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, Drawer, EmptyState, Panel } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import type { SnapshotRow } from '../schemas';
import { Async, DiffTable, ErrorState, LoadingState, Pager, ReasonDialog, usePaged } from '../ui';

export function ConfigVersionsTab({ tenantId, onChanged }: { tenantId: string; onChanged: () => void }) {
  const [nonce, setNonce] = useState(0);
  const versions = usePaged((page) => platformApi.configVersions(tenantId, page), [tenantId, nonce]);
  const [open, setOpen] = useState<SnapshotRow | null>(null);
  const [rollback, setRollback] = useState<SnapshotRow | null>(null);
  const current = versions.data?.rows.find((r) => r.current);

  const doRollback = async (reason: string) => {
    if (!rollback) return;
    const r = await platformApi.rollback(tenantId, rollback.configVersion, reason);
    toast.success(t('sa.config.rolledBack', { from: r.restoredFromVersion, v: r.configVersion }), r.warnings.length ? r.warnings.join(' · ') : undefined);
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
        footer={versions.data ? <Pager page={versions.page} pageSize={versions.data.pageSize} total={versions.data.total} hasMore={versions.data.hasMore} onPage={versions.setPage} className="p-0" /> : undefined}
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
                    <Button
                      size="xs"
                      icon={RotateCcw}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRollback(r);
                      }}
                      aria-label={t('sa.config.rollbackTo', { v: r.configVersion })}
                    >
                      {t('sa.config.rollback')}
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </Panel>
      {open && <VersionDrawer tenantId={tenantId} row={open} currentVersion={current?.configVersion} onClose={() => setOpen(null)} onRollback={() => setRollback(open)} />}
      <ReasonDialog
        open={Boolean(rollback)}
        tone="danger"
        title={rollback ? t('sa.config.rollbackTo', { v: rollback.configVersion }) : ''}
        description={t('sa.config.rollbackBody')}
        confirmLabel={t('sa.config.rollback')}
        onClose={() => setRollback(null)}
        onConfirm={doRollback}
      >
        <Callout tone="warning">{t('sa.config.rollbackNote')}</Callout>
      </ReasonDialog>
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
          <Button variant="danger" icon={RotateCcw} onClick={onRollback}>
            {t('sa.config.rollbackTo', { v: row.configVersion })}
          </Button>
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
