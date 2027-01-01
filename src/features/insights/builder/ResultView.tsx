/**
 * Phase 11 §5.3 / §5.4 (W5): the answer of a builder query or of a saved builder view — what it covers, a chart, the
 * table (rows, or groups with a line for the total of each level before the last), the totals of all rows and the pages.
 *
 * Said in words, never by colour alone: "Shows what you may see" (`limited`), columns left out because I may not see
 * them (`hiddenFields`), a view about something outside my access (`restricted`: no rows), an answer without rows.
 */
import { EyeOff, SearchX } from 'lucide-react';
import { formatList, t, tn } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { BarChartX, ChartCard, DonutChart, LineChartX, SERIES } from '@/components/charts';
import { DataTable, EmptyState, Select, type Column } from '@/components/ui';
import { Pager } from '@/features/platform/ui';
import { cellText, isNumeric, type CellFormat } from '../reports/cells';
import { useInsightFormat } from '../useInsightFormat';
import type { ChartKind, QueryResult, ResultColumn } from './schemas';

/** A builder type → the report type that is written the same way; anything else reads as text. */
const KIND: Record<string, string> = {
  number: 'NUMBER',
  money: 'MONEY',
  percent: 'PERCENT',
  duration: 'DURATION',
  km: 'DISTANCE',
  meters: 'METERS',
  date: 'DATE',
  datetime: 'DATETIME',
  boolean: 'BOOLEAN',
  status: 'LABEL',
  master: 'LABEL',
  user: 'CUSTOMER',
  node: 'CUSTOMER',
  customer: 'CUSTOMER',
};
export const kindOf = (type: string) => (Object.hasOwn(KIND, type) ? KIND[type]! : 'TEXT');
export const builderCellText = (value: unknown, type: string, f: CellFormat) => cellText(value, { type: kindOf(type) }, f);

type Row = QueryResult['rows'][number] & { key: string; total?: true };

export interface ResultViewProps {
  result: QueryResult;
  title: string;
  /** The chart of the question (its x and series by key); the answer has only the points. */
  chart?: { kind: ChartKind | string; x: string; y: string[] } | null;
  /** Parts of the view are withheld from me: its question is counted anew, so its series can't be matched by place. */
  withheld?: boolean;
  onPage: (p: number) => void;
  onPageSize: (n: 25 | 50 | 100) => void;
}

export function ResultView({ result: a, title, chart, withheld = false, onPage, onPageSize }: ResultViewProps) {
  const fmt = useInsightFormat();
  const f: CellFormat = { date: fmt.date, dateTime: fmt.dateTime, currency: fmt.currency ?? undefined };
  const groups = a.columns.filter((c) => c.kind === 'GROUP');
  if (a.restricted)
    return (
      <div data-testid="builder-restricted">
        <EmptyState icon={EyeOff} title={t('insights.views.restricted')} description={t('insights.views.restrictedHint')} />
      </div>
    );
  const rows: Row[] = a.rows.map((r, i) => ({ ...r, key: `${a.page}-${i}` }));
  if (a.totals && a.rows.length && groups.length) rows.push({ key: 'total', cells: a.totals, level: 0, total: true });
  const isSubtotal = (r: Row) => !r.total && r.level !== undefined && r.level < groups.length;
  const columns: Column<Row>[] = a.columns.map((c, i) => ({
    key: c.key,
    header: c.label,
    align: isNumeric(kindOf(c.type)) ? 'right' : 'left',
    cell: (r) => cellOf(r, c, i),
  }));
  function cellOf(r: Row, c: ResultColumn, i: number) {
    const place = groups.findIndex((g) => g.key === c.key);
    const text = builderCellText(r.cells[c.key], c.type, f);
    if (r.total) return <span className="font-semibold">{i === 0 && place >= 0 ? t('insights.builder.totalAll') : (text ?? '—')}</span>;
    if (isSubtotal(r)) {
      // a line of a level before the last: its own groups, then "Total" where the next group would stand
      if (place >= 0) return <span className="font-medium">{place < r.level! ? (text ?? t('insights.builder.noValue')) : place === r.level ? t('insights.builder.subtotal') : ''}</span>;
      return <span className="font-medium">{text ?? '—'}</span>;
    }
    if (place >= 0) return text ?? <span className="text-ink-3">{t('insights.builder.noValue')}</span>;
    return text ?? <span className="text-ink-3">—</span>;
  }
  const pastEnd = a.rows.length === 0 && a.total > 0 && a.page > 1;
  return (
    <div className="space-y-4" data-testid="builder-result">
      {(a.limited || a.period || a.hiddenFields.length > 0) && (
        <ul className="space-y-0.5 text-xs text-ink-3">
          {a.period && <li data-testid="builder-period">{t('insights.builder.covers', { from: fmt.date(a.period.from), to: fmt.date(a.period.to) })}</li>}
          {a.limited && <li data-testid="builder-limited">{t('insights.views.limited')}</li>}
          {a.hiddenFields.length > 0 && <li data-testid="builder-hidden-fields">{t('insights.reports.hiddenFields', { list: formatList(a.hiddenFields) })}</li>}
        </ul>
      )}
      <ResultChart a={a} chart={chart ?? null} withheld={withheld} title={title} f={f} />
      <section aria-label={title} className="rounded-2xl border border-line">
        {pastEnd ? (
          <EmptyState compact title={t('insights.reports.pastEnd')} description={tn('insights.reports.pastEndHint', a.total)} />
        ) : a.rows.length === 0 ? (
          <div data-testid="builder-no-rows">
            <EmptyState compact icon={SearchX} title={t('insights.reports.noRows')} description={t('insights.builder.noRowsHint')} />
          </div>
        ) : (
          <DataTable rows={rows} columns={columns} rowKey={(r) => r.key} sortMode="none" rowClassName={(r) => (r.total ? 'bg-mint/60' : isSubtotal(r) ? 'bg-slate-50' : undefined)} pageSize={1000} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line">
          {a.total > 0 ? <Pager page={a.page} pageSize={a.pageSize} total={a.total} hasMore={a.page * a.pageSize < a.total} onPage={onPage} /> : <span />}
          <label className="flex items-center gap-2 px-4 py-2 text-xs text-ink-3">
            {t('insights.reports.pageSize')}
            <Select selectSize="sm" value={String(a.pageSize)} onChange={(v) => onPageSize(Number(v) as 25 | 50 | 100)} options={['25', '50', '100']} className="w-20" />
          </label>
        </div>
      </section>
      <p className="sr-only" role="status">
        {tn('insights.builder.rowsSaid', a.total, { n: fmtNumber(a.total) })}
      </p>
    </div>
  );
}

const plotted = (v: string | null) => (v === null ? null : +v);
/**
 * The column of each place of a point's `y`, or null when it is not certain: the server names them (`chart.series`);
 * an older one leaves out the series I may not see, so the places are those of the question that are among the columns.
 * A figure under a guessed name is worse than no chart; the table below has every figure.
 */
function seriesColumns(a: QueryResult, asked: readonly string[], withheld: boolean): ResultColumn[] | null {
  if (!a.chart) return null;
  if (!a.chart.series && withheld && a.hiddenFields.length) return null;
  const keys = a.chart.series?.map((s) => s.key) ?? asked.filter((k) => a.columns.some((c) => c.key === k));
  const columns = keys.map((k) => a.columns.find((c) => c.key === k));
  return columns.length && columns.every((c) => c !== undefined) && a.chart.points.every((p) => p.y.length === columns.length) ? columns : null;
}

function ResultChart({ a, chart, withheld, title, f }: { a: QueryResult; chart: ResultViewProps['chart']; withheld: boolean; title: string; f: CellFormat }) {
  const points = a.chart?.points ?? [];
  if (!chart || !points.length) return null;
  const x = a.columns.find((c) => c.key === chart.x);
  const series = seriesColumns(a, chart.y, withheld)?.map((c, i) => ({ key: `s${i}`, at: i, label: c.label, type: c.type, color: SERIES[i % SERIES.length] }));
  if (!x || !series) return null;
  const name = (v: unknown) => builderCellText(v, x.type, f) ?? t('insights.builder.noValue');
  const table = {
    columns: [x.label, ...series.map((s) => s.label)],
    rows: points.map((p) => [name(p.x), ...series.map((s) => builderCellText(p.y[s.at] ?? null, s.type, f) ?? '—')]),
  };
  const data = points.map((p) => ({ x: name(p.x), ...Object.fromEntries(series.map((s) => [s.key, plotted(p.y[s.at] ?? null)])) }));
  const first = series[0]!;
  const share = points.flatMap((p, i) => {
    const value = plotted(p.y[first.at] ?? null);
    return value === null ? [] : [{ key: String(i), label: name(p.x), value, color: SERIES[i % SERIES.length] }];
  });
  return (
    <ChartCard title={title} table={table}>
      {chart.kind === 'PIE' ? <DonutChart data={share} /> : chart.kind === 'LINE' ? <LineChartX data={data} xKey="x" series={series} /> : <BarChartX data={data} xKey="x" series={series} />}
    </ChartCard>
  );
}
