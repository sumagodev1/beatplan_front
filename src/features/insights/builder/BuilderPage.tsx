/**
 * Phase 11 §5 (W5): the report builder, `/org/reports/builder` — a question about one kind of data, put together from
 * what the server says I may use (`GET /reports/datasets…`): period, columns or groups with totals, related records,
 * filters, order, chart. "Show result" asks the server; nothing is asked while the question is being changed, and the
 * last answer stays below, marked as outdated.
 *
 * - `?view=<id>` opens a saved view for changing; `?data=<key>` starts with a kind of data. A view with values withheld
 *   from me opens with those filters to be filled in again: I can only save it as a new view (or take a copy).
 *   Somebody saved it meanwhile: said in a line with a button; what I have not saved stays until I press it.
 * - What is missing is said at its place and nothing is sent; what the server refuses (`path`) appears at the same places.
 * - Leaving with an unsaved question asks first. Saving, sharing and copying: ViewActions. A file: FileExportDialog with
 *   the question of the last answer.
 * - States: loading, no permission, module off, nothing to build on, error with Retry, busy (429), too slow (503).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, BarChart3, Database, FileDown, Plus, X } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { t, type MessageKey } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Button, Callout, Card, Checkbox, EmptyState, Field, IconButton, Input, PageHeader, Segmented, Select } from '@/components/ui';
import { ServerFieldErrors } from '@/components/ui';
import { platformErrorView } from '@/features/platform/errors';
import { useUnsavedGuard } from '@/features/studio/unsaved';
import { FileExportDialog } from '../exports/FileExportDialog';
import { InsightAnswer } from '../InsightAnswer';
import { PeriodPicker } from '../PeriodPicker';
import type { Period } from '../types';
import { Outdated, useAnswer } from '../useAnswer';
import { builderApi, type BuilderApi } from './api';
import { FilterEditor } from './FilterEditor';
import { chartSeriesOf, emptyQuery, fieldOf, functionsOf, isDateType, isGrouped, isWithheld, move, newFilter, problemsOf, queryOfView, removeTotal, requestOf, sortKeysOf, tidy, type Problems } from './model';
import { ResultView } from './ResultView';
import { BUILDER_LIMITS, CHART_KINDS, GROUP_BUCKETS, type AggregateFn, type BuilderDataset, type BuilderField, type ChartKind, type GroupBucket, type ReportQuery, type SavedView } from './schemas';
import { ViewActions } from './ViewActions';
import { questionWords } from './words';

export interface BuilderPageProps {
  api?: BuilderApi;
  exportsPath?: string;
}

export default function BuilderPage({ api = builderApi, exportsPath = '/org/reports/exports' }: BuilderPageProps) {
  const [search, setSearch] = useSearchParams();
  const viewId = search.get('view');
  const dataKey = search.get('data');
  const list = useAsync(() => api.datasets(), []);
  const view = useAsync(viewId ? () => api.view(viewId) : null, [viewId]);
  const saved = view.data?.id === viewId ? view.data : undefined;
  // deleted or taken away while my unsaved work stays on screen: its name goes
  const [gone, setGone] = useState<string | null>(null);
  // renamed here: the answer to the change has the new name, the view as read has the old one
  const [named, setNamed] = useState<SavedView | null>(null);
  const viewName = named && saved && named.id === saved.id && named.version > saved.version ? named.name : saved?.name;
  const wanted = viewId ? (saved ? (queryOfView(saved.query)?.dataset ?? null) : null) : dataKey;
  const data = useAsync(wanted ? () => api.dataset(wanted) : null, [wanted]);
  const start = (key: string) => setSearch(key ? { data: key } : {});
  const header = (
    <PageHeader
      icon={BarChart3}
      title={t('route.org.reports.builder')}
      description={t('insights.builder.description')}
      breadcrumbs={[{ label: t('insights.reports.title'), to: '/org/reports' }, { label: (gone === viewId ? undefined : viewName) ?? t('route.org.reports.builder') }]}
    />
  );
  const ready = data.data && data.data.key === wanted ? data.data : null;
  // loading again in the background (every save does it) may fail: what is on screen, and unsaved work in it, stays
  const error = (list.data ? null : list.error) ?? (saved ? null : view.error) ?? (ready ? null : data.error);
  const [round, setRound] = useState(0);
  return (
    <>
      {header}
      <InsightAnswer
        loading={(list.loading && !list.data) || (Boolean(viewId) && view.loading && !saved) || (Boolean(wanted) && !ready)}
        error={error}
        empty={Boolean(list.data && !list.data.length)}
        onRetry={() => {
          if (list.error) list.reload();
          if (view.error) view.reload();
          if (data.error) data.reload();
        }}
        emptyTitle={t('insights.builder.noData')}
        emptyHint={t('insights.builder.noDataHint')}
        skeleton={<div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />}
      >
        {viewId && saved && !queryOfView(saved.query) ? (
          <EmptyState title={t('insights.builder.notHere')} description={t('insights.builder.notHereHint')} />
        ) : ready ? (
          <Builder
            // another view or other data starts afresh; a newer version of the same view only when asked for
            key={`${saved?.id ?? ''}:${round}:${ready.key}`}
            onNewer={() => setRound(round + 1)}
            onStale={view.reload}
            onGone={() => setGone(viewId)}
            onSaved={setNamed}
            datasets={list.data ?? []}
            d={ready}
            saved={saved ?? null}
            onDataset={start}
            api={api}
            exportsPath={exportsPath}
          />
        ) : (
          <Card className="p-4">
            <DataPicker datasets={list.data ?? []} value="" onChange={start} />
          </Card>
        )}
      </InsightAnswer>
    </>
  );
}

function DataPicker({ datasets, value, onChange }: { datasets: readonly { key: string; label: string; kind: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <Field label={t('insights.builder.data')} hint={value ? undefined : t('insights.builder.dataHint')} className="max-w-md">
      <Select
        value={value}
        onChange={onChange}
        placeholder={value ? undefined : t('insights.builder.choose')}
        options={datasets.map((x) => ({ value: x.key, label: x.kind === 'RECORD' ? t('insights.builder.ownRecords', { name: x.label }) : x.label }))}
        data-testid="builder-data"
      />
    </Field>
  );
}

function Builder({ datasets, d, saved, onNewer, onStale, onGone, onSaved, onDataset, api, exportsPath }: { datasets: readonly { key: string; label: string; kind: string }[]; d: BuilderDataset; saved: SavedView | null; onNewer: () => void; onStale: () => void; onGone: () => void; onSaved: (v: SavedView) => void; onDataset: (k: string) => void; api: BuilderApi; exportsPath: string }) {
  const perms = usePerms();
  const navigate = useNavigate();
  const today = orgDayOf();
  const [start] = useState<ReportQuery>(() => (saved ? (queryOfView(saved.query) ?? emptyQuery(d.key)) : emptyQuery(d.key)));
  const [view, setView] = useState(saved);
  const [base, setBase] = useState<ReportQuery>(start);
  const [q, setQ] = useState<ReportQuery>(start);
  const [grouped, setGrouped] = useState(() => isGrouped(start));
  const [tried, setTried] = useState(false);
  const [asked, setAsked] = useState<{ query: ReportQuery; page: number; pageSize: 25 | 50 | 100 } | null>(null);
  const [file, setFile] = useState(false);
  // a view just saved (or deleted) leaves for its own address without the question about unsaved work: the guard learns
  // first that nothing is lost, and only then the page goes on (going at once showed the question for a moment)
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  const change = (next: ReportQuery) => setQ(tidy(next, d));
  const request = useMemo(() => requestOf(q, d), [q, d]);
  const problems: Problems = useMemo(() => {
    const p = problemsOf(q, d);
    if (grouped && !isGrouped(q)) {
      delete p.columns;
      p.groupBy = 'insights.builder.need.groups';
    }
    return p;
  }, [q, d, grouped]);
  const ok = Object.keys(problems).length === 0;
  const said = (path: string) => (tried && problems[path] ? t(problems[path]) : undefined);
  const dirty = JSON.stringify(request) !== JSON.stringify(requestOf(base, d));
  const guard = useUnsavedGuard(dirty && leaveTo === null);
  useEffect(() => {
    if (leaveTo !== null) void navigate(leaveTo);
  }, [leaveTo, navigate]);

  const question = asked ? JSON.stringify(asked) : '';
  const res = useAnswer(asked ? () => api.query(asked) : null, question);
  // the question on screen is another one than the answer's
  const changed = Boolean(asked) && JSON.stringify(asked!.query) !== JSON.stringify(request);
  const serverFields = res.error instanceof ApiError && res.error.code === 'VALIDATION_FAILED' && !changed ? platformErrorView(res.error).fields : undefined;
  const run = () => {
    setTried(true);
    if (!ok) return;
    const next = { query: request, page: 1, pageSize: asked?.pageSize ?? (50 as const) };
    if (JSON.stringify(next) === question) res.reload();
    else setAsked(next);
  };
  const title = view?.name ?? d.label;
  const mayExport = perms.has('report.export.run');

  return (
    <div className="space-y-4">
      {guard}
      <ServerFieldErrors messages={serverFields}>
        <form
          className="space-y-3"
          aria-label={t('insights.builder.question')}
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <DataPicker datasets={datasets} value={d.key} onChange={onDataset} />
            <div className="flex flex-wrap items-center gap-2" data-testid="builder-view-actions">
              <ViewActions
                view={view}
                current={ok ? { source: 'BUILDER', query: request } : null}
                dirty={dirty}
                defaultName={d.label}
                api={api}
                onStale={onStale}
                onView={(v, savedQuery) => {
                  if (v.id === view?.id) {
                    // the question that was saved is now the view's; a rename or share leaves my unsaved work as it is
                    if (savedQuery) setBase(savedQuery as ReportQuery);
                    // the answer to a change does not say what is withheld from me: that was read with the view
                    setView({ ...v, withheld: view.withheld });
                    onSaved(v);
                    return;
                  }
                  setLeaveTo(`/org/reports/builder?view=${encodeURIComponent(v.id)}`);
                }}
                // the view is gone, my unsaved work is not: it stays here as a question without a view
                onDeleted={() => {
                  if (!dirty) return setLeaveTo(`/org/reports?tab=${view && !view.mine ? 'shared' : 'mine'}`);
                  setView(null);
                  onGone();
                }}
              />
            </div>
          </div>
          {saved && view && saved.id === view.id && saved.version > view.version && (
            <Callout
              tone="warning"
              action={
                <Button size="sm" variant="secondary" onClick={onNewer} data-testid="builder-load-newer">
                  {t('insights.dash.loadNewer')}
                </Button>
              }
            >
              <span data-testid="builder-newer">{t('insights.builder.newer')}</span>
            </Callout>
          )}
          {view?.withheld && (
            <Callout tone="info">
              <span data-testid="builder-withheld-note">{t(view.mine ? 'insights.builder.withheldNoteMine' : 'insights.builder.withheldNote')}</span>
            </Callout>
          )}

          <Section title={t('insights.builder.period')} hint={d.dateFields.length ? undefined : t('insights.builder.noPeriod')}>
            {d.dateFields.length > 0 && <PeriodPart d={d} q={q} onChange={change} today={today} />}
          </Section>

          <Section title={t('insights.builder.show')} hint={t(grouped ? 'insights.builder.showGroupsHint' : 'insights.builder.showRowsHint')}>
            <Segmented
              size="sm"
              ariaLabel={t('insights.builder.show')}
              value={grouped ? 'GROUPS' : 'ROWS'}
              onChange={(v) => {
                setGrouped(v === 'GROUPS');
                change(v === 'GROUPS' ? { ...q, columns: [], aggregates: q.aggregates.length ? q.aggregates : [{ fn: 'COUNT' }] } : { ...q, groupBy: [], aggregates: [] });
              }}
              options={[
                { key: 'ROWS', label: t('insights.builder.rows') },
                { key: 'GROUPS', label: t('insights.builder.groups') },
              ]}
            />
            {grouped ? <GroupsPart d={d} q={q} onChange={change} said={said} /> : <ColumnsPart d={d} q={q} onChange={change} problem={said('columns')} />}
          </Section>

          {d.relations.length > 0 && (
            <Section title={t('insights.builder.related')} hint={t('insights.builder.relatedHint')}>
              <RollupsPart d={d} q={q} onChange={change} said={said} api={api} />
            </Section>
          )}

          <Section title={t('insights.builder.filters')} hint={t('insights.builder.filtersHint')}>
            <div className="space-y-2">
              {q.filters.map((x, i) => (
                <FilterEditor
                  key={i}
                  number={i + 1}
                  dataset={d.key}
                  fields={d.fields}
                  value={x}
                  path={`filters.${i}`}
                  problem={isWithheld(x.value) ? undefined : said(`filters.${i}.value`)}
                  onChange={(v) => change({ ...q, filters: q.filters.map((z, j) => (j === i ? v : z)) })}
                  onRemove={() => change({ ...q, filters: q.filters.filter((_, j) => j !== i) })}
                  api={api}
                />
              ))}
              {q.filters.length < BUILDER_LIMITS.filters && d.fields[0] && (
                <Button size="sm" variant="ghost" icon={Plus} onClick={() => change({ ...q, filters: [...q.filters, newFilter(d.fields[0]!)] })} data-testid="builder-add-filter">
                  {t('insights.builder.addFilter')}
                </Button>
              )}
            </div>
          </Section>

          <Section title={t('insights.builder.order')}>
            <SortPart d={d} q={q} onChange={change} />
          </Section>

          {grouped && q.groupBy.length > 0 && chartSeriesOf(q, d).length > 0 && (
            <Section title={t('insights.builder.chart')}>
              <ChartPart d={d} q={q} onChange={change} problem={said('chart.y')} />
            </Section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" loading={res.loading} data-testid="builder-run">
              {t('insights.builder.run')}
            </Button>
            {mayExport && res.current && !changed && !res.current.restricted && (
              <Button variant="secondary" icon={FileDown} onClick={() => setFile(true)} data-testid="builder-export">
                {t('insights.export.dialog.open')}
              </Button>
            )}
            {tried && !ok && (
              <p role="alert" className="text-sm text-red-700" data-testid="builder-problems">
                {t('insights.builder.incomplete')}
              </p>
            )}
            {changed && res.data && ok && (
              <p role="status" className="text-xs text-ink-2" data-testid="builder-changed">
                {t('insights.builder.changed')}
              </p>
            )}
          </div>
        </form>
        <section aria-label={t('insights.builder.result')}>
          {!asked ? (
            <EmptyState compact icon={Database} title={t('insights.builder.notAsked')} description={t('insights.builder.notAskedHint')} />
          ) : (
            <BuilderAnswer res={res} reload={res.reload}>
              {res.data && (
                <Outdated stale={res.stale}>
                  <div className={cn(changed && 'opacity-70')}>
                    <ResultView result={res.data} title={title} chart={asked.query.chart} withheld={view?.withheld} onPage={(page) => setAsked({ ...asked, page })} onPageSize={(pageSize) => setAsked({ ...asked, page: 1, pageSize })} />
                  </div>
                </Outdated>
              )}
            </BuilderAnswer>
          )}
        </section>
      </ServerFieldErrors>
      {file && asked && (
        <FileExportDialog
          open
          onClose={() => setFile(false)}
          name={title}
          subject={{ source: { query: asked.query as unknown as Record<string, unknown> } }}
          filterWords={questionWords(asked.query, d)}
          rows={res.current?.total ?? null}
          exportsPath={exportsPath}
        />
      )}
    </div>
  );
}

/** The states of a run that the builder says in its own words: a field closed to me, an id outside my access. */
export function BuilderAnswer({ res, reload, children }: { res: { data: unknown; error: unknown; loading: boolean }; reload: () => void; children: ReactNode }) {
  const e = res.error;
  const code = e instanceof ApiError ? e.code : null;
  const d = (e instanceof ApiError ? ((e.details ?? {}) as { reason?: unknown; label?: unknown }) : {}) as { reason?: unknown; label?: unknown };
  if (code === 'FORBIDDEN' && d.reason === 'FIELD_NOT_ALLOWED')
    return <EmptyState title={t('insights.builder.fieldClosed', { field: typeof d.label === 'string' && d.label !== 'a field' ? d.label : t('insights.builder.aField') })} description={t('insights.builder.fieldClosedHint')} />;
  if (code === 'NOT_FOUND') return <EmptyState title={t('insights.reports.choiceGone')} description={t('insights.builder.outside')} />;
  if (code === 'VALIDATION_FAILED') {
    // what stands at a field of the form is said there; the rest (and that there is something to correct) here
    const v = platformErrorView(e);
    return (
      <Callout tone="danger" title={t('insights.builder.refused')}>
        <ul className="list-disc pl-4" data-testid="builder-refused">
          {[...new Set(Object.values(v.fields ?? { x: v.message }))].map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </Callout>
    );
  }
  return (
    <InsightAnswer loading={res.loading && !res.data} error={e} onRetry={reload} skeleton={<div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />}>
      {children}
    </InsightAnswer>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <fieldset className="min-w-0 rounded-2xl border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-ink-1">{title}</legend>
      {hint && <p className="mb-2 text-xs text-ink-2">{hint}</p>}
      <div className="space-y-2">{children}</div>
    </fieldset>
  );
}

const ALL = 'ALL';
type PartProps = { d: BuilderDataset; q: ReportQuery; onChange: (q: ReportQuery) => void };

function PeriodPart({ d, q, onChange, today }: PartProps & { today: string }) {
  const setPeriod = (p: Period) => {
    if ('periodId' in p) return;
    onChange({ ...q, period: p });
  };
  // without a period the server takes the data's usual one (if it has one)
  const usual = d.defaultPeriod;
  const mode = q.period ? 'CHOSEN' : ALL;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={t('insights.builder.periodMode')}>
        <Select
          selectSize="sm"
          value={mode}
          onChange={(v) => {
            if (v === ALL) {
              const { period: _p, ...rest } = q;
              onChange(rest);
            } else onChange({ ...q, period: { preset: usual ?? 'THIS_MONTH' } });
          }}
          options={[
            { value: ALL, label: usual ? t('insights.builder.usualPeriod', { period: t(`insights.period.${usual}` as MessageKey) }) : t('insights.builder.allTime') },
            { value: 'CHOSEN', label: t('insights.builder.choosePeriod') },
          ]}
          data-testid="builder-period-mode"
        />
      </Field>
      {q.period && <PeriodPicker value={q.period} onChange={setPeriod} today={today} />}
      {d.dateFields.length > 1 && (
        <Field label={t('insights.builder.dateField')} path="dateField">
          <Select
            selectSize="sm"
            value={q.dateField ?? d.defaultDateField ?? d.dateFields[0]}
            onChange={(k) => {
              const { dateField: _d, ...rest } = q;
              onChange(k === (d.defaultDateField ?? d.dateFields[0]) ? rest : { ...rest, dateField: k });
            }}
            options={d.dateFields.map((k) => ({ value: k, label: fieldOf(d, k)?.label ?? k }))}
          />
        </Field>
      )}
    </div>
  );
}

/** Up, down and remove for an entry of a list, by keyboard and mouse the same. */
function RowTools({ name, at, count, onMove, onRemove }: { name: string; at: number; count: number; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  return (
    <span className="ml-auto inline-flex items-center">
      <IconButton size="sm" icon={ArrowUp} label={t('insights.builder.moveUp', { name })} disabled={at === 0} onClick={() => onMove(-1)} />
      <IconButton size="sm" icon={ArrowDown} label={t('insights.builder.moveDown', { name })} disabled={at === count - 1} onClick={() => onMove(1)} />
      <IconButton size="sm" icon={X} label={t('insights.builder.removeNamed', { name })} onClick={onRemove} />
    </span>
  );
}

function AddField({ fields, label, onAdd, testId }: { fields: readonly BuilderField[]; label: string; onAdd: (key: string) => void; testId: string }) {
  if (!fields.length) return null;
  return <Select selectSize="sm" className="w-full sm:w-64" aria-label={label} value="" placeholder={label} onChange={(k) => k && onAdd(k)} options={fields.map((f) => ({ value: f.key, label: f.label }))} data-testid={testId} />;
}

function ColumnsPart({ d, q, onChange, problem }: PartProps & { problem?: string }) {
  const free = d.fields.filter((f) => !q.columns.some((c) => c.field === f.key));
  return (
    <div className="space-y-2">
      <ol className="space-y-1" data-testid="builder-columns">
        {q.columns.map((c, i) => {
          const name = fieldOf(d, c.field)?.label ?? t('insights.builder.fieldGone');
          return (
            <li key={c.field} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2 py-1">
              <span className="min-w-32 text-[13px] font-medium">{name}</span>
              <OwnName value={c.label} name={name} onChange={(label) => onChange({ ...q, columns: q.columns.map((z, j) => (j === i ? { ...z, label } : z)) })} />
              <RowTools name={name} at={i} count={q.columns.length} onMove={(by) => onChange({ ...q, columns: move(q.columns, i, by) })} onRemove={() => onChange({ ...q, columns: q.columns.filter((_, j) => j !== i) })} />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {q.columns.length < BUILDER_LIMITS.columns && <AddField fields={free} label={t('insights.builder.addColumn')} testId="builder-add-column" onAdd={(field) => onChange({ ...q, columns: [...q.columns, { field }] })} />}
        {q.columns.length === 0 && (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...q, columns: d.fields.filter((f) => f.sensitivity === 'NONE').slice(0, BUILDER_LIMITS.columns).map((f) => ({ field: f.key })) })} data-testid="builder-all-columns">
            {t('insights.builder.allColumns')}
          </Button>
        )}
      </div>
      {problem && <Problem text={problem} />}
    </div>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="text-xs text-red-700">
    {text}
  </p>
);

/** A name of my own for a column; empty = the usual name. */
function OwnName({ value, name, onChange }: { value: string | undefined; name: string; onChange: (v: string | undefined) => void }) {
  return <Input inputSize="sm" className="w-40" maxLength={BUILDER_LIMITS.name} value={value ?? ''} aria-label={t('insights.builder.ownName', { name })} placeholder={t('insights.builder.ownNameHint')} onChange={(e) => onChange(e.target.value || undefined)} />;
}

function GroupsPart({ d, q, onChange, said }: PartProps & { said: (path: string) => string | undefined }) {
  const free = d.fields.filter((f) => f.groupable && !q.groupBy.some((g) => g.field === f.key));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-ink-2">{t('insights.builder.groupBy')}</h3>
        <ol className="space-y-1" data-testid="builder-groups">
          {q.groupBy.map((g, i) => {
            const f = fieldOf(d, g.field);
            const name = f?.label ?? t('insights.builder.fieldGone');
            return (
              <li key={g.field} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2 py-1">
                <span className="text-[13px] font-medium">{name}</span>
                {f && isDateType(f.type) && (
                  <Select
                    selectSize="sm"
                    className="w-28"
                    aria-label={t('insights.builder.bucketOf', { name })}
                    value={g.bucket ?? 'DAY'}
                    onChange={(b) => onChange({ ...q, groupBy: q.groupBy.map((z, j) => (j === i ? { ...z, bucket: b as GroupBucket } : z)) })}
                    options={GROUP_BUCKETS.map((b) => ({ value: b, label: t(`insights.builder.bucket.${b}`) }))}
                  />
                )}
                <RowTools name={name} at={i} count={q.groupBy.length} onMove={(by) => onChange({ ...q, groupBy: move(q.groupBy, i, by) })} onRemove={() => onChange({ ...q, groupBy: q.groupBy.filter((_, j) => j !== i) })} />
              </li>
            );
          })}
        </ol>
        {q.groupBy.length < BUILDER_LIMITS.groupBy && <AddField fields={free} label={t('insights.builder.addGroup')} testId="builder-add-group" onAdd={(field) => onChange({ ...q, groupBy: [...q.groupBy, { field }] })} />}
        {said('groupBy') && <Problem text={said('groupBy')!} />}
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-ink-2">{t('insights.builder.totals')}</h3>
        <ol className="space-y-1" data-testid="builder-totals">
          {q.aggregates.map((a, i) => (
            <li key={i}>
              <TotalRow
                fields={d.fields}
                value={a}
                path={`aggregates.${i}`}
                number={i + 1}
                problem={said(`aggregates.${i}.field`)}
                onChange={(v) => onChange({ ...q, aggregates: q.aggregates.map((z, j) => (j === i ? { ...z, ...v } : z)) })}
                onRemove={() => onChange(removeTotal(q, 'aggregates', i))}
              />
            </li>
          ))}
        </ol>
        {q.aggregates.length < BUILDER_LIMITS.aggregates && (
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange({ ...q, aggregates: [...q.aggregates, { fn: 'COUNT' }] })} data-testid="builder-add-total">
            {t('insights.builder.addTotal')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** One total: "Number of records", or a function over a field that takes it. */
function TotalRow({
  fields,
  value: a,
  path,
  number,
  problem,
  onChange,
  onRemove,
  functions,
}: {
  fields: readonly BuilderField[];
  value: { fn: AggregateFn; field?: string; label?: string };
  path: string;
  number: number;
  problem?: string;
  onChange: (v: { fn: AggregateFn; field?: string; label?: string }) => void;
  onRemove: () => void;
  functions?: readonly AggregateFn[];
}) {
  const all: readonly AggregateFn[] = functions ?? ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'];
  const takes = (fn: AggregateFn) => fields.filter((f) => functionsOf(f).includes(fn));
  const fns = all.filter((fn) => fn === 'COUNT' || takes(fn).length > 0);
  const name = t('insights.builder.totalNo', { n: String(number) });
  return (
    <div role="group" aria-label={name} className="flex flex-wrap items-start gap-2 rounded-lg border border-line px-2 py-1">
      <Field path={`${path}.fn`}>
        <Select
          selectSize="sm"
          className="w-44"
          aria-label={t('insights.builder.totalFn', { name })}
          value={a.fn}
          onChange={(v) => {
            const fn = v as AggregateFn;
            const keep = fn !== 'COUNT' && a.field && takes(fn).some((f) => f.key === a.field) ? a.field : undefined;
            onChange({ fn, field: keep, label: a.label });
          }}
          options={fns.map((fn) => ({ value: fn, label: t(`insights.builder.fn.${fn}`) }))}
        />
      </Field>
      {a.fn !== 'COUNT' && (
        <Field path={`${path}.field`} error={problem}>
          <Select
            selectSize="sm"
            className="w-44"
            aria-label={t('insights.builder.totalField', { name })}
            value={a.field ?? ''}
            placeholder={t('insights.builder.chooseField')}
            onChange={(field) => onChange({ ...a, field: field || undefined })}
            options={takes(a.fn).map((f) => ({ value: f.key, label: f.label }))}
          />
        </Field>
      )}
      <OwnName value={a.label} name={name} onChange={(label) => onChange({ ...a, label })} />
      <IconButton size="sm" icon={X} label={t('insights.builder.removeNamed', { name })} onClick={onRemove} className="ml-auto" />
    </div>
  );
}

/** §5.5: totals over the related records of each row or group, one level deep, with their own filters. */
function RollupsPart({ d, q, onChange, said, api }: PartProps & { said: (path: string) => string | undefined; api: BuilderApi }) {
  const set = (i: number, v: Partial<ReportQuery['rollups'][number]>) => onChange({ ...q, rollups: q.rollups.map((r, j) => (j === i ? { ...r, ...v } : r)) });
  return (
    <div className="space-y-2" data-testid="builder-rollups">
      {q.rollups.map((r, i) => {
        const rel = d.relations.find((x) => x.key === r.relation);
        const filters = r.filters ?? [];
        return (
          <div key={i} className="space-y-2 rounded-xl border border-line p-2">
            <Field label={t('insights.builder.relation')} path={`rollups.${i}.relation`} className="max-w-xs">
              <Select selectSize="sm" value={r.relation} onChange={(relation) => set(i, { relation, fn: 'COUNT', field: undefined, filters: undefined })} options={d.relations.map((x) => ({ value: x.key, label: x.label }))} />
            </Field>
            {rel && (
              <>
                <TotalRow fields={rel.fields} value={r} path={`rollups.${i}`} number={i + 1} problem={said(`rollups.${i}.field`)} functions={['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']} onChange={(v) => set(i, v)} onRemove={() => onChange(removeTotal(q, 'rollups', i))} />
                {filters.map((x, j) => (
                  <FilterEditor
                    key={j}
                    number={j + 1}
                    dataset={rel.dataset}
                    fields={rel.fields}
                    value={x}
                    path={`rollups.${i}.filters.${j}`}
                    problem={said(`rollups.${i}.filters.${j}.value`)}
                    onChange={(v) => set(i, { filters: filters.map((z, k) => (k === j ? v : z)) })}
                    onRemove={() => set(i, { filters: filters.filter((_, k) => k !== j) })}
                    api={api}
                  />
                ))}
                {filters.length < BUILDER_LIMITS.rollupFilters && rel.fields[0] && (
                  <Button size="sm" variant="ghost" icon={Plus} onClick={() => set(i, { filters: [...filters, newFilter(rel.fields[0]!)] })}>
                    {t('insights.builder.addRelatedFilter')}
                  </Button>
                )}
              </>
            )}
          </div>
        );
      })}
      {q.rollups.length < BUILDER_LIMITS.rollups && (
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange({ ...q, rollups: [...q.rollups, { relation: d.relations[0]!.key, fn: 'COUNT' }] })} data-testid="builder-add-rollup">
          {t('insights.builder.addRelated')}
        </Button>
      )}
    </div>
  );
}

/** The name of a shown value: a field, "Total 1 (Sum of …)", a related total. */
function outputName(q: ReportQuery, d: BuilderDataset, key: string): string {
  const total = /^(aggregate|rollup):(\d+)$/.exec(key);
  if (!total) return fieldOf(d, key)?.label ?? t('insights.builder.fieldGone');
  const n = Number(total[2]);
  const x = total[1] === 'aggregate' ? q.aggregates[n] : q.rollups[n];
  if (!x) return key;
  if (x.label) return x.label;
  const rel = 'relation' in x ? d.relations.find((r) => r.key === x.relation) : undefined;
  const field = (rel?.fields ?? d.fields).find((f) => f.key === x.field);
  const fn = t(`insights.builder.fn.${x.fn}`);
  const base = field ? t('insights.builder.fnOf', { fn, field: field.label }) : fn;
  return rel ? t('insights.builder.relatedOf', { relation: rel.label, total: base }) : base;
}

function SortPart({ d, q, onChange }: PartProps) {
  const keys = sortKeysOf(q, d);
  const free = keys.filter((k) => !q.sort.some((s) => s.by === k));
  if (!keys.length) return <p className="text-xs text-ink-3">{t('insights.builder.orderLater')}</p>;
  return (
    <div className="space-y-2">
      <ol className="space-y-1" data-testid="builder-order">
        {q.sort.map((s, i) => {
          const name = outputName(q, d, s.by);
          return (
            <li key={s.by} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2 py-1">
              <span className="min-w-32 text-[13px] font-medium">{name}</span>
              <Select
                selectSize="sm"
                className="w-40"
                aria-label={t('insights.builder.dirOf', { name })}
                value={s.dir}
                onChange={(dir) => onChange({ ...q, sort: q.sort.map((z, j) => (j === i ? { ...z, dir: dir as 'ASC' | 'DESC' } : z)) })}
                options={[
                  { value: 'ASC', label: t('insights.builder.asc') },
                  { value: 'DESC', label: t('insights.builder.desc') },
                ]}
              />
              <RowTools name={name} at={i} count={q.sort.length} onMove={(by) => onChange({ ...q, sort: move(q.sort, i, by) })} onRemove={() => onChange({ ...q, sort: q.sort.filter((_, j) => j !== i) })} />
            </li>
          );
        })}
      </ol>
      {q.sort.length < BUILDER_LIMITS.sort && free.length > 0 && (
        <Select
          selectSize="sm"
          className="w-full sm:w-64"
          aria-label={t('insights.builder.addOrder')}
          placeholder={t('insights.builder.addOrder')}
          value=""
          onChange={(by) => by && onChange({ ...q, sort: [...q.sort, { by, dir: 'ASC' }] })}
          options={free.map((k) => ({ value: k, label: outputName(q, d, k) }))}
          data-testid="builder-add-order"
        />
      )}
    </div>
  );
}

function ChartPart({ d, q, onChange, problem }: PartProps & { problem?: string }) {
  const series = chartSeriesOf(q, d);
  const c = q.chart;
  const setKind = (kind: string) => {
    if (kind === 'NONE') {
      const { chart: _c, ...rest } = q;
      onChange(rest);
    } else onChange({ ...q, chart: { kind: kind as ChartKind, x: c?.x ?? q.groupBy[0]!.field, y: (c?.y ?? [series[0]!]).slice(0, kind === 'PIE' ? 1 : BUILDER_LIMITS.chartSeries) } });
  };
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Field label={t('insights.builder.chartKind')}>
        <Select selectSize="sm" value={c?.kind ?? 'NONE'} onChange={setKind} options={[{ value: 'NONE', label: t('insights.builder.chart.NONE') }, ...CHART_KINDS.map((k) => ({ value: k, label: t(`insights.builder.chart.${k}`) }))]} data-testid="builder-chart" />
      </Field>
      {c && (
        <>
          <Field label={t('insights.builder.chartBy')} path="chart.x">
            <Select selectSize="sm" value={c.x} onChange={(x) => onChange({ ...q, chart: { ...c, x } })} options={q.groupBy.map((g) => ({ value: g.field, label: outputName(q, d, g.field) }))} />
          </Field>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-ink-2">{t('insights.builder.chartValues')}</legend>
            <div className="flex flex-col gap-1">
              {series.map((k) => {
                const on = c.y.includes(k);
                return (
                  <Checkbox
                    key={k}
                    checked={on}
                    disabled={!on && c.kind !== 'PIE' && c.y.length >= BUILDER_LIMITS.chartSeries}
                    label={outputName(q, d, k)}
                    onChange={() => onChange({ ...q, chart: { ...c, y: c.kind === 'PIE' ? [k] : on ? (c.y.length > 1 ? c.y.filter((z) => z !== k) : c.y) : [...c.y, k] } })}
                  />
                );
              })}
            </div>
            {problem && <Problem text={problem} />}
          </fieldset>
        </>
      )}
    </div>
  );
}
