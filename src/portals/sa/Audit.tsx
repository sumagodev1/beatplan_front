/**
 * Super Admin → platform audit log and security events (J.2 SA-12, PHASE3_CONTRACT §6). Server-side filters
 * (action prefix, entity, organization, date range / event type) and pagination; filters live in the URL.
 */
import { usableDate } from '@/lib/dateEntry';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileClock, ShieldAlert } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { Button, Callout, DataTable, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Panel, Tabs, UrlDateFilter } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel } from '@/features/platform/errors';
import type { PlatformAuditRow } from '@/features/platform/schemas';
import { DiffTable, ErrorState, ExportButton, LoadingState, Pager, TenantPicker, usePaged, useTenantNames, useUrlPage, useUrlText } from '@/features/platform/ui';

/** Human label of an audit action ("platform.tenant.status_changed" → "Tenant status changed"), the code kept as a tooltip. */
export function auditActionLabel(action: string): string {
  return codeLabel('p.auditAction', action.replace(/^platform\./, ''));
}

/** True when the date range is the wrong way round (the query is not sent). */
export function badRange(from: string, to: string): boolean {
  return Boolean(from && to && from > to);
}

type Tab = 'audit' | 'security';

export default function AuditPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'security' ? 'security' : 'audit';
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
  const reset = () => setParams(tab === 'audit' ? {} : { tab }, { replace: true });
  return (
    <>
      <PageHeader title={t('sa.audit.title')} icon={FileClock} description={t('sa.audit.description')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParams(k === 'audit' ? {} : { tab: k }, { replace: true })}
        items={[
          { key: 'audit', label: t('sa.audit.tab.audit'), icon: FileClock },
          { key: 'security', label: t('sa.audit.tab.security'), icon: ShieldAlert },
        ]}
      />
      {tab === 'audit' ? <AuditLog get={get} set={set} reset={reset} /> : <SecurityEvents get={get} set={set} reset={reset} />}
    </>
  );
}

interface FilterProps {
  get: (k: string) => string;
  set: (k: string, v: string) => void;
  reset: () => void;
}

function DateRange({ get, set }: Pick<FilterProps, 'get' | 'set'>) {
  const from = usableDate(get('from'));
  const to = usableDate(get('to'));
  const bad = badRange(from, to);
  return (
    <>
      <Field label={t('p.from')}>
        <UrlDateFilter inputSize="sm" value={from} max={to || undefined} onChange={(v) => set('from', v)} />
      </Field>
      <Field label={t('p.to')} error={bad ? t('v.dateOrder') : null}>
        <UrlDateFilter inputSize="sm" value={to} min={from || undefined} onChange={(v) => set('to', v)} />
      </Field>
    </>
  );
}

/** The API takes calendar days (`IsoDate`, inclusive) — sent as picked. */
const day = (d: string) => d || undefined;

function AuditLog({ get, set, reset }: FilterProps) {
  const [action, setAction, a] = useUrlText('action');
  const [entity, setEntity, e] = useUrlText('entity');
  const tenantId = get('tenant');
  const from = usableDate(get('from'));
  const to = usableDate(get('to'));
  const bad = badRange(from, to);
  const filters = { action: a || undefined, entity: e || undefined, tenantId: tenantId || undefined, from: day(from), to: day(to) };
  const rows = usePaged(bad ? null : (page) => platformApi.auditLogs({ ...filters, page }), [a, e, tenantId, from, to], useUrlPage());
  const names = useTenantNames();
  const orgName = (id: string | null) => (id ? (names.get(id) ?? id) : t('sa.audit.platformWide'));
  const [open, setOpen] = useState<PlatformAuditRow | null>(null);
  return (
    <Panel bodyClassName="p-0" footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="p-0" /> : undefined}>
      <FilterBar
        className="border-b border-line px-4 py-3"
        right={
          <span className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAction('');
                setEntity('');
                reset();
              }}
            >
              {t('p.clearFilters')}
            </Button>
            {!bad && <ExportButton testId="audit-export" fileName={`audit-log-${from || 'all'}.csv`} onExport={() => platformApi.exportAudit(filters)} />}
          </span>
        }
      >
        <Field label={t('sa.audit.action')}>
          <Input inputSize="sm" value={action} placeholder="platform.tenant." data-testid="audit-action" onChange={(ev) => setAction(ev.target.value)} />
        </Field>
        <Field label={t('sa.audit.entity')}>
          <Input inputSize="sm" value={entity} onChange={(ev) => setEntity(ev.target.value)} />
        </Field>
        <Field label={t('p.col.org')}>
          <TenantPicker allowAll value={tenantId} onChange={(v) => set('tenant', v)} className="w-56" />
        </Field>
        <DateRange get={get} set={set} />
      </FilterBar>
      {bad ? (
        <Callout tone="warning" className="m-4">
          {t('v.dateOrder')}
        </Callout>
      ) : rows.error ? (
        <ErrorState error={rows.error} onRetry={rows.reload} />
      ) : !rows.data ? (
        <LoadingState />
      ) : rows.data.rows.length === 0 ? (
        <EmptyState icon={FileClock} title={t('sa.audit.none')} compact />
      ) : (
        <DataTable
          rows={rows.data.rows}
          rowKey={(r) => r.id}
          dense
          pageSize={100}
          onRowClick={setOpen}
          rowLabel={(r) => t('sa.audit.open', { action: auditActionLabel(r.action) })}
          columns={[
            { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
            {
              key: 'action',
              header: t('sa.audit.action'),
              cell: (r) => (
                <span title={r.action} data-testid="audit-row-action" data-action={r.action}>
                  {auditActionLabel(r.action)}
                </span>
              ),
              sortable: false,
            },
            { key: 'org', header: t('p.col.org'), cell: (r) => orgName(r.tenantId), sortable: false, hideBelow: 'md' },
            { key: 'entity', header: t('sa.audit.entity'), cell: (r) => codeLabel('p.entity', r.entity), sortable: false, hideBelow: 'lg' },
            { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? t('sa.audit.system'), sortable: false },
            { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false, hideBelow: 'lg' },
          ]}
        />
      )}
      {open && (
        <Drawer open onClose={() => setOpen(null)} width="lg" title={auditActionLabel(open.action)} description={`${open.action} · ${fmtDateTime(open.createdAt)}`}>
          <KeyValue
            items={[
              { label: t('p.col.actor'), value: open.actorName ?? t('sa.audit.system') },
              { label: t('sa.audit.entity'), value: `${open.entity}${open.entityId ? ` · ${open.entityId}` : ''}` },
              { label: t('p.col.org'), value: orgName(open.tenantId) },
              { label: t('sa.audit.ip'), value: open.ip ?? '—' },
              { label: t('sa.audit.request'), value: open.requestId ?? '—' },
              { label: t('p.col.reason'), value: open.reason ?? '—', full: true },
            ]}
          />
          <h3 className="mt-4 mb-2 text-[13px] font-semibold">{t('sa.audit.changes')}</h3>
          <DiffTable before={open.before} after={open.after} beforeLabel={t('sa.audit.before')} afterLabel={t('sa.audit.after')} />
          {open.metadata !== null && open.metadata !== undefined && <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(open.metadata, null, 2)}</pre>}
        </Drawer>
      )}
    </Panel>
  );
}

function SecurityEvents({ get, set, reset }: FilterProps) {
  const [type, setType, ty] = useUrlText('type');
  const from = usableDate(get('from'));
  const to = usableDate(get('to'));
  const bad = badRange(from, to);
  const rows = usePaged(bad ? null : (page) => platformApi.securityEvents({ type: ty || undefined, from: day(from), to: day(to), page }), [ty, from, to], useUrlPage());
  return (
    <Panel bodyClassName="p-0" footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="p-0" /> : undefined}>
      <FilterBar
        className="border-b border-line px-4 py-3"
        right={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setType('');
              reset();
            }}
          >
            {t('p.clearFilters')}
          </Button>
        }
      >
        <Field label={t('sa.audit.eventType')}>
          <Input inputSize="sm" value={type} onChange={(ev) => setType(ev.target.value)} />
        </Field>
        <DateRange get={get} set={set} />
      </FilterBar>
      {bad ? (
        <Callout tone="warning" className="m-4">
          {t('v.dateOrder')}
        </Callout>
      ) : rows.error ? (
        <ErrorState error={rows.error} onRetry={rows.reload} />
      ) : !rows.data ? (
        <LoadingState />
      ) : rows.data.rows.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={t('sa.audit.noEvents')} compact />
      ) : (
        <DataTable
          rows={rows.data.rows}
          rowKey={(r) => r.id}
          dense
          pageSize={100}
          columns={[
            { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
            { key: 'type', header: t('sa.audit.eventType'), cell: (r) => <span title={r.type}>{codeLabel('p.securityEvent', r.type)}</span>, sortable: false },
            { key: 'user', header: t('sa.audit.user'), cell: (r) => r.platformUserName ?? '—', sortable: false },
            { key: 'ip', header: t('sa.audit.ip'), cell: (r) => r.ip ?? '—', sortable: false, hideBelow: 'md' },
            { key: 'meta', header: t('sa.audit.details'), cell: (r) => (r.metadata ? <code className="text-xs break-all">{JSON.stringify(r.metadata)}</code> : '—'), sortable: false, hideBelow: 'lg' },
          ]}
        />
      )}
    </Panel>
  );
}
