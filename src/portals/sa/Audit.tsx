/**
 * Super Admin → platform audit log and security events (J.2 SA-12, PHASE3_CONTRACT §6). Server-side filters
 * (action prefix, entity, organization, date range / event type) and pagination; filters live in the URL.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileClock, ShieldAlert } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { Button, DataTable, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Panel, Tabs } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import type { PlatformAuditRow } from '@/features/platform/schemas';
import { DiffTable, ErrorState, LoadingState, Pager, TenantPicker, useDebounced, usePaged } from '@/features/platform/ui';

type Tab = 'audit' | 'security';

export default function AuditPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'security' ? 'security' : 'audit';
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => {
    if (v) params.set(k, v);
    else params.delete(k);
    setParams(params, { replace: true });
  };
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
  return (
    <>
      <Field label={t('p.from')}>
        <Input type="date" inputSize="sm" value={get('from')} onChange={(e) => set('from', e.target.value)} />
      </Field>
      <Field label={t('p.to')}>
        <Input type="date" inputSize="sm" value={get('to')} onChange={(e) => set('to', e.target.value)} />
      </Field>
    </>
  );
}

/** Day bounds → ISO instants for the API (inclusive `to`). */
const dayStart = (d: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined);
const dayEnd = (d: string) => (d ? new Date(`${d}T23:59:59.999`).toISOString() : undefined);

function AuditLog({ get, set, reset }: FilterProps) {
  const [action, setAction] = useState(get('action'));
  const [entity, setEntity] = useState(get('entity'));
  const a = useDebounced(action.trim(), 300);
  const e = useDebounced(entity.trim(), 300);
  const tenantId = get('tenant');
  const from = get('from');
  const to = get('to');
  const rows = usePaged((page) => platformApi.auditLogs({ action: a || undefined, entity: e || undefined, tenantId: tenantId || undefined, from: dayStart(from), to: dayEnd(to), page }), [a, e, tenantId, from, to]);
  const [open, setOpen] = useState<PlatformAuditRow | null>(null);
  return (
    <Panel bodyClassName="p-0" footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="p-0" /> : undefined}>
      <FilterBar
        className="border-b border-line px-4 py-3"
        right={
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
      {rows.error ? (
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
          rowLabel={(r) => t('sa.audit.open', { action: r.action })}
          columns={[
            { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
            { key: 'action', header: t('sa.audit.action'), cell: (r) => <span className="font-mono text-xs" data-testid="audit-row-action">{r.action}</span>, sortable: false },
            { key: 'entity', header: t('sa.audit.entity'), cell: (r) => r.entity, sortable: false, hideBelow: 'md' },
            { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? t('sa.audit.system'), sortable: false },
            { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false, hideBelow: 'lg' },
          ]}
        />
      )}
      {open && (
        <Drawer open onClose={() => setOpen(null)} width="lg" title={open.action} description={fmtDateTime(open.createdAt)}>
          <KeyValue
            items={[
              { label: t('p.col.actor'), value: open.actorName ?? t('sa.audit.system') },
              { label: t('sa.audit.entity'), value: `${open.entity}${open.entityId ? ` · ${open.entityId}` : ''}` },
              { label: t('p.col.org'), value: open.tenantId ?? '—' },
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
  const [type, setType] = useState(get('type'));
  const ty = useDebounced(type.trim(), 300);
  const from = get('from');
  const to = get('to');
  const rows = usePaged((page) => platformApi.securityEvents({ type: ty || undefined, from: dayStart(from), to: dayEnd(to), page }), [ty, from, to]);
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
      {rows.error ? (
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
            { key: 'type', header: t('sa.audit.eventType'), cell: (r) => <span className="font-mono text-xs">{r.type}</span>, sortable: false },
            { key: 'user', header: t('sa.audit.user'), cell: (r) => r.platformUserName ?? '—', sortable: false },
            { key: 'ip', header: t('sa.audit.ip'), cell: (r) => r.ip ?? '—', sortable: false, hideBelow: 'md' },
            { key: 'meta', header: t('sa.audit.details'), cell: (r) => (r.metadata ? <code className="text-xs break-all">{JSON.stringify(r.metadata)}</code> : '—'), sortable: false, hideBelow: 'lg' },
          ]}
        />
      )}
    </Panel>
  );
}
