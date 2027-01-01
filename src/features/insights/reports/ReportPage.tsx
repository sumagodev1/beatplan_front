/**
 * Phase 11 §4.1, §9, §13.B6a (W5): one standard report, built from its definition (`GET /reports/:code`) — so RPT-08 and
 * later appear without a change here — and run on the server (`POST /reports/:code/run`).
 *
 * - Filters: period (at most `maxDays`), the common pickers of the definition (`/insights/filter-options?for=REPORT&
 *   key=<code>`, a choice from the address is checked first), the report's own filters (SELECT, `single`, NUMBER,
 *   BOOLEAN), people who left (only when the definition allows it). All in the address.
 * - Answer: notes (as of …), up to four tiles (`tilesIgnore`: the filters they do not use), one chart (with a table for
 *   screen readers), the table with server order and paging, the totals of ALL matching rows, a reason for every empty
 *   value, a mark on values of a closed week changed since (`changedSinceClosure`), the columns I may not see
 *   (`hiddenFields`) and why people are missing in the list (`hiddenPeopleWhy`, one sentence each, at the totals).
 * - `?view=<id>`: opened from a saved view of this report (§5.4) — its name, and saving what I change into it or as a new
 *   one (`report.builder.use`). A file (W4) holds the columns, filters, order and search on screen; offered when the
 *   definition says a file is possible (`exportNarrower` is there), also for a period too long for the page.
 * - States: loading, empty, error with Retry, no permission / module off (403), not found (404), too slow (503
 *   REPORT_TIMEOUT: narrow the filters), busy (429 TOO_MANY_RUNNING: try again shortly), a period longer than allowed
 *   (`maxDays`, also when the server says so), sorting by a column I may not see (403 FIELD_NOT_ALLOWED).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, Columns3, FileBarChart, FileDown, FileQuestion, RefreshCcw, RotateCcw, Timer, Undo2 } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { Outdated, useAnswer } from '../useAnswer';
import { formatList, t, tn } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { BarChartX, ChartCard, DonutChart, LineChartX, SERIES } from '@/components/charts';
import { Badge, Button, Callout, Checkbox, DataTable, EmptyState, Field, Input, MultiSelect, PageHeader, Popover, SearchInput, Select, Switch, type Column } from '@/components/ui';
import { Pager } from '@/features/platform/ui';
import { detailReason } from '@/features/platform/errors';
import { insightsApi } from '../api';
import { builderApi, type BuilderApi } from '../builder/api';
import { searchOfStandardView, standardQueryOf } from '../builder/standardView';
import type { SavedView } from '../builder/schemas';
import { ViewActions } from '../builder/ViewActions';
import { FileExportDialog } from '../exports/FileExportDialog';
import { FilterPicker, type FetchFilterOptions } from '../FilterPicker';
import { InsightAnswer, InsightNotes } from '../InsightAnswer';
import { KpiTile } from '../KpiTile';
import { PeriodPicker } from '../PeriodPicker';
import type { ChoiceCheck } from '../states';
import { useInsightFormat } from '../useInsightFormat';
import { reportsApi } from './api';
import { cellText, isNumeric, ReportCellView, type CellFormat } from './cells';
import { HelpTip } from './HelpTip';
import { totalsOf, type ReportColumn, type ReportDefinition, type ReportFilterField, type ReportResult } from './schemas';
import { periodLength, REPORT_PICKERS, runRequestOf, tableOf, useReportState, type PickerParam, type ReportState } from './useReportState';

type Api = Pick<typeof reportsApi, 'definition' | 'run'>;

export interface ReportPageProps {
  code: string;
  /** The list of reports of this portal (breadcrumb and "back"). */
  backTo: string;
  backLabel: string;
  /** Where my exports are in this portal; none: no files here. */
  exportsPath?: string;
  api?: Api;
  fetchOptions?: FetchFilterOptions;
  viewsApi?: BuilderApi;
}

const isCode = (e: unknown, code: string) => e instanceof ApiError && e.code === code;
/** The longest period the server named in a 400 (`params.maxDays`), else null. */
function maxDaysOf(e: unknown): number | null {
  if (!isCode(e, 'VALIDATION_FAILED')) return null;
  const issues = Array.isArray((e as ApiError).details) ? ((e as ApiError).details as { path?: string; code?: string; params?: { maxDays?: unknown } }[]) : [];
  const hit = issues.find((i) => i.path === 'filters.period' && i.code === 'OUT_OF_RANGE');
  return typeof hit?.params?.maxDays === 'number' ? hit.params.maxDays : null;
}
/** §13.B6c (RPT-23): targets are set for a week or a month, so another period is refused. */
const periodNotAllowed = (e: unknown) =>
  isCode(e, 'VALIDATION_FAILED') &&
  Array.isArray((e as ApiError).details) &&
  ((e as ApiError).details as { path?: string; code?: string }[]).some((i) => i.path === 'filters.period' && i.code === 'NOT_ALLOWED');

export function ReportPage({ code, backTo, backLabel, exportsPath, api = reportsApi, fetchOptions = insightsApi.filterOptions, viewsApi = builderApi }: ReportPageProps) {
  const def = useAsync(() => api.definition(code), [code]);
  const crumbs = [{ label: backLabel, to: backTo }, { label: def.data?.title ?? t(isCode(def.error, 'NOT_FOUND') ? 'insights.reports.notFoundTitle' : 'insights.reports.title') }];
  if (isCode(def.error, 'NOT_FOUND'))
    return (
      <>
        <PageHeader title={t('insights.reports.notFoundTitle')} breadcrumbs={crumbs} icon={FileBarChart} />
        <EmptyState
          icon={FileQuestion}
          title={t('insights.reports.notFound')}
          description={t('insights.reports.notFoundHint')}
          action={
            <Link to={backTo} className="text-sm font-medium text-brand-700 underline">
              {t('insights.reports.back', { list: backLabel })}
            </Link>
          }
        />
      </>
    );
  return (
    <>
      <PageHeader title={def.data?.title ?? t('insights.reports.title')} description={def.data?.description ?? undefined} breadcrumbs={crumbs} icon={FileBarChart} badge={<Badge>{code}</Badge>} />
      <InsightAnswer loading={def.loading && !def.data} error={def.error} onRetry={def.reload} skeleton={<div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />}>
        {def.data && <ReportRun key={def.data.code} def={def.data} api={api} fetchOptions={fetchOptions} backTo={backTo} exportsPath={exportsPath} viewsApi={viewsApi} />}
      </InsightAnswer>
    </>
  );
}

function ReportRun({ def, api, fetchOptions, backTo, exportsPath, viewsApi }: { def: ReportDefinition; api: Api; fetchOptions: FetchFilterOptions; backTo: string; exportsPath?: string; viewsApi: BuilderApi }) {
  const [names, setNames] = useState<Partial<Record<PickerParam, string>>>({});
  const [file, setFile] = useState(false);
  // the row whose rows are shown, by its words; from an address alone only its key is known, and that says nothing
  const [opened, setOpened] = useState<{ key: string; name: string } | null>(null);
  const s = useReportState(def);
  const fmt = useInsightFormat();
  const today = orgDayOf();
  // a choice from the address counts once its picker found it still offered (FigureFilters does the same)
  const [offered, setOffered] = useState<Partial<Record<PickerParam, string>>>({});
  const ready = s.pickers.every((p) => !s.ids[p.param] || offered[p.param] === s.ids[p.param]);
  const onChecked = useCallback((param: PickerParam, value: string | undefined, c: ChoiceCheck) => {
    if (c === 'kept' && value) setOffered((x) => (x[param] === value ? x : { ...x, [param]: value }));
  }, []);
  const days = periodLength(s.period, today, fmt.weekStart);
  const tooLong = days !== null && days > def.maxDays;
  const request = useMemo(() => runRequestOf(s), [s]);
  const key = JSON.stringify(request);
  // the answer belongs to its request: other filters, order or page dim the old one at once (useAnswer, Outdated)
  const res = useAnswer(ready && !tooLong ? () => api.run(def.code, request) : null, key);
  const serverMax = maxDaysOf(res.error);
  const table = tableOf(def, s.groupKey);
  const shownColumns = res.data?.columns ?? table.columns.filter((c) => (s.columns ?? table.defaultColumns).includes(c.key));
  const f: CellFormat = { date: fmt.date, dateTime: fmt.dateTime, currency: res.data?.currency };
  const labelOfFilter = useCallback(
    (k: string) => {
      const own = def.filters.find((x) => x.key === k);
      if (own) return own.label;
      // a picker by its request field or its kind
      const picker = REPORT_PICKERS.find((p) => p.param === k || p.kind === k);
      if (picker) return t(picker.label);
      return k === 'includeInactive' ? t('insights.reports.includeInactive') : k === 'period' ? t('insights.reports.period') : k;
    },
    [def.filters],
  );

  // P11-C84: without the field, my permissions allow no file of this report
  const mayFile = Boolean(exportsPath) && def.exportNarrower !== undefined;
  const fileTooLong = days !== null && days > def.fileMaxDays;
  const fileButton = mayFile ? (
    <Button size="sm" variant="secondary" icon={FileDown} disabled={!ready} onClick={() => setFile(true)} data-testid="report-export">
      {t('insights.export.dialog.open')}
    </Button>
  ) : undefined;
  const { page: _page, pageSize: _pageSize, ...fileRequest } = request;
  const words = [
    ...('preset' in s.period
      ? [{ label: t('insights.reports.period'), value: t(`insights.period.${s.period.preset}`) }]
      : 'from' in s.period
        ? [{ label: t('insights.reports.period'), value: t('insights.period.range', { from: fmt.date(s.period.from), to: fmt.date(s.period.to) }) }]
        : []),
    ...s.pickers.filter((p) => s.ids[p.param]).map((p) => ({ label: t(p.label), value: names[p.param] ?? t('insights.builder.valueUnnamed') })),
    ...s.own.filter((x) => s.values[x.key] !== undefined).map((x) => ({ label: x.label, value: ownWords(x, s.values[x.key]) })),
    ...(s.includeInactive ? [{ label: t('insights.reports.includeInactive'), value: t('insights.reports.yes') }] : []),
    ...(s.groupKey ? [{ label: t('insights.reports.groupRow'), value: opened?.key === s.groupKey ? opened.name : t('insights.reports.groupRowUnnamed') }] : []),
    ...(s.q ? [{ label: t('insights.export.f.search'), value: s.q }] : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
        <SavedReportView def={def} s={s} ready={ready} backTo={backTo} api={viewsApi} />
        {fileButton}
      </div>
      <section aria-label={t('insights.filters.title')} className="space-y-3 rounded-2xl border border-line p-4" data-testid="report-filters">
        <div className="flex flex-wrap items-end gap-3">
          <PeriodPicker value={s.period} onChange={s.setPeriod} today={today} />
          {def.includeInactive && <Switch checked={s.includeInactive} onChange={s.setIncludeInactive} label={t('insights.reports.includeInactive')} size="sm" />}
        </div>
        {(s.pickers.length > 0 || s.own.length > 0) && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {s.pickers.map((p) => (
              <FilterPicker
                key={p.param}
                id={`report-${p.param}`}
                label={t(p.label)}
                for="REPORT"
                filterKey={def.code}
                kind={p.kind}
                includeInactive={s.includeInactive}
                value={s.ids[p.param] ?? null}
                onChange={(id) => {
                  if (id) setOffered((x) => ({ ...x, [p.param]: id }));
                  s.setPicker(p.param, id);
                }}
                onChecked={(c) => onChecked(p.param, s.ids[p.param], c)}
                onName={(n) => setNames((x) => (x[p.param] === (n ?? undefined) ? x : { ...x, [p.param]: n ?? undefined }))}
                fetchOptions={fetchOptions}
              />
            ))}
            {s.own.map((x) => (
              <OwnFilter key={x.key} field={x} value={s.values[x.key]} onChange={(v) => s.setOwn(x, v)} />
            ))}
          </div>
        )}
      </section>

      {tooLong || serverMax !== null ? (
        <EmptyState icon={Timer} title={tn('insights.reports.tooLong', serverMax ?? def.maxDays)} description={t(fileButton && !fileTooLong ? 'insights.reports.tooLongFile' : 'insights.reports.tooLongHint')} action={fileTooLong ? undefined : fileButton} />
      ) : (
        <RunAnswer onOpen={(key, name) => setOpened({ key, name })} exportAction={fileButton} def={def} s={s} res={res} ready={ready} f={f} shownColumns={shownColumns} labelOfFilter={labelOfFilter} />
      )}
      {file && exportsPath && (
        <FileExportDialog
          open
          onClose={() => setFile(false)}
          name={def.title}
          subject={{ source: { report: def.code }, ...fileRequest }}
          filterWords={words}
          rows={res.current?.pagination.total ?? null}
          narrower={def.exportNarrower}
          blocked={fileTooLong ? tn('insights.export.dialog.filePeriod', def.fileMaxDays, { n: def.fileMaxDays }) : null}
          exportsPath={exportsPath}
        />
      )}
    </div>
  );
}

/** The value of an own filter in words. */
function ownWords(x: ReportFilterField, v: unknown): string {
  if (typeof v === 'boolean') return t(v ? 'insights.reports.yes' : 'insights.reports.no');
  if (!Array.isArray(v)) return String(v);
  return formatList(v.map((k) => x.options?.find((o) => o.value === k)?.label ?? String(k)));
}

/** §5.4: the saved view this page was opened from, and saving what is on screen. */
function SavedReportView({ def, s, ready, backTo, api }: { def: ReportDefinition; s: ReportState; ready: boolean; backTo: string; api: BuilderApi }) {
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const id = search.get('view');
  const got = useAsync(id ? () => api.view(id) : null, [id]);
  // a view of another report, or one that is gone, is not named here; the report itself stays as it is
  const loaded = id && got.data?.id === id && got.data.report === def.code ? got.data : null;
  // the view as first loaded stays until I save, rename or share it: every load again in the background may bring what
  // somebody else saved meanwhile, and saving mine over that silently would take it away (their version is asked for)
  const [kept, setKept] = useState<SavedView | null>(null);
  if (loaded && kept?.id !== id) setKept(loaded);
  const view = kept && kept.id === id && kept.report === def.code ? kept : null;
  const query = standardQueryOf(runRequestOf(s));
  const of = (q: unknown) => {
    const p = new URLSearchParams(searchOfStandardView(q));
    p.sort();
    return p.toString();
  };
  const open = (v: { id: string; query: unknown }) => void navigate(`${backTo}/view/${encodeURIComponent(def.code)}?${searchOfStandardView(v.query ?? query, v.id)}`, { replace: v.id === id });
  if (id && got.loading && !got.data) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="report-view">
      {view && loaded && loaded.version > view.version && (
        <Callout
          tone="warning"
          className="w-full"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setKept(loaded);
                open(loaded);
              }}
              data-testid="report-view-load-newer"
            >
              {t('insights.dash.loadNewer')}
            </Button>
          }
        >
          <span data-testid="report-view-newer">{t('insights.builder.newer')}</span>
        </Callout>
      )}
      {view && <span className="text-sm font-semibold text-ink-1">{view.name}</span>}
      <ViewActions
        view={view}
        current={ready && !s.groupKey ? { source: 'STANDARD', report: def.code, query } : null}
        dirty={Boolean(view) && of(view!.query) !== of(query)}
        defaultName={def.title}
        api={api}
        onStale={got.reload}
        onView={(v, savedQuery) => {
          // the answer to a change has neither the question nor what is withheld from me: these were read with the view
          if (v.id === id) setKept({ ...v, query: savedQuery ?? view?.query, withheld: view?.withheld ?? v.withheld });
          else open(v);
        }}
        onDeleted={() => void navigate(`${backTo}?tab=${view && !view.mine ? 'shared' : 'mine'}`)}
      />
    </div>
  );
}

const inRange = (n: number, min?: number, max?: number) => Number.isInteger(n) && (min === undefined || n >= min) && (max === undefined || n <= max);
/** A number that is not used is said so: the figures below still belong to the one before. */
const rangeText = (min?: number, max?: number) =>
  min !== undefined && max !== undefined ? t('insights.reports.number.range', { min, max }) : min !== undefined ? t('insights.reports.number.min', { min }) : max !== undefined ? t('insights.reports.number.max', { max }) : t('insights.reports.number.whole');

/** A number is sent a moment after typing stops, like the search: each run is work for the server, and only two may run at once. */
function NumberFilter({ id, field, value, onChange }: { id: string; field: ReportFilterField; value: number | undefined; onChange: (v: number | undefined) => void }) {
  const inUse = value === undefined ? '' : String(value);
  const [text, setText] = useState(inUse);
  // the address changed the number (Back, a link, "clear filters"): the box shows it
  // A change that is the box's own number coming back is not taken over: a digit typed meanwhile stays (as in the search).
  const [seen, setSeen] = useState(inUse);
  const [sent, setSent] = useState<string | null>(null);
  if (seen !== inUse) {
    setSeen(inUse);
    setSent(null);
    if (inUse !== sent) setText(inUse);
  }
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  const { min, max } = field;
  useEffect(() => {
    const n = text === '' ? undefined : Number(text);
    if ((n === undefined ? '' : String(n)) === inUse) return;
    if (n !== undefined && !inRange(n, min, max)) return;
    const timer = setTimeout(() => {
      setSent(n === undefined ? '' : String(n));
      send.current(n);
    }, 350);
    return () => clearTimeout(timer);
  }, [text, inUse, min, max]);
  const wrong = text !== '' && !inRange(Number(text), min, max);
  return (
    <Field label={field.label} htmlFor={id} error={wrong ? rangeText(min, max) : null}>
      <Input id={id} type="number" inputMode="numeric" min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} />
    </Field>
  );
}

function OwnFilter({ field, value, onChange }: { field: ReportFilterField; value: unknown; onChange: (v: string[] | number | boolean | undefined) => void }) {
  const id = `report-own-${field.key}`;
  if (field.kind === 'BOOLEAN') return <Switch checked={value === true} onChange={(on) => onChange(on || undefined)} label={field.label} size="sm" />;
  if (field.kind === 'NUMBER') return <NumberFilter id={id} field={field} value={typeof value === 'number' ? value : undefined} onChange={onChange} />;
  const options = (field.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const list = Array.isArray(value) ? (value as string[]) : [];
  if (field.single)
    return (
      <Field label={field.label} htmlFor={id}>
        <Select id={id} value={list[0] ?? ''} onChange={(v) => onChange(v ? [v] : undefined)} placeholder={t('insights.reports.any')} options={options} />
      </Field>
    );
  return (
    <Field label={field.label}>
      <MultiSelect options={options} value={list} onChange={(v) => onChange(v.length ? v : undefined)} placeholder={t('insights.reports.any')} />
    </Field>
  );
}

type Row = ReportResult['rows'][number] & { total?: true };

function RunAnswer({
  def,
  s,
  res,
  ready,
  f,
  shownColumns,
  labelOfFilter,
  exportAction,
  onOpen,
}: {
  /** The rows behind a row are asked for: its key and its words. */
  onOpen: (key: string, name: string) => void;
  /** Too slow for the page: the way to a file. */
  exportAction?: ReactNode;
  def: ReportDefinition;
  s: ReportState;
  res: { data: ReportResult | undefined; stale: boolean; error: unknown; loading: boolean; reload: () => void };
  ready: boolean;
  f: CellFormat;
  shownColumns: ReportColumn[];
  labelOfFilter: (k: string) => string;
}) {
  const [q, setQ] = useState(s.q);
  // the address changed the search (Back, a link): the box shows it, so the timer below never writes the old one back.
  // A change that is the box's own search coming back is not taken over: a letter typed meanwhile stays (review RR5).
  const [seenQ, setSeenQ] = useState(s.q);
  const [sentQ, setSentQ] = useState<string | null>(null);
  if (seenQ !== s.q) {
    setSeenQ(s.q);
    // once only: the same search coming by Back or a link later is taken over
    setSentQ(null);
    if (s.q !== sentQ && q.trim() !== s.q) setQ(s.q);
  }
  // the search is sent a moment after typing stops
  useEffect(() => {
    if (q.trim() === s.q) return;
    const id = setTimeout(() => {
      setSentQ(q.trim().slice(0, 80));
      s.setQ(q);
    }, 350);
    return () => clearTimeout(id);
  }, [q, s]);
  // 429 TOO_MANY_RUNNING: this person runs `max` already (PERSON, e.g. other tabs) or the server is busy (SERVER); any
  // other 429 reads as the general "try again shortly"
  const busy = isCode(res.error, 'RATE_LIMITED');
  const busyOf = busy ? (((res.error as ApiError).details ?? {}) as { reason?: unknown; scope?: unknown; max?: unknown }) : {};
  const busyScope = busyOf.reason === 'TOO_MANY_RUNNING' && (busyOf.scope === 'PERSON' || busyOf.scope === 'SERVER') ? busyOf.scope : null;
  const fieldRefused = isCode(res.error, 'FORBIDDEN') && detailReason((res.error as ApiError).details) === 'FIELD_NOT_ALLOWED';
  const lost = isCode(res.error, 'NOT_FOUND');
  const a = res.data;
  // the order the rows are in: the chosen one, else the report's usual order (its column is marked too)
  const order = s.sort ?? tableOf(def, s.groupKey).defaultSort;
  // a page past the end (rows gone since the address was made): said so, with the way to the last page
  const rowName = (r: Row) => cellText(r.cells[a?.columns[0]?.key ?? ''], a?.columns[0] ?? { type: 'TEXT' }, f) ?? r.key;
  const pastEnd = !!a && a.rows.length === 0 && a.pagination.total > 0 && a.pagination.page > 1;
  const helpOf = (key: string) => shownColumns.find((c) => c.key === key)?.helpText ?? tableOf(def, s.groupKey).columns.find((c) => c.key === key)?.helpText ?? null;
  const rows: Row[] = a
    ? [
        ...a.rows,
        ...(Object.keys(a.totals.cells).length ? [{ key: '__total', cells: a.totals.cells, reasons: a.totals.reasons, changedSinceClosure: a.totals.changedSinceClosure, total: true as const }] : []),
      ]
    : [];
  // §4.2c: a chosen node's own figures, not the sum of the rows; the line and a sentence below the table say whose
  const whose = a ? totalsOf(a.totals.cells) : null;
  // the totals follow the caller's own area when the rows are nodes of a chosen level (§13.B6c)
  const ownArea = !whose && a?.subject === 'NODE' && s.values.level !== undefined;
  // nothing chosen and rows of teams or areas: the line adds the rows; who belongs to none of them is not in it (§13.B6c)
  const addsRows = !whose && !ownArea && !!a?.rows.length && Object.keys(a.totals.cells).length > 0 && a.subject === 'NODE';
  const columns: Column<Row>[] = (a?.columns ?? shownColumns).map((c, i) => ({
    key: c.key,
    header: c.label,
    headerExtra: <HelpTip label={c.label} text={helpOf(c.key)} />,
    sortable: c.sortable,
    align: isNumeric(c.type) ? 'right' : 'left',
    cell: (r) => {
      const blank = (r.cells[c.key] === null || r.cells[c.key] === undefined) && !r.reasons?.[c.key];
      if (r.total && whose && (c.key === whose.key || (i === 0 && blank))) return <span className="font-semibold">{t('insights.reports.totalOf', { name: whose.name })}</span>;
      if (r.total && ownArea && i === 0 && blank) return <span className="font-semibold">{t('insights.reports.totalOwnArea')}</span>;
      if (r.total && i === 0 && blank)
        return <span className="font-semibold">{tn('insights.reports.total', a?.pagination.total ?? 0)}</span>;
      const view = <ReportCellView value={r.cells[c.key]} column={c} reason={r.reasons?.[c.key]} f={f} />;
      return r.total ? <span className="font-semibold">{view}</span> : view;
    },
  }));
  if (columns[0] && rows.some((r) => r.changedSinceClosure)) {
    const first = columns[0];
    columns[0] = {
      ...first,
      cell: (r, i) => (
        <span className="flex flex-wrap items-center gap-1.5">
          {first.cell!(r, i)}
          {r.changedSinceClosure && <Badge tone="amber">{t('insights.reports.changedSinceClosure')}</Badge>}
        </span>
      ),
    };
  }
  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <SearchInput value={q} onChange={setQ} placeholder={t('insights.reports.searchRows')} className="w-full sm:w-64" />
      <ColumnChooser def={tableOf(def, s.groupKey)} chosen={s.columns} onChange={s.setColumns} />
      {s.groupKey && (
        <Button size="sm" variant="ghost" icon={Undo2} onClick={() => s.setGroup(null)}>
          {t('insights.reports.backToGroups')}
        </Button>
      )}
    </div>
  );
  if (!ready)
    return (
      <div aria-busy="true" data-testid="report-checking">
        <span className="sr-only" role="status">
          {t('insights.calculating')}
        </span>
        <div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />
      </div>
    );
  if (busy)
    return (
      <EmptyState
        icon={Timer}
        title={
          busyScope === 'PERSON' && typeof busyOf.max === 'number'
            ? tn('insights.reports.busy.PERSON', busyOf.max)
            : t(busyScope === 'SERVER' ? 'insights.reports.busy.SERVER' : 'insights.reports.busy')
        }
        description={t(busyScope === 'PERSON' ? 'insights.reports.busyHint.PERSON' : busyScope === 'SERVER' ? 'insights.reports.busyHint.SERVER' : 'insights.reports.busyHint')}
        action={
          <Button size="sm" icon={RefreshCcw} onClick={res.reload} data-testid="report-busy-retry">
            {t('common.retry')}
          </Button>
        }
      />
    );
  if (fieldRefused)
    return (
      <EmptyState
        icon={Columns3}
        title={t('insights.reports.sortRefused')}
        action={
          <Button
            size="sm"
            icon={RotateCcw}
            onClick={() => {
              const field = ((res.error as ApiError).details as { field?: unknown } | undefined)?.field;
              if (typeof field === 'string') s.forget(field);
              else s.setSort(null);
            }}
          >
            {t('insights.reports.sortDefault')}
          </Button>
        }
      />
    );
  if (periodNotAllowed(res.error))
    return (
      <div data-testid="report-period-whole">
        <EmptyState icon={CalendarClock} title={t('insights.reports.weekOrMonth')} description={t('insights.reports.weekOrMonthHint')} />
      </div>
    );
  if (lost) return <EmptyState icon={FileQuestion} title={t('insights.reports.choiceGone')} description={t('insights.reports.choiceGoneHint')} />;
  return (
    <InsightAnswer loading={res.loading && !a} error={res.error} onRetry={res.reload} exportAction={exportAction} skeleton={<div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />}>
      {a && (
        <div className="space-y-4">
          <Outdated stale={res.stale} className="space-y-4" testId="report-answer">
            <InsightNotes answer={{ asOf: a.asOf, generatedAt: a.generatedAt }} />
            {a.incomplete && (
              <div data-testid="report-incomplete" data-incomplete={a.incomplete}>
                <Callout tone="info" icon={CalendarClock}>
                  {t(a.incomplete === 'RETENTION' ? 'insights.reports.incomplete.RETENTION' : 'insights.reports.incomplete.BUILDING')}
                </Callout>
              </div>
            )}
            <Tiles a={a} labelOfFilter={labelOfFilter} />
            <ReportChart a={a} f={f} />
            {a.hiddenFields?.length ? (
              <p className="text-xs text-ink-3" data-testid="report-hidden-fields">
                {t('insights.reports.hiddenFields', { list: formatList(a.hiddenFields) })}
              </p>
            ) : null}
          </Outdated>
          <section aria-label={a.title} className="rounded-2xl border border-line" data-testid="report-table">
            <div className="border-b border-line p-3">{toolbar}</div>
            <Outdated stale={res.stale} quiet>
              {pastEnd ? (
                <EmptyState
                  compact
                  title={t('insights.reports.pastEnd')}
                  description={tn('insights.reports.pastEndHint', a.pagination.total)}
                  action={
                    <Button size="sm" onClick={() => s.setPage(Math.max(1, Math.ceil(a.pagination.total / a.pagination.pageSize)))} data-testid="report-last-page">
                      {t('insights.reports.lastPage')}
                    </Button>
                  }
                />
              ) : a.rows.length === 0 && !whose ? (
                <EmptyState compact title={t('insights.reports.noRows')} description={t('insights.reports.noRowsHint')} />
              ) : (
                <DataTable
                  rows={rows}
                  columns={columns}
                  rowKey={(r) => r.key}
                  sortMode="server"
                  sort={{ key: order.key, dir: order.dir === 'ASC' ? 'asc' : 'desc' }}
                  // after descending comes the usual order; when that is the descending one itself, the other direction
                  onSortChange={(x) => s.setSort(x ? { key: x.key, dir: x.dir === 'asc' ? 'ASC' : 'DESC' } : s.sort ? null : { key: order.key, dir: 'ASC' })}
                  onRowClick={def.detail && !s.groupKey ? (r) => {
                    if (r.total) return;
                    onOpen(r.key, rowName(r));
                    s.setGroup(r.key);
                  } : undefined}
                  rowLabel={
                    def.detail && !s.groupKey ? (r) => t('insights.reports.openGroup', { row: rowName(r) }) : undefined
                  }
                  rowClassName={(r) => (r.total ? 'bg-mint/60' : undefined)}
                  pageSize={1000}
                />
              )}
              {whose && !pastEnd && (
                <p className="border-t border-line px-4 py-2 text-xs text-ink-2" data-testid="report-totals-of">
                  {t(a.rows.length ? 'insights.reports.totalOfHint' : 'insights.reports.totalOfOnly', { name: whose.name })}
                </p>
              )}
              {addsRows && !pastEnd && (
                <p className="border-t border-line px-4 py-2 text-xs text-ink-2" data-testid="report-totals-rows">
                  {t('insights.reports.totalRowsHint')}
                </p>
              )}
              <HiddenPeople a={a} def={def} s={s} />
            </Outdated>
            {/* the pager stays usable while the next page loads (the focus stays on it); its count is dimmed */}
            <div className={cn('flex flex-wrap items-center justify-between gap-2 border-t border-line', res.stale && 'opacity-60')} data-testid="report-pager">
              {/* past the end the pager would name rows that do not exist ("201–2 of 2"); the note above leads back */}
              {pastEnd ? (
                <span />
              ) : (
                <Pager page={a.pagination.page} pageSize={a.pagination.pageSize} total={a.pagination.total} hasMore={a.pagination.page * a.pagination.pageSize < a.pagination.total} onPage={s.setPage} />
              )}
              <label className="flex items-center gap-2 px-4 py-2 text-xs text-ink-3">
                {t('insights.reports.pageSize')}
                <Select
                  selectSize="sm"
                  value={String(s.pageSize)}
                  onChange={(v) => s.setPageSize(Number(v))}
                  options={def.pageSizes.map((n) => ({ value: String(n), label: String(n) }))}
                  className="w-20"
                />
              </label>
            </div>
          </section>
        </div>
      )}
    </InsightAnswer>
  );
}

/** Why people are missing in the list (P11-C64): one sentence each, in the server's order, at the totals. */
function HiddenPeople({ a, def, s }: { a: ReportResult; def: ReportDefinition; s: ReportState }) {
  const why = a.hiddenPeopleWhy ?? [];
  if (!why.length) return null;
  return (
    <ul className="space-y-1 border-t border-line px-4 py-2 text-xs text-ink-2" data-testid="report-hidden-people">
      {why.map((w) => (
        <li key={w} className="flex flex-wrap items-center gap-2" data-why={w}>
          <span>{t(w === 'LEFT' ? 'insights.reports.hiddenWhy.LEFT' : 'insights.reports.hiddenWhy.NOT_VISIBLE')}</span>
          {w === 'LEFT' && def.includeInactive && !s.includeInactive && (
            <Button size="xs" variant="ghost" onClick={() => s.setIncludeInactive(true)} data-testid="report-show-left">
              {t('insights.reports.showLeft')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Tiles({ a, labelOfFilter }: { a: ReportResult; labelOfFilter: (k: string) => string }) {
  if (!a.tiles.length) return null;
  return (
    <section aria-label={t('insights.reports.tiles')} className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {a.tiles.map((k) => (
          <KpiTile key={k.code} value={k} currency={a.currency} />
        ))}
      </div>
      {a.tilesIgnore?.length ? (
        <ul className="text-xs text-ink-3" data-testid="report-tiles-ignore">
          {a.tilesIgnore.map((k) => (
            <li key={k}>{t('insights.reports.tilesIgnore', { filter: labelOfFilter(k) })}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

const plotted = (v: string | null) => (v === null ? null : +v);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A point named by a day (yyyy-mm-dd) is shown as the organization writes dates. */
const pointLabel = (label: string, f: CellFormat) => (ISO_DAY.test(label) ? f.date(label) : label);

function ReportChart({ a, f }: { a: ReportResult; f: CellFormat }) {
  const c = a.chart;
  if (!c || !c.points.length || !c.series.length) return null;
  const table = {
    columns: ['', ...c.series.map((x) => x.label)],
    rows: c.points.map((p) => [pointLabel(p.label, f), ...c.series.map((x, i) => cellText(p.values[i] ?? null, x, f) ?? '—')]),
  };
  const series = c.series.map((x, i) => ({ key: x.key, label: x.label, color: SERIES[i % SERIES.length] }));
  const data = c.points.map((p) => ({ x: pointLabel(p.label, f), ...Object.fromEntries(c.series.map((x, i) => [x.key, plotted(p.values[i] ?? null)])) }));
  // a share is drawn only of the parts that have a value; a part without one is named, never drawn as 0
  const share = c.points.flatMap((p, i) => {
    const value = plotted(p.values[0] ?? null);
    return value === null ? [] : [{ key: p.key, label: pointLabel(p.label, f), value, color: SERIES[i % SERIES.length] }];
  });
  const noValue = c.kind === 'SHARE' ? c.points.filter((p) => plotted(p.values[0] ?? null) === null).map((p) => pointLabel(p.label, f)) : [];
  // a kind this web does not know is drawn as bars
  const chart: ReactNode =
    c.kind === 'SHARE' ? (
      share.length ? (
        <DonutChart data={share} />
      ) : null
    ) : c.kind === 'LINE' ? (
      <LineChartX data={data} xKey="x" series={series} />
    ) : (
      <BarChartX data={data} xKey="x" series={series} />
    );
  return (
    <ChartCard title={a.title} table={table}>
      {chart}
      {noValue.length > 0 && (
        <p className="mt-2 text-xs text-ink-3" data-testid="report-chart-no-value">
          {t('insights.reports.chartNoValue', { list: formatList(noValue) })}
        </p>
      )}
    </ChartCard>
  );
}

/** Which columns the run asks for; none chosen = the report's default columns. */
function ColumnChooser({ def, chosen, onChange }: { def: Pick<ReportDefinition, 'columns' | 'defaultColumns'>; chosen: string[] | null; onChange: (cols: string[] | null) => void }) {
  const current = chosen ?? def.defaultColumns;
  const list = useRef<HTMLFieldSetElement>(null);
  const toggle = (k: string) => {
    const next = current.includes(k) ? current.filter((x) => x !== k) : def.columns.map((c) => c.key).filter((x) => x === k || current.includes(x));
    if (next.length) onChange(next);
  };
  const resetColumns = () => {
    // the button goes away with the choice: the keyboard stays in the list
    list.current?.querySelector<HTMLElement>('input:not([disabled])')?.focus();
    onChange(null);
  };
  return (
    <Popover
      align="start"
      width={280}
      trigger={(p) => (
        <Button size="sm" variant="secondary" icon={Columns3} {...p} data-testid="report-columns">
          {t('insights.reports.columns', { n: current.length })}
        </Button>
      )}
    >
      <fieldset ref={list} className="p-3">
        <legend className="mb-1 text-xs font-semibold text-ink-2">{t('insights.reports.columnsTitle')}</legend>
        {def.columns.map((c) => (
          <div key={c.key} className="py-0.5">
            <Checkbox checked={current.includes(c.key)} onChange={() => toggle(c.key)} label={c.label} disabled={current.length === 1 && current.includes(c.key)} />
          </div>
        ))}
        {chosen && (
          <Button size="xs" variant="ghost" icon={RotateCcw} onClick={resetColumns} className="mt-2" data-testid="report-columns-default">
            {t('insights.reports.columnsDefault')}
          </Button>
        )}
      </fieldset>
    </Popover>
  );
}
