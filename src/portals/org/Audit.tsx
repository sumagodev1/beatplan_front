import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Download, Lock, ScrollText } from 'lucide-react';
import type { AuditEntry } from '@/types';
import { useTenant, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { usePlatform } from '@/store/platform';
import { addDays, fmtDateTime, localDateOf, relativeTime, todayISO } from '@/lib/time';
import { downloadText, toCsv, uniq } from '@/lib/utils';
import { Badge, Button, Callout, DataTable, Drawer, FilterBar, Input, KeyValue, PageHeader, Panel, SearchInput, Select, type Column } from '@/components/ui';
import { PersonCell } from '@/components/domain/Common';
import { JsonDiff, diffRows } from '@/features/org-admin/JsonDiff';

const ACTOR_TONE = { PLATFORM: 'violet', TENANT_USER: 'blue', SYSTEM: 'neutral', API_KEY: 'teal' } as const;
const ACTOR_LABEL = { PLATFORM: 'Sumago platform', TENANT_USER: 'User', SYSTEM: 'System', API_KEY: 'API key' } as const;

export default function AuditPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const retentionYears = usePlatform((s) => s.settings.retention.auditLogYears);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [actor, setActor] = useState('');
  const [module, setModule] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState(addDays(todayISO(), -30));
  const [to, setTo] = useState(todayISO());

  const modules = useMemo(() => uniq(ws.audit.map((a) => a.module)).sort(), [ws.audit]);
  const actions = useMemo(() => uniq(ws.audit.filter((a) => !module || a.module === module).map((a) => a.action)).sort(), [ws.audit, module]);
  const actors = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of ws.audit) m.set(a.actorId, a.actorName);
    return Array.from(m.entries()).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [ws.audit]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return ws.audit.filter((a) => {
      const day = localDateOf(a.at);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (actor && a.actorId !== actor) return false;
      if (module && a.module !== module) return false;
      if (action && a.action !== action) return false;
      if (needle && ![a.target, a.action, a.actorName, a.module, a.reason ?? '', a.deviceId, a.ip].some((s) => s.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [ws.audit, q, actor, module, action, from, to]);

  const openId = params.get('id');
  const current = openId ? ws.audit.find((a) => a.id === openId) : undefined;
  const open = (id: string | null) => {
    if (id) params.set('id', id);
    else params.delete('id');
    setParams(params, { replace: true });
  };

  const exportCsv = () => {
    const csv = toCsv(
      rows.map((a) => ({ at: a.at, actor: a.actorName, actorType: a.actorType, action: a.action, module: a.module, target: a.target, device: a.deviceId, ip: a.ip, reason: a.reason ?? '', before: a.before === undefined ? '' : JSON.stringify(a.before), after: a.after === undefined ? '' : JSON.stringify(a.after) })),
    );
    downloadText(`audit_${tenant.code}_${from}_${to}.csv`, csv, 'text/csv');
    // Exporting the audit trail is itself an audited action.
    mutateWs(() => undefined, { audit: { module: 'Audit', action: 'audit.exported', target: `${rows.length} entries (${from} → ${to})` }, quiet: true });
  };

  const columns: Column<AuditEntry>[] = [
    { key: 'at', header: 'When', cell: (a) => <span className="whitespace-nowrap text-ink-2" title={a.at}>{fmtDateTime(a.at)}</span>, sortValue: (a) => a.at, width: '150px' },
    { key: 'actor', header: 'Actor', cell: (a) => <PersonCell name={a.actorName} sub={<Badge tone={ACTOR_TONE[a.actorType]}>{ACTOR_LABEL[a.actorType]}</Badge>} />, sortValue: (a) => a.actorName },
    { key: 'action', header: 'Action', cell: (a) => <span className="font-mono text-xs text-ink">{a.action}</span>, sortValue: (a) => a.action },
    { key: 'module', header: 'Module', cell: (a) => <Badge>{a.module}</Badge>, hideBelow: 'md', sortValue: (a) => a.module },
    { key: 'target', header: 'Target', cell: (a) => <span className="line-clamp-2 max-w-[260px] text-[13px]">{a.target}</span>, sortValue: (a) => a.target },
    { key: 'changes', header: 'Changes', sortable: false, hideBelow: 'lg', cell: (a) => { const n = diffRows(a.before, a.after).filter((r) => r.kind !== 'same').length; return n ? <span className="text-xs text-ink-2">{n} field{n === 1 ? '' : 's'}</span> : <span className="text-ink-4">—</span>; } },
    { key: 'device', header: 'Device · IP', cell: (a) => <span className="text-xs text-ink-3"><span className="font-mono">{a.deviceId}</span><br />{a.ip}</span>, hideBelow: 'xl', sortValue: (a) => a.deviceId },
  ];

  const filtersActive = Boolean(q || actor || module || action);

  return (
    <>
      <PageHeader
        title="Audit logs"
        icon={ScrollText}
        description="Immutable record of who did what, when, from which device — with before/after values."
        actions={
          <Button icon={Download} onClick={exportCsv} disabled={rows.length === 0}>
            Export CSV
          </Button>
        }
      />
      <Callout tone="neutral" icon={Lock} className="mb-4" title="Append-only">
        Entries cannot be edited or deleted by anyone, including Org Admins and Sumago staff. Exports and support-access sessions are themselves logged. Retention: {retentionYears} years (platform setting).
      </Callout>
      <Panel
        title={
          <span className="flex items-center gap-2">
            {rows.length} entr{rows.length === 1 ? 'y' : 'ies'}
            {filtersActive && (
              <button
                type="button"
                className="text-xs font-normal text-brand-700 hover:underline"
                onClick={() => {
                  setQ('');
                  setActor('');
                  setModule('');
                  setAction('');
                }}
              >
                Clear filters
              </button>
            )}
          </span>
        }
        actions={
          <FilterBar>
            <SearchInput value={q} onChange={setQ} placeholder="Target, action, device, IP…" className="w-full sm:w-56" />
            <Select selectSize="sm" value={actor} onChange={setActor} placeholder="Any actor" options={actors} className="w-40" />
            <Select
              selectSize="sm"
              value={module}
              onChange={(m) => {
                setModule(m);
                setAction('');
              }}
              placeholder="Any module"
              options={modules}
              className="w-36"
            />
            <Select selectSize="sm" value={action} onChange={setAction} placeholder="Any action" options={actions} className="w-44" />
            <div className="flex items-center gap-1">
              <Input inputSize="sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="w-36" />
              <span className="text-ink-4">–</span>
              <Input inputSize="sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="w-36" />
            </div>
          </FilterBar>
        }
      >
        <DataTable rows={rows} columns={columns} rowKey={(a) => a.id} onRowClick={(a) => open(a.id)} initialSort={{ key: 'at', dir: 'desc' }} pageSize={20} emptyTitle="No audit entries in this range" emptyDescription="Widen the date range or clear filters." />
      </Panel>

      <Drawer open={Boolean(current)} onClose={() => open(null)} width="lg" title={current ? <span className="font-mono text-[15px]">{current.action}</span> : ''} description={current ? `${current.module} · ${fmtDateTime(current.at)} (${relativeTime(current.at)})` : undefined}>
        {current && (
          <div className="space-y-5">
            <KeyValue
              cols={2}
              items={[
                { label: 'Actor', value: `${current.actorName} (${ACTOR_LABEL[current.actorType]})` },
                { label: 'Actor id', value: <span className="font-mono text-xs">{current.actorId}</span> },
                { label: 'Target', value: current.target, full: true },
                { label: 'Device', value: <span className="font-mono text-xs">{current.deviceId}</span> },
                { label: 'IP address', value: <span className="font-mono text-xs">{current.ip}</span> },
                { label: 'Timestamp (UTC)', value: <span className="font-mono text-xs">{current.at}</span> },
                { label: 'Entry id', value: <span className="font-mono text-xs">{current.id}</span> },
                ...(current.reason ? [{ label: 'Reason', value: current.reason, full: true }] : []),
              ]}
            />
            <div>
              <h4 className="mb-2 text-[13px] font-semibold">Before / after</h4>
              <JsonDiff before={current.before} after={current.after} />
            </div>
            <p className="flex items-center gap-1.5 text-xs text-ink-3">
              <Lock size={12} /> Read-only — this record cannot be modified.
            </p>
          </div>
        )}
      </Drawer>
    </>
  );
}
