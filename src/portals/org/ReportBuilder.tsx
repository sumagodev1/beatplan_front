import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, Bookmark, ChevronDown, Download, FileSpreadsheet, FileText, FileType2, Filter, Layers, Lock, Plus, RotateCcw, Save, Share2, SortAsc, Table2, Trash2, Wand2, X } from 'lucide-react';
import type { ReportFilter, SavedReport } from '@/types';
import { nowISO } from '@/lib/time';
import { statusLabel } from '@/lib/status';
import { fmtNumber } from '@/lib/format';
import { uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { BarChartX, ChartCard } from '@/components/charts';
import { Badge, Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, IconButton, Input, Menu, PageHeader, Panel, Segmented, Select, Switch } from '@/components/ui';
import { builderDatasets, buildRows, datasetMeta, type ColumnDef, type Row } from '@/features/insights/datasets';
import { AGG_LABEL, NUMERIC_TYPES, OPERATORS, type AggFn } from '@/features/insights/query';
import { decodeView, encodeColumns, runQuery, type BuilderConfig } from '@/features/insights/savedView';
import { RangePicker } from '@/features/insights/RangePicker';
import { rangeState, rangeText, toRange, type RangeState } from '@/features/insights/range';
import { tableColumns } from '@/features/insights/cells';
import { runExport, type ExportFormat } from '@/features/insights/export';

const GROUPABLE: ColumnDef['type'][] = ['text', 'status', 'date', 'boolean'];
const MAX_CHART_GROUPS = 15;

function defaultConfig(dataset: string, defaults: string[]): BuilderConfig {
  return { dataset, columns: [...defaults], aggregates: [], filters: [], groupBy: '', sort: null };
}

export default function ReportBuilderPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const me = useMe();
  const tenant = useTenant();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const scopeIds = scope.scope === 'ORG' ? null : scope.employeeIds;
  const datasets = useMemo(() => builderDatasets(ws, term), [ws, term]);

  /* ---------------- initial state from ?view= / ?dataset=&columns= */
  const initial = useMemo((): { cfg: BuilderConfig; viewId: string | null } => {
    const v = ws.savedReports.find((s) => s.id === params.get('view'));
    if (v) return { cfg: decodeView(v), viewId: v.id };
    const ds = datasets.find((d) => d.key === params.get('dataset')) ?? datasets[0];
    const cols = (params.get('columns') ?? '').split(',').filter((k) => ds.columns.some((c) => c.key === k));
    return { cfg: defaultConfig(ds.key, cols.length ? cols : ds.defaultColumns), viewId: null };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [cfg, setCfg] = useState<BuilderConfig>(initial.cfg);
  const [viewId, setViewId] = useState<string | null>(initial.viewId);
  const [range, setRange] = useState<RangeState>(rangeState('30d'));
  const [saveOpen, setSaveOpen] = useState(false);
  const [chartMetric, setChartMetric] = useState('__count');

  const loadedView = ws.savedReports.find((s) => s.id === viewId) ?? null;
  const meta = datasetMeta(ws, cfg.dataset, term);
  const r = toRange(range);
  const result = useMemo(() => runQuery(ws, term, cfg, r, scopeIds), [ws, term, cfg, r.from, r.to, scopeIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Distinct values for status / boolean filter value pickers.
  const distinct = useMemo(() => {
    if (!meta) return new Map<string, string[]>();
    const rows = buildRows(ws, cfg.dataset, { range: r, employeeIds: scopeIds, term });
    const out = new Map<string, string[]>();
    for (const c of meta.columns) {
      if (c.type !== 'status' && c.type !== 'text') continue;
      const s = new Set<string>();
      for (const row of rows) {
        const v = row[c.key];
        if (typeof v === 'string' && v) s.add(v);
        if (s.size > 40) break;
      }
      if (s.size && s.size <= 40) out.set(c.key, [...s].sort());
    }
    return out;
  }, [ws, cfg.dataset, r.from, r.to, scopeIds]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (result && !result.columns.some((c) => c.key === chartMetric)) setChartMetric('__count');
  }, [result, chartMetric]);

  if (!perms.has('report.builder.use')) {
    return (
      <>
        <PageHeader title="Report builder" breadcrumbs={[{ label: 'Reports & analytics', to: '/org/reports' }, { label: 'Report builder' }]} />
        <EmptyState icon={Lock} title="You don't have access to the report builder" description="Ask your administrator for the “Use report builder” permission (report.builder.use)." action={<Button onClick={() => navigate('/org/reports')}>Back to reports</Button>} />
      </>
    );
  }
  if (!meta || !result) return <EmptyState title="Dataset not available" action={<Button onClick={() => setCfg(defaultConfig(datasets[0].key, datasets[0].defaultColumns))}>Reset builder</Button>} />;

  const patch = (p: Partial<BuilderConfig>) => setCfg((c) => ({ ...c, ...p }));
  const colLabel = (k: string) => meta.columns.find((c) => c.key === k)?.label ?? k;
  const colType = (k: string) => meta.columns.find((c) => c.key === k)?.type;

  const changeDataset = (key: string) => {
    const m = datasets.find((d) => d.key === key);
    if (!m) return;
    setCfg(defaultConfig(key, m.defaultColumns));
    setViewId(null);
    setParams({ dataset: key }, { replace: true });
  };

  const loadView = (v: SavedReport) => {
    if (!datasetMeta(ws, v.dataset, term)) return toast.warning('Cannot open this view', 'Its dataset is no longer available in this organization.');
    setCfg(decodeView(v));
    setViewId(v.id);
    setParams({ view: v.id }, { replace: true });
    toast.info(`Loaded “${v.name}”`);
  };

  const newReport = () => {
    setCfg(defaultConfig(cfg.dataset, meta.defaultColumns));
    setViewId(null);
    setParams({ dataset: cfg.dataset }, { replace: true });
  };

  const deleteView = async () => {
    if (!loadedView) return;
    if (!(await confirm({ title: 'Delete saved view?', message: `“${loadedView.name}” will be removed${loadedView.shared ? ' for everyone it is shared with' : ''}.`, confirmLabel: 'Delete', tone: 'danger' }))) return;
    const name = loadedView.name;
    if (mutateWs((d) => void (d.savedReports = d.savedReports.filter((s) => s.id !== loadedView.id)), { audit: { module: 'Reports', action: 'report_view.deleted', target: name } })) {
      toast.success('Saved view deleted');
      setViewId(null);
      setParams({ dataset: cfg.dataset }, { replace: true });
    }
  };

  const doExport = (format: ExportFormat) =>
    runExport({ name: loadedView?.name ?? `${meta.label} report`, format, rows: result.rows, columns: result.columns, requestedBy: me.fullName });

  const canExport = perms.has('report.export.run');
  const visibleViews = ws.savedReports.filter((s) => s.shared || s.createdBy === me.id);
  const canEditView = !!loadedView && (loadedView.createdBy === me.id || perms.isOrgAdmin);
  const unselected = meta.columns.filter((c) => !cfg.columns.includes(c.key));
  const groupable = meta.columns.filter((c) => GROUPABLE.includes(c.type));
  const numeric = meta.columns.filter((c) => NUMERIC_TYPES.includes(c.type));
  const sortOptions = result.grouped ? result.columns : meta.columns;

  /* ---------------- chart for grouped results */
  const chartCol = result.columns.find((c) => c.key === chartMetric) ?? { key: '__count', label: 'Count', type: 'number' as const };
  const groupCol = result.grouped ? result.columns[0] : null;
  const chartRows = groupCol
    ? [...result.rows]
        .sort((a, b) => Number(b[chartCol.key] ?? 0) - Number(a[chartCol.key] ?? 0))
        .slice(0, MAX_CHART_GROUPS)
        .map((row) => ({ name: groupCol.type === 'status' ? statusLabel(String(row[groupCol.key])) : String(row[groupCol.key]), value: Number(row[chartCol.key] ?? 0) }))
    : [];

  return (
    <>
      <PageHeader
        title="Report builder"
        icon={Wand2}
        breadcrumbs={[{ label: 'Reports & analytics', to: '/org/reports' }, { label: 'Report builder' }]}
        description="Pick a dataset, choose and order columns, filter, group and sort. Results respect your data scope."
        badge={loadedView ? <Badge tone="blue" icon={<Bookmark size={11} />}>{loadedView.name}</Badge> : undefined}
        actions={
          <>
            <Menu
              width={280}
              header={<span className="text-xs text-ink-3">Saved views ({visibleViews.length})</span>}
              trigger={(p) => (
                <Button {...p} icon={Bookmark} iconRight={ChevronDown}>
                  Saved views
                </Button>
              )}
              items={[
                ...visibleViews.map((v) => ({
                  label: v.name,
                  icon: v.shared ? Share2 : Lock,
                  hint: datasetMeta(ws, v.dataset, term)?.label ?? v.dataset,
                  onClick: () => loadView(v),
                })),
                { label: 'New blank report', icon: Plus, onClick: newReport, divider: visibleViews.length > 0 },
                { label: 'Manage saved views', icon: Table2, onClick: () => navigate('/org/reports?tab=saved') },
              ]}
            />
            <Menu
              trigger={(p) => (
                <Button {...p} icon={Download} iconRight={ChevronDown} disabled={!canExport}>
                  Export
                </Button>
              )}
              items={[
                { label: 'CSV', icon: FileText, hint: 'Downloads now', onClick: () => doExport('CSV') },
                { label: 'Excel (.xlsx)', icon: FileSpreadsheet, hint: 'Simulated', onClick: () => doExport('XLSX') },
                { label: 'PDF', icon: FileType2, hint: 'Simulated', onClick: () => doExport('PDF') },
              ]}
            />
            <Button variant="primary" icon={Save} onClick={() => setSaveOpen(true)}>
              {loadedView && canEditView ? 'Save view' : 'Save as view'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* ---------------------------------------------------------- configuration */}
        <div className="space-y-4">
          <Panel title="Dataset" bodyClassName="space-y-3 p-4">
            <Select value={cfg.dataset} onChange={changeDataset} options={datasets.map((d) => ({ value: d.key, label: d.label }))} aria-label="Dataset" />
            <p className="text-xs text-ink-3">{meta.description}</p>
            <Field label="Date range" hint={meta.dateMode === 'none' ? 'Snapshot dataset — the date range does not apply.' : meta.dateMode === 'overlap' ? 'Rows overlapping the range are included.' : undefined}>
              <RangePicker value={range} onChange={setRange} disabled={meta.dateMode === 'none'} />
            </Field>
          </Panel>

          <Panel
            title="Columns"
            description={result.grouped ? 'Grouped results show the group, count and aggregates instead.' : `${cfg.columns.length} of ${meta.columns.length} selected`}
            actions={
              <Button size="xs" variant="ghost" icon={RotateCcw} onClick={() => patch({ columns: [...meta.defaultColumns] })}>
                Defaults
              </Button>
            }
            bodyClassName="p-2"
          >
            <ul className="space-y-0.5">
              {cfg.columns.map((k, i) => (
                <li key={k} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-slate-50">
                  <span className="tabular w-5 text-[11px] text-ink-4">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{colLabel(k)}</span>
                  <IconButton icon={ArrowUp} size="xs" label={`Move ${colLabel(k)} up`} disabled={i === 0} onClick={() => patch({ columns: move(cfg.columns, i, i - 1) })} />
                  <IconButton icon={ArrowDown} size="xs" label={`Move ${colLabel(k)} down`} disabled={i === cfg.columns.length - 1} onClick={() => patch({ columns: move(cfg.columns, i, i + 1) })} />
                  <IconButton icon={X} size="xs" label={`Remove ${colLabel(k)}`} disabled={cfg.columns.length === 1} onClick={() => patch({ columns: cfg.columns.filter((x) => x !== k) })} />
                </li>
              ))}
            </ul>
            {unselected.length > 0 && (
              <div className="px-2 pt-2 pb-1">
                <Select selectSize="sm" value="" placeholder="+ Add column…" onChange={(k) => k && patch({ columns: [...cfg.columns, k] })} options={unselected.map((c) => ({ value: c.key, label: c.label }))} aria-label="Add column" />
              </div>
            )}
          </Panel>

          <Panel
            title="Filters"
            description={cfg.filters.length ? `${cfg.filters.length} active · all must match` : 'No filters'}
            actions={
              <Button size="xs" variant="subtle" icon={Plus} onClick={() => patch({ filters: [...cfg.filters, { id: uid('f'), column: meta.columns[0].key, operator: 'eq', value: '' }] })}>
                Add
              </Button>
            }
            bodyClassName="space-y-2 p-3"
          >
            {cfg.filters.length === 0 && <p className="px-1 text-xs text-ink-3">Add a filter to narrow the rows, e.g. Status equals Completed.</p>}
            {cfg.filters.map((f) => (
              <FilterRow
                key={f.id}
                f={f}
                columns={meta.columns}
                values={distinct.get(f.column)}
                type={colType(f.column)}
                onChange={(nf) => patch({ filters: cfg.filters.map((x) => (x.id === f.id ? nf : x)) })}
                onRemove={() => patch({ filters: cfg.filters.filter((x) => x.id !== f.id) })}
              />
            ))}
          </Panel>

          <Panel title="Group & aggregate" bodyClassName="space-y-3 p-4">
            <Field label="Group by">
              <Select
                value={cfg.groupBy}
                onChange={(g) => patch({ groupBy: g, sort: null })}
                placeholder="No grouping (row-level)"
                options={groupable.map((c) => ({ value: c.key, label: c.label }))}
                aria-label="Group by"
              />
            </Field>
            {cfg.groupBy && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-ink-2">Aggregates</div>
                <div className="text-xs text-ink-3">Count of rows is always included.</div>
                {cfg.aggregates.map((a, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <Select
                      selectSize="sm"
                      className="w-24 shrink-0"
                      value={a.fn}
                      onChange={(fn) => patch({ aggregates: cfg.aggregates.map((x, j) => (j === i ? { ...x, fn: fn as AggFn } : x)) })}
                      options={(['sum', 'avg', 'min', 'max'] as AggFn[]).map((fn) => ({ value: fn, label: AGG_LABEL[fn] }))}
                      aria-label="Aggregate function"
                    />
                    <Select
                      selectSize="sm"
                      className="min-w-0 flex-1"
                      value={a.column}
                      onChange={(col) => patch({ aggregates: cfg.aggregates.map((x, j) => (j === i ? { ...x, column: col } : x)) })}
                      options={numeric.map((c) => ({ value: c.key, label: c.label }))}
                      aria-label="Aggregate column"
                    />
                    <IconButton icon={X} size="xs" label="Remove aggregate" onClick={() => patch({ aggregates: cfg.aggregates.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                {numeric.length > 0 ? (
                  <Button size="xs" variant="subtle" icon={Plus} onClick={() => patch({ aggregates: [...cfg.aggregates, { fn: 'sum', column: numeric[0].key }] })}>
                    Add aggregate
                  </Button>
                ) : (
                  <p className="text-xs text-ink-3">This dataset has no numeric columns to sum or average.</p>
                )}
              </div>
            )}
          </Panel>

          <Panel title="Sort" bodyClassName="flex items-center gap-2 p-4">
            <Select
              className="min-w-0 flex-1"
              value={cfg.sort?.column ?? ''}
              placeholder={result.grouped ? 'Count (default)' : 'Dataset order'}
              onChange={(c) => patch({ sort: c ? { column: c, dir: cfg.sort?.dir ?? 'desc' } : null })}
              options={sortOptions.map((c) => ({ value: c.key, label: c.label }))}
              aria-label="Sort column"
            />
            <Segmented ariaLabel="Sort direction"
              size="sm"
              value={cfg.sort?.dir ?? 'desc'}
              onChange={(dir) => cfg.sort && patch({ sort: { ...cfg.sort, dir } })}
              options={[
                { key: 'asc', label: 'Asc' },
                { key: 'desc', label: 'Desc' },
              ]}
            />
          </Panel>
        </div>

        {/* ---------------------------------------------------------- preview */}
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line bg-surface px-4 py-2.5 text-[13px] shadow-card">
            <span className="font-medium">{meta.label}</span>
            <span className="text-ink-3">{meta.dateMode === 'none' ? 'Current snapshot' : rangeText(range)}</span>
            <span className="text-ink-3">
              <span className="tabular font-medium text-ink">{fmtNumber(result.filteredCount)}</span> of {fmtNumber(result.baseCount)} rows match
              {result.grouped && (
                <>
                  {' '}· <span className="tabular font-medium text-ink">{fmtNumber(result.rows.length)}</span> groups
                </>
              )}
            </span>
            <span className="ml-auto flex items-center gap-1.5 text-xs text-ink-3">
              {cfg.filters.length > 0 && (
                <Badge icon={<Filter size={11} />}>
                  {cfg.filters.length} filter{cfg.filters.length > 1 ? 's' : ''}
                </Badge>
              )}
              {cfg.groupBy && <Badge icon={<Layers size={11} />}>By {colLabel(cfg.groupBy)}</Badge>}
              {cfg.sort && (
                <Badge icon={<SortAsc size={11} />}>
                  {sortOptions.find((c) => c.key === cfg.sort!.column)?.label ?? cfg.sort.column} {cfg.sort.dir}
                </Badge>
              )}
              {scope.scope !== 'ORG' && <Badge tone="amber">Scoped to your team</Badge>}
            </span>
          </div>

          {result.grouped && groupCol && chartRows.length > 0 && (
            <ChartCard
              title={`${chartCol.label} by ${groupCol.label}`}
              description={result.rows.length > MAX_CHART_GROUPS ? `Top ${MAX_CHART_GROUPS} of ${result.rows.length} groups` : `${result.rows.length} groups`}
              actions={
                result.columns.length > 2 ? (
                  <Select
                    selectSize="sm"
                    className="w-48"
                    value={chartMetric}
                    onChange={setChartMetric}
                    options={result.columns.slice(1).map((c) => ({ value: c.key, label: c.label }))}
                    aria-label="Chart metric"
                  />
                ) : undefined
              }
              table={{ columns: [groupCol.label, chartCol.label], rows: chartRows.map((c) => [c.name, c.value]) }}
            >
              <BarChartX data={chartRows} xKey="name" series={[{ key: 'value', label: chartCol.label }]} horizontal height={Math.max(140, chartRows.length * 28 + 40)} showLegend={false} />
            </ChartCard>
          )}

          <Panel title={result.grouped ? 'Grouped results' : 'Preview'} description={result.grouped ? undefined : 'Click a row to open the record.'} bodyClassName="p-0">
            <DataTable<Row>
              rows={result.rows}
              rowKey={(row) => row._id}
              columns={tableColumns(result.columns, tenant.currency)}
              pageSize={25}
              dense
              emptyTitle="No rows match"
              emptyDescription={cfg.filters.length ? 'Try removing a filter or widening the date range.' : 'There is no data for this dataset in the selected range.'}
              onRowClick={!result.grouped ? (row) => row._link && navigate(row._link) : undefined}
            />
          </Panel>
          {!canExport && <Callout tone="neutral">Export is disabled — your role does not include “Run exports” (report.export.run).</Callout>}
        </div>
      </div>

      <SaveDialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        loaded={canEditView ? loadedView : null}
        defaultName={loadedView?.name ?? `${meta.label} report`}
        onSave={(name, shared, asNew) => {
          const columns = encodeColumns(cfg.columns, cfg.aggregates);
          const target = !asNew && canEditView ? loadedView : null;
          const id = target?.id ?? uid('sr');
          const record: SavedReport = {
            id,
            name,
            dataset: cfg.dataset,
            columns,
            filters: cfg.filters.filter((f) => f.column),
            groupBy: cfg.groupBy || undefined,
            sort: cfg.sort ?? undefined,
            createdBy: target?.createdBy ?? me.id,
            createdAt: target?.createdAt ?? nowISO(),
            shared,
          };
          const ok = mutateWs(
            (d) => {
              const i = d.savedReports.findIndex((s) => s.id === id);
              if (i >= 0) d.savedReports[i] = record;
              else d.savedReports.unshift(record);
            },
            { audit: { module: 'Reports', action: target ? 'report_view.updated' : 'report_view.created', target: name, before: target ? { columns: target.columns, filters: target.filters.length, groupBy: target.groupBy ?? null } : undefined, after: { dataset: cfg.dataset, columns, filters: record.filters.length, groupBy: record.groupBy ?? null, shared } } },
          );
          if (!ok) return;
          toast.success(target ? 'Saved view updated' : 'Saved view created', shared ? 'Shared with the organization.' : 'Visible only to you.');
          setViewId(id);
          setParams({ view: id }, { replace: true });
          setSaveOpen(false);
        }}
        onDelete={canEditView ? deleteView : undefined}
      />
    </>
  );
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const out = [...arr];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function FilterRow({ f, columns, values, type, onChange, onRemove }: { f: ReportFilter; columns: ColumnDef[]; values?: string[]; type?: ColumnDef['type']; onChange: (f: ReportFilter) => void; onRemove: () => void }) {
  const op = OPERATORS.find((o) => o.key === f.operator);
  const usePicker = (f.operator === 'eq' || f.operator === 'neq') && (type === 'boolean' || (values && values.length > 0));
  return (
    <div className="space-y-1.5 rounded-lg border border-line p-2">
      <div className="flex items-center gap-1.5">
        <Select selectSize="sm" className="min-w-0 flex-1" value={f.column} onChange={(column) => onChange({ ...f, column, value: '' })} options={columns.map((c) => ({ value: c.key, label: c.label }))} aria-label="Filter column" />
        <IconButton icon={Trash2} size="xs" label="Remove filter" onClick={onRemove} />
      </div>
      <div className="flex items-center gap-1.5">
        <Select selectSize="sm" className="w-32 shrink-0" value={f.operator} onChange={(o) => onChange({ ...f, operator: o as ReportFilter['operator'] })} options={OPERATORS.map((o) => ({ value: o.key, label: o.label }))} aria-label="Operator" />
        {usePicker ? (
          <Select
            selectSize="sm"
            className="min-w-0 flex-1"
            value={f.value}
            placeholder="Choose…"
            onChange={(value) => onChange({ ...f, value })}
            options={type === 'boolean' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : (values ?? []).map((v) => ({ value: v, label: type === 'status' ? statusLabel(v) : v }))}
            aria-label="Filter value"
          />
        ) : (
          <Input inputSize="sm" className="min-w-0 flex-1" value={f.value} placeholder={op?.hint ?? (type === 'date' ? 'YYYY-MM-DD' : 'Value')} onChange={(e) => onChange({ ...f, value: e.target.value })} aria-label="Filter value" />
        )}
      </div>
    </div>
  );
}

function SaveDialog({ open, onClose, loaded, defaultName, onSave, onDelete }: { open: boolean; onClose: () => void; loaded: SavedReport | null; defaultName: string; onSave: (name: string, shared: boolean, asNew: boolean) => void; onDelete?: () => void }) {
  const [name, setName] = useState(defaultName);
  const [shared, setShared] = useState(loaded?.shared ?? false);
  const [asNew, setAsNew] = useState(!loaded);
  useEffect(() => {
    if (open) {
      setName(defaultName);
      setShared(loaded?.shared ?? false);
      setAsNew(!loaded);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = name.trim().length >= 3;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={loaded && !asNew ? 'Update saved view' : 'Save report view'}
      description="Saves the dataset, columns, filters, grouping and sort. The date range is chosen when the view is run."
      icon={Save}
      footer={
        <>
          {onDelete && (
            <Button
              variant="ghost"
              icon={Trash2}
              className="mr-auto text-red-600"
              onClick={() => {
                onClose();
                onDelete();
              }}
            >
              Delete view
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={() => onSave(name.trim(), shared, asNew)}>
            {loaded && !asNew ? 'Update view' : 'Save view'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="View name" required error={name && !valid ? 'Use at least 3 characters' : null}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Switch checked={shared} onChange={setShared} label="Share with the organization" description="Shared views appear in Reports → Saved views for every user with report access. Data is still limited by each viewer's scope." />
        {loaded && <Checkbox checked={asNew} onChange={setAsNew} label="Save as a new view" description={`Leave unchecked to overwrite “${loaded.name}”.`} />}
      </div>
    </Dialog>
  );
}
