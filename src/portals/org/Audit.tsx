/**
 * Organization → Audit log (PHASE4_CONTRACT "Phase 4 audit close-out"): the organization's audit trail from
 * GET /admin/audit-logs — newest first, paged on the server, data-scoped by the server (a narrower scope of
 * `audit.log.view` sees rows by or about the people in it). Filters (action prefix, entity, who, date range) live in
 * the URL. The CSV export needs `audit.log.export` as well (sensitive; the export is itself audited).
 */
import { usableDate } from '@/lib/dateEntry';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ScrollText } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDateTime, addDays, orgLocalToInstant } from '@/lib/time';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Button, Callout, DataTable, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Panel, UrlDateFilter } from '@/components/ui';
import { codeLabel } from '@/features/platform/errors';
import { DiffTable, ErrorState, ExportButton, LoadingState, Pager, usePaged, useUrlPage, useUrlText } from '@/features/platform/ui';
import { rbacApi } from '@/features/rbac/api';
import { UserPicker } from '@/features/rbac/UserPicker';
import type { AuditQuery, AuditRow } from '@/features/rbac/schemas';

/** Human label of a tenant audit action ("user.roles_changed" → "Roles changed"); the code stays as a tooltip. */
export function orgAuditActionLabel(action: string): string {
  return codeLabel('org.auditAction', action);
}

/**
 * Calendar days of the filter → the server's ISO date-times: midnight on the ORGANIZATION's clock (`to` is exclusive →
 * the next day), the same clock the rows are shown on, so a row shown on a day is inside that day's filter and in its
 * export (the CSV keeps the instants).
 */
export function auditRange(from: string, to: string): Pick<AuditQuery, 'from' | 'to'> {
  const at = (d: string) => orgLocalToInstant(d, '00:00');
  return { ...(from ? { from: at(from) } : {}), ...(to ? { to: at(addDays(to, 1)) } : {}) };
}

export default function OrgAuditPage() {
  const perms = usePerms();
  const canExport = perms.has('audit.log.export');
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v) n.set(k, v);
        else n.delete(k);
        n.delete('page');
        return n;
      },
      { replace: true },
    );
  const [action, setAction, a] = useUrlText('action');
  const [entity, setEntity, e] = useUrlText('entity');
  const actorId = get('actor');
  const from = usableDate(get('from'));
  const to = usableDate(get('to'));
  const bad = Boolean(from && to && from > to);
  const filters: AuditQuery = { action: a || undefined, entity: e || undefined, actorUserId: actorId || undefined, ...auditRange(from, to) };
  const rows = usePaged(bad ? null : (page) => rbacApi.auditLogs({ ...filters, page }), [a, e, actorId, from, to], useUrlPage());
  // The picked person's name (the URL keeps only the id).
  const actor = useAsync(actorId ? () => rbacApi.user(actorId).catch(() => null) : null, [actorId]);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const clear = () => {
    setAction('');
    setEntity('');
    setParams({}, { replace: true });
  };

  return (
    <>
      <PageHeader title={t('org.audit.title')} icon={ScrollText} description={t('org.audit.description')} />
      <Panel
        bodyClassName="p-0"
        footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="p-0" /> : undefined}
      >
        <FilterBar
          className="border-b border-line px-4 py-3"
          right={
            <span className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={clear}>
                {t('p.clearFilters')}
              </Button>
              {canExport && !bad && <ExportButton testId="org-audit-export" fileName={`audit-${from || 'all'}.csv`} onExport={() => rbacApi.exportAuditLogs(filters)} />}
            </span>
          }
        >
          <Field label={t('sa.audit.action')}>
            <Input inputSize="sm" value={action} placeholder="role." data-testid="org-audit-action" onChange={(ev) => setAction(ev.target.value)} />
          </Field>
          <Field label={t('sa.audit.entity')}>
            <Input inputSize="sm" value={entity} placeholder="user" onChange={(ev) => setEntity(ev.target.value)} />
          </Field>
          <Field label={t('org.audit.actor')} htmlFor="org-audit-actor" className="min-w-[220px]">
            <UserPicker
              id="org-audit-actor"
              value={actorId ? { id: actorId, name: actor.data?.name ?? '…', employeeCode: actor.data?.employeeCode ?? '' } : null}
              onChange={(u) => set('actor', u?.id ?? '')}
              clearable
              clearLabel={t('org.audit.anyone')}
              placeholder={t('org.audit.anyone')}
            />
          </Field>
          <Field label={t('p.from')}>
            <UrlDateFilter inputSize="sm" value={from} max={to || undefined} onChange={(v) => set('from', v)} />
          </Field>
          <Field label={t('p.to')} error={bad ? t('v.dateOrder') : null}>
            <UrlDateFilter inputSize="sm" value={to} min={from || undefined} onChange={(v) => set('to', v)} />
          </Field>
        </FilterBar>
        {bad ? (
          <Callout tone="warning" className="m-4">
            {t('v.dateOrder')}
          </Callout>
        ) : rows.error && !rows.data ? (
          <ErrorState error={rows.error} onRetry={rows.reload} />
        ) : !rows.data ? (
          <LoadingState />
        ) : rows.data.rows.length === 0 ? (
          <EmptyState icon={ScrollText} title={t('sa.audit.none')} compact />
        ) : (
          <div data-testid="org-audit">
            <DataTable
              rows={rows.data.rows}
              rowKey={(r) => r.id}
              dense
              pageSize={100}
              onRowClick={setOpen}
              rowLabel={(r) => t('sa.audit.open', { action: orgAuditActionLabel(r.action) })}
              columns={[
                { key: 'at', header: t('p.col.when'), cell: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.createdAt)}</span>, sortable: false },
                {
                  key: 'action',
                  header: t('org.audit.col.action'),
                  cell: (r) => (
                    <span title={r.action} data-testid="org-audit-row-action" data-action={r.action}>
                      {orgAuditActionLabel(r.action)}
                    </span>
                  ),
                  sortable: false,
                },
                { key: 'entity', header: t('sa.audit.entity'), cell: (r) => codeLabel('org.entity', r.entity), sortable: false, hideBelow: 'md' },
                { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? (r.actorUserId ? t('rbac.history.unknownActor') : t('sa.audit.system')), sortable: false },
                { key: 'reason', header: t('p.col.reason'), cell: (r) => <span className="line-clamp-2 max-w-[280px]">{r.reason ?? '—'}</span>, sortable: false, hideBelow: 'lg' },
              ]}
            />
          </div>
        )}
      </Panel>
      {open && (
        <Drawer open onClose={() => setOpen(null)} width="lg" title={orgAuditActionLabel(open.action)} description={`${open.action} · ${fmtDateTime(open.createdAt)}`}>
          <KeyValue
            items={[
              { label: t('p.col.actor'), value: open.actorName ?? (open.actorUserId ? t('rbac.history.unknownActor') : t('sa.audit.system')) },
              { label: t('sa.audit.entity'), value: `${codeLabel('org.entity', open.entity)}${open.entityId ? ` · ${open.entityId}` : ''}` },
              { label: t('org.audit.channel'), value: open.channel ?? '—' },
              { label: t('sa.audit.ip'), value: open.ip ?? '—' },
              { label: t('p.col.reason'), value: open.reason ?? '—', full: true },
            ]}
          />
          <h3 className="mt-4 mb-2 text-[13px] font-semibold">{t('sa.audit.changes')}</h3>
          <DiffTable before={open.before} after={open.after} beforeLabel={t('sa.audit.before')} afterLabel={t('sa.audit.after')} />
          {open.metadata !== null && open.metadata !== undefined && <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(open.metadata, null, 2)}</pre>}
        </Drawer>
      )}
    </>
  );
}
