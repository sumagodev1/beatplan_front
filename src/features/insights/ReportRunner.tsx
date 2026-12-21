import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { CalendarClock, Columns3, Download, FileSpreadsheet, FileText, FileType2, Info, Layers, SlidersHorizontal, Wand2 } from 'lucide-react';
import type { ReportDef } from '@/data/reports';
import { REPORT_TITLE_NOTE } from '@/data/reports';
import { computeKpis } from '@/lib/kpi';
import { descendantsOf, treeNodes, levelNoOf } from '@/lib/hierarchy';
import { fmtMoneyCompact } from '@/lib/format';
import { statusLabel } from '@/lib/status';
import { nowISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { BarChartX, ChartCard, DonutChart, LineChartX } from '@/components/charts';
import {
  Badge, Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, InfoTip, Input, Menu, PageHeader, Panel, Popover, SearchInput, Select, SimulatedBadge, StatCard,
} from '@/components/ui';
import { buildRows, datasetMeta, type ColumnDef, type Row } from './datasets';
import { DECORATED_COLUMNS, PRESETS, decorateRows, reportDatasetKey, type ChartSpec } from './presets';
import { rangeState, rangeText, toRange, type RangeState } from './range';
import { RangePicker } from './RangePicker';
import { tableColumns } from './cells';
import { runExport, type ExportFormat } from './export';

const FULL_RANGE = { from: '2000-01-01', to: '2999-12-31' };

export interface ReportRunnerProps {
  report: ReportDef;
  /** Employees the viewer may see (null = whole organization). */
  scopeIds: Set<string> | null;
  portal: 'ORG' | 'MANAGER';
  /** Render the page header (title, actions). */
  header?: boolean;
  breadcrumbs?: { label: ReactNode; to?: string }[];
}

export function ReportRunner({ report, scopeIds, portal, header = true, breadcrumbs }: ReportRunnerProps) {
  const ws = useWorkspace();
  const tenant = useTenant();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const preset = PRESETS[report.id];
  const dsKey = reportDatasetKey(report);
  const meta = useMemo(() => datasetMeta(ws, dsKey, term), [ws, dsKey, term]);

  const [range, setRange] = useState<RangeState>(() => (preset.defaultRange === 'custom' ? rangeState('30d') : rangeState(preset.defaultRange)));
  const [employee, setEmployee] = useState('');
  const [territory, setTerritory] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [hidden, setHidden] = useState<string[]>([]);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const effRange = preset.snapshot ? FULL_RANGE : toRange(range);
  const kpiRange = toRange(range);

  const scopeEmployees = useMemo(
    () => ws.employees.filter((e) => e.status !== 'INVITED' && (!scopeIds || scopeIds.has(e.id))).sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [ws.employees, scopeIds],
  );

  const terrOptions = useMemo(() => {
    const nodes = treeNodes(ws, 'TERRITORY').filter((n) => levelNoOf(ws, n.levelId) <= 3);
    const byParent = new Map<string | null, typeof nodes>();
    for (const n of nodes) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n]);
    const out: { value: string; label: string }[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const n of (byParent.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
        out.push({ value: n.id, label: `${' '.repeat(depth)}${n.name}` });
        walk(n.id, depth + 1);
      }
    };
    const ids = new Set(nodes.map((n) => n.id));
    for (const root of nodes.filter((n) => !n.parentId || !ids.has(n.parentId))) {
      out.push({ value: root.id, label: root.name });
      walk(root.id, 1);
    }
    return out;
  }, [ws]);

  const terrSet = useMemo(() => (territory ? new Set(descendantsOf(ws, territory, true).map((n) => n.id)) : null), [ws, territory]);

  /** Employee set after the employee / territory filters (drives the KPI tiles). */
  const empSet = useMemo(() => {
    let s: Set<string> | null = scopeIds;
    if (employee) s = new Set([employee]);
    if (terrSet) {
      const base = s ? [...s] : ws.employees.map((e) => e.id);
      s = new Set(base.filter((id) => ws.employees.find((e) => e.id === id)?.territoryNodeIds.some((t) => terrSet.has(t))));
    }
    return s;
  }, [scopeIds, employee, terrSet, ws.employees]);

  const baseRows = useMemo(() => {
    if (!meta) return [];
    let rows = buildRows(ws, dsKey, { range: effRange, employeeIds: employee ? new Set([employee]) : scopeIds, term });
    rows = decorateRows(report, rows, ws);
    if (terrSet) rows = rows.filter((r) => (r._terr ?? []).some((t) => terrSet.has(t)));
    if (preset.rowFilter) rows = rows.filter(preset.rowFilter);
    return rows;
  }, [ws, dsKey, meta, effRange.from, effRange.to, employee, scopeIds, terrSet, report, preset, term]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusOptions = useMemo(() => {
    if (!preset.statusKey) return [];
    return [...new Set(baseRows.map((r) => String(r[preset.statusKey!] ?? '')).filter(Boolean))].sort();
  }, [baseRows, preset.statusKey]);

  const rows = useMemo(() => (status && preset.statusKey ? baseRows.filter((r) => String(r[preset.statusKey!]) === status) : baseRows), [baseRows, status, preset.statusKey]);

  const kpi = useMemo(() => computeKpis(ws, { employeeIds: empSet }, kpiRange), [ws, empSet, kpiRange.from, kpiRange.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const ctx = { ws, range: kpiRange, kpi, term, currency: tenant.currency, employeeIds: empSet };

  const allColumns: ColumnDef[] = useMemo(() => {
    if (preset.view) return preset.view.columns;
    if (!meta) return [];
    const extra = DECORATED_COLUMNS[report.id] ?? [];
    const pool = [...meta.columns, ...extra];
    const wanted = preset.columns.length ? preset.columns : meta.defaultColumns;
    const picked = wanted.map((k) => pool.find((c) => c.key === k)).filter((c): c is ColumnDef => !!c);
    return picked.length ? picked : meta.columns.slice(0, 8);
  }, [preset, meta, report.id]);

  const tableRows: Row[] = useMemo(() => {
    const out = preset.view ? preset.view.build(rows, ctx) : rows;
    if (!q.trim()) return out;
    const s = q.toLowerCase();
    return out.filter((r) => allColumns.some((col) => String(r[col.key] ?? '').toLowerCase().includes(s)));
  }, [rows, preset, q, allColumns, kpi]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleColumns = allColumns.filter((c) => !hidden.includes(c.key));
  const tiles = useMemo(() => preset.tiles(rows, ctx), [rows, kpi]); // eslint-disable-line react-hooks/exhaustive-deps
  const chart = useMemo(() => (preset.chart ? preset.chart(rows, ctx) : null), [rows, kpi]); // eslint-disable-line react-hooks/exhaustive-deps

  const inBlueprint = !report.blueprints || (tenant.blueprintCode && report.blueprints.includes(tenant.blueprintCode));
  const entityMissing = report.dataset === 'records' && !meta;
  const canExport = perms.has('report.export.run');
  const exportName = `${report.id} ${report.name}`;

  const doExport = (format: ExportFormat) => runExport({ name: exportName, format, rows: tableRows, columns: visibleColumns, requestedBy: me.fullName });

  const rowLink = (r: Row): string | undefined => {
    const l = r._link;
    if (!l) return undefined;
    if (portal === 'ORG') return l.startsWith('/') ? l : undefined;
    if (l.startsWith('/org/visits')) return l.replace('/org/visits', '/mgr/visits');
    if (l.startsWith('/org/tasks')) return l.replace('/org/tasks', '/mgr/tasks');
    if (l.startsWith('/org/approvals')) return l.replace('/org/approvals', '/mgr/approvals');
    if (l.startsWith('/org/beat-plans')) return '/mgr/plan-builder';
    if (l === '/org/tracking') return '/mgr/location';
    return undefined;
  };

  const exportMenu = (
    <Menu
      width={250}
      header={<div className="text-xs text-ink-3">{tableRows.length} rows · {visibleColumns.length} columns</div>}
      items={[
        { label: 'CSV (download)', icon: FileText, onClick: () => doExport('CSV'), disabled: !canExport || !tableRows.length },
        { label: 'Excel (.xlsx)', icon: FileSpreadsheet, hint: 'simulated', onClick: () => doExport('XLSX'), disabled: !canExport || !tableRows.length },
        { label: 'PDF', icon: FileType2, hint: 'simulated', onClick: () => doExport('PDF'), disabled: !canExport || !tableRows.length },
      ]}
      trigger={(p) => (
        <Button {...p} size="sm" variant="primary" icon={Download} disabled={!canExport} title={canExport ? undefined : 'Requires permission report.export.run'}>
          Export
        </Button>
      )}
    />
  );

  const actions = (
    <>
      {portal === 'ORG' && perms.has('report.builder.use') && !preset.view && meta && (
        <Button size="sm" variant="ghost" icon={Wand2} onClick={() => navigate(`/org/reports/builder?dataset=${encodeURIComponent(dsKey)}&columns=${encodeURIComponent(visibleColumns.map((c) => c.key).join(','))}`)}>
          Customize in builder
        </Button>
      )}
      <Button size="sm" icon={CalendarClock} onClick={() => setScheduleOpen(true)} disabled={!canExport} title={canExport ? undefined : 'Requires permission report.export.run'}>
        Schedule
      </Button>
      {exportMenu}
    </>
  );

  return (
    <div className="min-w-0">
      {header ? (
        <PageHeader
          breadcrumbs={breadcrumbs}
          title={
            <span>
              <span className="mr-2 font-mono text-base text-ink-3">{report.id}</span>
              {report.name}
            </span>
          }
          description={report.description}
          badge={
            <span className="flex flex-wrap items-center gap-1.5">
              <Badge tone={report.kind === 'CORE' ? 'blue' : 'violet'}>{report.kind === 'CORE' ? 'Core' : 'Industry'}</Badge>
              <Badge>{report.module}</Badge>
              <InfoTip>{REPORT_TITLE_NOTE}</InfoTip>
            </span>
          }
          actions={actions}
        />
      ) : (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm text-ink-3">{report.id}</span>
              <h2 className="text-base font-semibold">{report.name}</h2>
              <Badge tone={report.kind === 'CORE' ? 'blue' : 'violet'}>{report.kind === 'CORE' ? 'Core' : 'Industry'}</Badge>
            </div>
            <p className="text-[13px] text-ink-3">{report.description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      )}

      {!inBlueprint && (
        <Callout tone="neutral" className="mb-4" title="Not in your blueprint">
          This industry report belongs to the {report.blueprints?.join(' / ')} blueprint. {tenant.name} uses {tenant.industry}; it is available, but only shows data if the matching entities exist.
        </Callout>
      )}

      {entityMissing ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title={`This report needs the “${report.entityKey}” entity`}
            description={`It is defined by the ${report.blueprints?.join(' / ')} blueprint and is not configured in ${tenant.name}. An Org Admin can add a matching entity in the Entity builder.`}
            action={portal === 'ORG' && perms.has('studio.entity.manage') ? <Button size="sm" onClick={() => navigate('/org/studio/entities')}>Open entity builder</Button> : undefined}
          />
        </Panel>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2.5 shadow-card">
            {preset.snapshot ? (
              <span className="inline-flex items-center gap-1.5 px-1 text-xs text-ink-3">
                <Info size={13} /> Point-in-time snapshot as of today
              </span>
            ) : (
              <RangePicker value={range} onChange={setRange} />
            )}
            <Select
              selectSize="sm"
              className="w-48"
              value={employee}
              onChange={setEmployee}
              placeholder={portal === 'MANAGER' ? 'Whole team' : 'All employees'}
              options={scopeEmployees.map((e) => ({ value: e.id, label: e.fullName }))}
              aria-label="Employee filter"
            />
            {terrOptions.length > 0 && <Select selectSize="sm" className="w-48" value={territory} onChange={setTerritory} placeholder={`All ${term.territories.toLowerCase()}`} options={terrOptions} aria-label="Territory filter" />}
            {preset.statusKey && statusOptions.length > 0 && (
              <Select selectSize="sm" className="w-40" value={status} onChange={setStatus} placeholder="Any status" options={statusOptions.map((s) => ({ value: s, label: statusLabel(s) }))} aria-label="Status filter" />
            )}
            <div className="ml-auto flex items-center gap-2">
              <SearchInput value={q} onChange={setQ} placeholder="Search rows…" className="w-44" />
              <Popover
                width={260}
                trigger={(p) => (
                  <Button {...p} size="sm" variant="ghost" icon={Columns3}>
                    Columns
                  </Button>
                )}
              >
                <div className="max-h-80 space-y-1.5 overflow-y-auto p-3">
                  <div className="mb-1 text-xs font-medium text-ink-3">Visible columns</div>
                  {allColumns.map((c) => (
                    <Checkbox key={c.key} checked={!hidden.includes(c.key)} onChange={(v) => setHidden((h) => (v ? h.filter((x) => x !== c.key) : [...h, c.key]))} label={c.label} />
                  ))}
                </div>
              </Popover>
            </div>
          </div>

          {tiles.length > 0 && (
            <div className={cn('mb-4 grid grid-cols-2 gap-3', tiles.length >= 5 ? 'md:grid-cols-3 xl:grid-cols-5' : tiles.length === 4 ? 'lg:grid-cols-4' : 'md:grid-cols-3')}>
              {tiles.map((t) => (
                <StatCard key={t.label} label={t.label} value={t.value} hint={t.hint} />
              ))}
            </div>
          )}

          {chart && <ReportChart spec={chart} currency={tenant.currency} className="mb-4" />}

          <Panel
            title={preset.view ? 'Summary' : 'Detail'}
            description={`${tableRows.length} ${tableRows.length === 1 ? 'row' : 'rows'} · ${preset.snapshot ? 'snapshot' : rangeText(range)}`}
            actions={
              <span className="inline-flex items-center gap-1 text-xs text-ink-3">
                <SlidersHorizontal size={12} /> KPI engine v3.2.0
              </span>
            }
          >
            <DataTable
              rows={tableRows}
              columns={tableColumns(visibleColumns, tenant.currency)}
              rowKey={(r) => r._id}
              initialSort={preset.sort ? { key: preset.sort.key, dir: preset.sort.dir } : undefined}
              onRowClick={tableRows.some((r) => rowLink(r)) ? (r) => {
                const l = rowLink(r);
                if (l) navigate(l);
              } : undefined}
              emptyTitle="No rows for these filters"
              emptyDescription={ws.profile === 'EMPTY' ? 'This organization has no operational data yet.' : 'Try a wider date range or clear filters.'}
              pageSize={20}
              dense
            />
          </Panel>
        </>
      )}

      <ScheduleDialog open={scheduleOpen} onClose={() => setScheduleOpen(false)} reportName={exportName} defaultEmail={me.email} />
    </div>
  );
}

/* ------------------------------------------------------------------ chart */
export function ReportChart({ spec, currency, className }: { spec: ChartSpec; currency: string; className?: string }) {
  const yFormat = spec.money ? (v: number) => fmtMoneyCompact(v, currency) : undefined;
  const table =
    spec.kind === 'donut'
      ? { columns: ['Category', 'Value'], rows: (spec.donut ?? []).map((d) => [d.label, d.value] as (string | number)[]) }
      : { columns: [spec.xKey ?? '', ...(spec.series ?? []).map((s) => s.label)], rows: (spec.data ?? []).map((d) => [String(d[spec.xKey ?? '']), ...(spec.series ?? []).map((s) => Number(d[s.key] ?? 0))]) };
  if (spec.kind !== 'donut' && (!spec.data || spec.data.length === 0)) return null;
  if (spec.kind === 'donut' && (spec.donut ?? []).every((d) => d.value === 0)) return null;
  const hbarHeight = Math.max(140, (spec.data?.length ?? 0) * 30 + 30);
  return (
    <ChartCard title={spec.title} description={spec.description} table={table} className={className}>
      {spec.kind === 'donut' ? (
        <div className="max-w-xl">
          <DonutChart data={spec.donut ?? []} centerLabel={spec.centerLabel} format={yFormat} />
        </div>
      ) : spec.kind === 'line' ? (
        <LineChartX data={spec.data!} xKey={spec.xKey!} series={spec.series!} yFormat={yFormat} />
      ) : (
        <BarChartX data={spec.data!} xKey={spec.xKey!} series={spec.series!} stacked={spec.kind === 'stacked'} horizontal={spec.kind === 'hbar'} height={spec.kind === 'hbar' ? hbarHeight : 230} yFormat={yFormat} />
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ schedule (simulated) */
function ScheduleDialog({ open, onClose, reportName, defaultEmail }: { open: boolean; onClose: () => void; reportName: string; defaultEmail: string }) {
  const [freq, setFreq] = useState('WEEKLY');
  const [time, setTime] = useState('08:00');
  const [format, setFormat] = useState('XLSX');
  const [to, setTo] = useState(defaultEmail);
  const save = () => {
    const ok = mutateWs(() => undefined, { audit: { module: 'Reports', action: 'report.schedule_created', target: reportName, after: { frequency: freq, time, format, recipients: to, simulated: true, at: nowISO() } } });
    if (ok) toast.success('Delivery schedule saved (simulated)', `${reportName} · ${freq.toLowerCase()} at ${time}. No e-mail is actually sent in this demo.`);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Schedule report delivery"
      description={reportName}
      icon={CalendarClock}
      footer={
        <>
          <SimulatedBadge className="mr-auto" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!to.trim()}>
            Save schedule
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Frequency">
          <Select value={freq} onChange={setFreq} options={[{ value: 'DAILY', label: 'Daily' }, { value: 'WEEKLY', label: 'Weekly (Monday)' }, { value: 'MONTHLY', label: 'Monthly (1st)' }]} />
        </Field>
        <Field label="Time">
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label="Format">
          <Select value={format} onChange={setFormat} options={['XLSX', 'CSV', 'PDF']} />
        </Field>
        <Field label="Recipients" hint="Comma-separated e-mail addresses" className="sm:col-span-2">
          <Input value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
