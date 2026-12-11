import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Download, FileClock, Lock, X } from 'lucide-react';
import type { AuditEntry } from '@/types';
import { cn, downloadText, toCsv } from '@/lib/utils';
import { addDays, fmtDateTime, relativeTime, todayISO } from '@/lib/time';
import { humanize } from '@/lib/format';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { getWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, Drawer, Field, Input, KeyValue, PageHeader, Panel, SearchInput, Select, Switch, type Column } from '@/components/ui';

type Row = AuditEntry & { source: 'PLATFORM' | 'TENANT' };

const ACTOR_TONE = { PLATFORM: 'blue', TENANT_USER: 'neutral', SYSTEM: 'violet', API_KEY: 'amber' } as const;

/** Flatten nested before/after objects into dotted paths for a line-by-line diff. */
function flatten(v: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (v === null || v === undefined) {
    if (prefix) out[prefix] = v === null ? 'null' : '';
    return out;
  }
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x !== 'object' || x === null)) out[prefix || '(value)'] = v.join(', ');
    else v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out));
    return out;
  }
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.length === 0 && prefix) out[prefix] = '{}';
    entries.forEach(([k, x]) => flatten(x, prefix ? `${prefix}.${k}` : k, out));
    return out;
  }
  out[prefix || '(value)'] = String(v);
  return out;
}

const RANGES = [
  { key: '1', label: '24 h' },
  { key: '7', label: '7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
];

export default function AuditPage() {
  const platformAudit = usePlatform((s) => s.audit);
  const tenants = usePlatform((s) => s.tenants);
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState('');
  const [actor, setActor] = useState('');
  const [moduleF, setModuleF] = useState('');
  const [actorType, setActorType] = useState('');
  const tenantId = sp.get('tenant') ?? '';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [withTenant, setWithTenant] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);

  const setTenant = (v: string) =>
    setSp(
      (p) => {
        if (v) p.set('tenant', v);
        else p.delete('tenant');
        return p;
      },
      { replace: true },
    );

  const tenantName = useMemo(() => new Map(tenants.map((t) => [t.id, t.name])), [tenants]);

  const rows: Row[] = useMemo(() => {
    const base: Row[] = platformAudit.map((e) => ({ ...e, source: 'PLATFORM' }));
    if (withTenant && tenantId) {
      const ws = getWs(tenantId);
      base.push(...ws.audit.map((e) => ({ ...e, tenantId: e.tenantId ?? tenantId, source: 'TENANT' as const })));
    }
    return base;
  }, [platformAudit, withTenant, tenantId]);

  const actors = useMemo(() => [...new Set(rows.map((r) => r.actorName))].sort(), [rows]);
  const modules = useMemo(() => [...new Set(rows.map((r) => r.module))].sort(), [rows]);

  const filtered = rows.filter(
    (r) =>
      (!actor || r.actorName === actor) &&
      (!moduleF || r.module === moduleF) &&
      (!actorType || r.actorType === actorType) &&
      (!tenantId || r.tenantId === tenantId) &&
      (!from || r.at.slice(0, 10) >= from) &&
      (!to || r.at.slice(0, 10) <= to) &&
      (!q || `${r.action} ${r.target} ${r.reason ?? ''} ${r.ip} ${r.deviceId}`.toLowerCase().includes(q.toLowerCase())),
  );

  const anyFilter = Boolean(q || actor || moduleF || actorType || tenantId || from || to);
  const clear = () => {
    setQ('');
    setActor('');
    setModuleF('');
    setActorType('');
    setFrom('');
    setTo('');
    setTenant('');
    setWithTenant(false);
  };

  const exportCsv = () => {
    if (filtered.length === 0) return toast.info('Nothing to export');
    const csv = toCsv(
      filtered.map((r) => ({
        id: r.id,
        at: r.at,
        actor: r.actorName,
        actorType: r.actorType,
        tenant: r.tenantId ? (tenantName.get(r.tenantId) ?? r.tenantId) : 'Platform',
        source: r.source,
        module: r.module,
        action: r.action,
        target: r.target,
        before: r.before === undefined ? '' : JSON.stringify(r.before),
        after: r.after === undefined ? '' : JSON.stringify(r.after),
        reason: r.reason ?? '',
        ip: r.ip,
        device: r.deviceId,
      })),
    );
    downloadText(`platform-audit-${todayISO()}.csv`, csv, 'text/csv');
    // Exporting the trail is itself an audited action.
    mutatePlatform(() => {}, { module: 'Audit', action: 'audit.exported', target: `${filtered.length} entries`, after: { format: 'CSV', filters: { actor: actor || null, module: moduleF || null, tenant: tenantId || null, from: from || null, to: to || null, search: q || null } } });
    toast.success(`Exported ${filtered.length} entries`);
  };

  const columns: Column<Row>[] = [
    { key: 'at', header: 'When', sortValue: (r) => r.at, cell: (r) => <div className="whitespace-nowrap"><div>{fmtDateTime(r.at)}</div><div className="text-xs text-ink-3">{relativeTime(r.at)}</div></div> },
    {
      key: 'actor',
      header: 'Actor',
      sortValue: (r) => r.actorName,
      cell: (r) => (
        <div className="min-w-0">
          <div className="truncate">{r.actorName}</div>
          <Badge tone={ACTOR_TONE[r.actorType]}>{humanize(r.actorType)}</Badge>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      sortValue: (r) => r.action,
      cell: (r) => (
        <div className="min-w-0">
          <div className="font-mono text-xs">{r.action}</div>
          <div className="truncate text-ink-2">{r.target}</div>
        </div>
      ),
    },
    { key: 'module', header: 'Module', cell: (r) => <span className="whitespace-nowrap">{r.module}</span>, hideBelow: 'md' },
    {
      key: 'tenant',
      header: 'Tenant',
      sortValue: (r) => (r.tenantId ? (tenantName.get(r.tenantId) ?? r.tenantId) : ''),
      cell: (r) => (r.tenantId ? <span className="whitespace-nowrap">{tenantName.get(r.tenantId) ?? r.tenantId}</span> : <span className="text-ink-3">Platform</span>),
      hideBelow: 'lg',
    },
    { key: 'device', header: 'IP / device', sortable: false, cell: (r) => <div className="font-mono text-[11px] text-ink-3"><div>{r.ip}</div><div>{r.deviceId}</div></div>, hideBelow: 'xl' },
    { key: 'diff', header: 'Change', sortable: false, cell: (r) => (r.before !== undefined || r.after !== undefined ? <Badge tone="sky">diff</Badge> : r.reason ? <Badge tone="neutral">reason</Badge> : null), hideBelow: 'sm' },
  ];

  return (
    <>
      <PageHeader
        title="Global audit logs"
        icon={FileClock}
        description="Every platform-level action — tenant lifecycle, quotas, plans, blueprints, branding, settings and support access."
        actions={
          <Button icon={Download} onClick={exportCsv}>
            Export CSV
          </Button>
        }
      />
      <Callout tone="neutral" icon={Lock} className="mb-4" title="Immutable, append-only">
        Entries cannot be edited or deleted from any portal. Each records actor, timestamp, IP, device and before/after values; exports are themselves audited.
      </Callout>
      <Panel
        title={`${filtered.length} of ${rows.length} entries`}
        actions={
          anyFilter ? (
            <Button size="sm" variant="ghost" icon={X} onClick={clear}>
              Clear filters
            </Button>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 gap-2 border-b border-line px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchInput value={q} onChange={setQ} placeholder="Action, target, IP, device" />
          <Select value={actor} onChange={setActor} options={[{ value: '', label: 'All actors' }, ...actors]} />
          <Select value={moduleF} onChange={setModuleF} options={[{ value: '', label: 'All modules' }, ...modules]} />
          <Select
            value={actorType}
            onChange={setActorType}
            options={[
              { value: '', label: 'All actor types' },
              { value: 'PLATFORM', label: 'Platform user' },
              { value: 'TENANT_USER', label: 'Tenant user' },
              { value: 'SYSTEM', label: 'System' },
              { value: 'API_KEY', label: 'API key' },
            ]}
          />
          <Select value={tenantId} onChange={(v) => (setTenant(v), v || setWithTenant(false))} options={[{ value: '', label: 'All tenants & platform' }, ...tenants.map((t) => ({ value: t.id, label: t.name }))]} />
          <Field>
            <div className="flex items-center gap-1.5">
              <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
              <span className="text-ink-3">–</span>
              <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-1">
            {RANGES.map((r) => {
              const f = addDays(todayISO(), -Number(r.key));
              const active = from === f && !to;
              return (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => {
                    setFrom(active ? '' : f);
                    setTo('');
                  }}
                  className={cn('rounded-md px-2 py-1 text-xs ring-1 ring-inset', active ? 'bg-brand-50 text-brand-700 ring-brand-200' : 'text-ink-2 ring-line hover:bg-slate-50')}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center">
            <Switch size="sm" checked={withTenant} disabled={!tenantId} onChange={setWithTenant} label="Include tenant's own audit trail" description={tenantId ? undefined : 'Select a tenant first'} />
          </div>
        </div>
        <DataTable rows={filtered} columns={columns} rowKey={(r) => `${r.source}:${r.id}`} onRowClick={setOpen} initialSort={{ key: 'at', dir: 'desc' }} pageSize={20} emptyTitle="No audit entries match" />
      </Panel>
      <AuditDrawer entry={open} tenantName={open?.tenantId ? tenantName.get(open.tenantId) : undefined} onClose={() => setOpen(null)} />
    </>
  );
}

function AuditDrawer({ entry, tenantName, onClose }: { entry: Row | null; tenantName?: string; onClose: () => void }) {
  const diff = useMemo(() => {
    if (!entry) return [];
    const b = flatten(entry.before);
    const a = flatten(entry.after);
    return [...new Set([...Object.keys(b), ...Object.keys(a)])].map((k) => ({ key: k, before: b[k], after: a[k], changed: b[k] !== a[k] }));
  }, [entry]);
  return (
    <Drawer open={Boolean(entry)} onClose={onClose} title={entry?.action ?? ''} description={entry ? `${entry.target} · ${fmtDateTime(entry.at)}` : undefined} width="lg">
      {entry && (
        <div className="space-y-5">
          <KeyValue
            items={[
              { label: 'Actor', value: `${entry.actorName} (${humanize(entry.actorType)})` },
              { label: 'Actor id', value: <span className="font-mono text-xs">{entry.actorId}</span> },
              { label: 'Module', value: entry.module },
              { label: 'Tenant', value: entry.tenantId ? <Link className="text-brand-700 hover:underline" to={`/sa/tenants/${entry.tenantId}`}>{tenantName ?? entry.tenantId}</Link> : 'Platform' },
              { label: 'IP address', value: <span className="font-mono text-xs">{entry.ip}</span> },
              { label: 'Device', value: <span className="font-mono text-xs">{entry.deviceId}</span> },
              { label: 'Timestamp (UTC)', value: <span className="font-mono text-xs">{entry.at}</span> },
              { label: 'Entry id', value: <span className="font-mono text-xs">{entry.id}</span> },
              ...(entry.reason ? [{ label: 'Reason', value: entry.reason, full: true }] : []),
            ]}
          />
          <div>
            <div className="mb-2 text-[13px] font-semibold">Before / after</div>
            {diff.length === 0 ? (
              <p className="text-[13px] text-ink-3">No field-level values recorded for this action.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[440px] text-[13px]">
                  <thead className="bg-slate-50 text-left text-xs text-ink-3">
                    <tr>
                      <th className="px-3 py-2 font-medium">Field</th>
                      <th className="px-3 py-2 font-medium">Before</th>
                      <th className="px-3 py-2 font-medium">After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {diff.map((r) => (
                      <tr key={r.key}>
                        <td className="px-3 py-1.5 align-top font-mono text-xs text-ink-2">{r.key}</td>
                        <td className={cn('px-3 py-1.5 align-top break-all', r.changed && r.before !== undefined && 'bg-red-50 text-red-800')}>{r.before ?? <span className="text-ink-4">—</span>}</td>
                        <td className={cn('px-3 py-1.5 align-top break-all', r.changed && r.after !== undefined && 'bg-emerald-50 text-emerald-800')}>{r.after ?? <span className="text-ink-4">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-ink-3">
            <Lock size={12} /> Read-only record — there is no edit or delete action for audit entries.
          </p>
        </div>
      )}
    </Drawer>
  );
}
