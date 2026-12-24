/**
 * Organization detail → Users, Devices, Audit and Hierarchy tabs (PHASE3_CLOSEOUT_CONTRACT E5): read-only views of
 * one organization for SUPER_ADMIN / PLATFORM_VIEWER. Contact data is always masked by the server and shown exactly as
 * served; every read is audited as a platform view. Search, filter and page live in the URL (per tab prefix).
 */
import { Fragment } from 'react';
import { EyeOff, FileClock, Network, Smartphone, Users } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime, relativeTime } from '@/lib/time';
import { Callout, DataTable, EmptyState, Field, FilterBar, Input, Panel, SearchInput, StatusBadge } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import type { HierarchySummaryRow, TenantAuditRow, TenantDeviceRow, TenantUserRow } from '../schemas';
import { Async, ErrorState, Pager, usePaged, useUrlPage, useUrlText } from '../ui';

function MaskedNote() {
  return (
    <Callout tone="neutral" icon={EyeOff} className="mb-3">
      <span data-testid="masked-note">{t('sa.people.masked')}</span>
    </Callout>
  );
}

export function TenantUsersTab({ tenantId }: { tenantId: string }) {
  const [search, setSearch, q] = useUrlText('uq');
  const rows = usePaged((page) => platformApi.tenantUsers(tenantId, { q: q || undefined, page }), [tenantId, q], useUrlPage('upage'));
  return (
    <>
      <MaskedNote />
      <Panel
        title={t('sa.people.users')}
        bodyClassName="p-0"
        actions={<SearchInput value={search} onChange={setSearch} placeholder={t('sa.people.searchUsers')} className="w-full sm:w-56" />}
        footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="px-0 py-0" /> : undefined}
      >
        {rows.error ? (
          <ErrorState error={rows.error} onRetry={rows.reload} missingAsPending />
        ) : (
          <DataTable<TenantUserRow>
            rows={rows.data?.rows ?? []}
            rowKey={(r) => r.id}
            pageSize={100}
            dense
            empty={rows.loading ? <EmptyState title={t('common.loading')} compact /> : <EmptyState icon={Users} title={q ? t('sa.people.noUserMatch') : t('sa.people.noUsers')} compact />}
            columns={[
              {
                key: 'name',
                header: t('sa.people.user'),
                sortable: false,
                cell: (r) => (
                  <span>
                    <span className="block font-medium">{r.name}</span>
                    <span className="font-mono text-xs text-ink-3">{r.employeeCode}</span>
                  </span>
                ),
              },
              { key: 'roles', header: t('sa.pu.roles'), sortable: false, cell: (r) => r.roles.map((x) => codeLabel('p.orgRole', x)).join(', ') || '—', hideBelow: 'md' },
              { key: 'status', header: t('p.col.status'), sortable: false, cell: (r) => <StatusBadge status={r.status} label={codeLabel('p.userStatus', r.status)} /> },
              { key: 'mobile', header: t('sa.people.mobile'), sortable: false, cell: (r) => <span className="font-mono text-xs" data-testid="masked-mobile">{r.mobileMasked}</span> },
              { key: 'email', header: t('sa.people.email'), sortable: false, cell: (r) => <span className="font-mono text-xs">{r.emailMasked ?? '—'}</span>, hideBelow: 'lg' },
              { key: 'last', header: t('sa.pu.lastLogin'), sortable: false, cell: (r) => (r.lastLoginAt ? relativeTime(r.lastLoginAt) : t('sa.pu.never')), hideBelow: 'md' },
            ]}
          />
        )}
      </Panel>
    </>
  );
}

export function TenantDevicesTab({ tenantId }: { tenantId: string }) {
  const rows = usePaged((page) => platformApi.tenantDevices(tenantId, page), [tenantId], useUrlPage('dpage'));
  return (
    <Panel
      title={t('sa.people.devices')}
      description={t('sa.people.devicesHint')}
      bodyClassName="p-0"
      footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="px-0 py-0" /> : undefined}
    >
      {rows.error ? (
        <ErrorState error={rows.error} onRetry={rows.reload} missingAsPending />
      ) : (
        <DataTable<TenantDeviceRow>
          rows={rows.data?.rows ?? []}
          rowKey={(r) => r.id}
          pageSize={100}
          dense
          empty={rows.loading ? <EmptyState title={t('common.loading')} compact /> : <EmptyState icon={Smartphone} title={t('sa.people.noDevices')} compact />}
          columns={[
            { key: 'user', header: t('sa.people.user'), sortable: false, cell: (r) => r.userName ?? '—' },
            { key: 'platform', header: t('sa.people.platform'), sortable: false, cell: (r) => codeLabel('p.platform', r.platform.toLowerCase()) },
            { key: 'build', header: t('sa.people.build'), sortable: false, align: 'right', cell: (r) => r.appBuild ?? '—' },
            { key: 'status', header: t('p.col.status'), sortable: false, cell: (r) => <StatusBadge status={r.status} label={codeLabel('p.deviceStatus', r.status)} /> },
            { key: 'seen', header: t('sa.people.lastSeen'), sortable: false, cell: (r) => (r.lastSeenAt ? relativeTime(r.lastSeenAt) : '—'), hideBelow: 'md' },
          ]}
        />
      )}
    </Panel>
  );
}

export function TenantAuditTab({ tenantId }: { tenantId: string }) {
  const [action, setAction, a] = useUrlText('aaction');
  const rows = usePaged((page) => platformApi.tenantAudit(tenantId, { action: a || undefined, page }), [tenantId, a], useUrlPage('apage'));
  return (
    <Panel
      title={t('sa.people.audit')}
      description={t('sa.people.auditHint')}
      bodyClassName="p-0"
      footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="px-0 py-0" /> : undefined}
    >
      <FilterBar className="border-b border-line px-4 py-3">
        <Field label={t('sa.audit.action')}>
          <Input inputSize="sm" value={action} placeholder="user." data-testid="tenant-audit-action" onChange={(e) => setAction(e.target.value)} />
        </Field>
      </FilterBar>
      {rows.error ? (
        <ErrorState error={rows.error} onRetry={rows.reload} missingAsPending />
      ) : (
        <DataTable<TenantAuditRow>
          rows={rows.data?.rows ?? []}
          rowKey={(r) => r.id}
          pageSize={100}
          dense
          empty={rows.loading ? <EmptyState title={t('common.loading')} compact /> : <EmptyState icon={FileClock} title={a ? t('sa.people.auditNoMatch') : t('sa.people.noAudit')} compact />}
          columns={[
            { key: 'when', header: t('p.col.when'), sortable: false, cell: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.createdAt)}</span> },
            { key: 'action', header: t('sa.audit.action'), sortable: false, cell: (r) => <code className="text-xs">{r.action}</code> },
            { key: 'entity', header: t('sa.audit.entity'), sortable: false, cell: (r) => `${r.entity}${r.entityId ? ` · ${r.entityId.slice(0, 8)}` : ''}`, hideBelow: 'md' },
            { key: 'reason', header: t('p.col.reason'), sortable: false, cell: (r) => r.reason ?? '—', hideBelow: 'lg' },
          ]}
        />
      )}
    </Panel>
  );
}

export function TenantHierarchyTab({ tenantId }: { tenantId: string }) {
  const rows = useAsync(() => platformApi.hierarchySummary(tenantId), [tenantId]);
  return (
    <Panel title={t('sa.hier.title')} description={t('sa.hier.hint')} bodyClassName="p-0">
      <Async state={rows} missingAsPending isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Network} title={t('sa.hier.empty')} compact />}>
        {(list) => {
          const trees = [...new Set(list.map((r) => r.treeKey))];
          return (
            <table className="w-full text-left text-[13px]" data-testid="hierarchy-summary">
              <caption className="sr-only">{t('sa.hier.title')}</caption>
              <thead>
                <tr className="border-b border-line bg-slate-50 text-xs text-ink-3">
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('sa.hier.level')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('sa.hier.levelName')}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t('sa.hier.users')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {trees.map((tree) => (
                  <Fragment key={tree}>
                    <tr className="border-b border-line bg-brand-50/40">
                      <th scope="rowgroup" colSpan={3} className="px-4 py-1.5 text-xs font-semibold text-ink-2">
                        {codeLabel('p.tree', tree)}
                      </th>
                    </tr>
                    {list
                      .filter((r) => r.treeKey === tree)
                      .sort((x, y) => x.levelOrder - y.levelOrder)
                      .map((r: HierarchySummaryRow) => (
                        <tr key={`${tree}-${r.levelOrder}`} className="border-b border-line last:border-0">
                          <td className="px-4 py-2 tabular-nums">{r.levelOrder}</td>
                          <td className="px-4 py-2">{r.levelName ?? t('sa.hier.unnamed', { n: r.levelOrder })}</td>
                          <td className="px-4 py-2 text-right tabular-nums">{r.users}</td>
                        </tr>
                      ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          );
        }}
      </Async>
    </Panel>
  );
}
