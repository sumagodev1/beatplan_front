/**
 * Chart primitives (recharts) following the dataviz method: categorical hues in fixed order
 * (series-1..8, never cycled), 2px lines, thin bars with 4px rounded data-ends, recessive grid,
 * a hover tooltip on every chart, a legend for ≥ 2 series and a table view for accessibility.
 */
import { t } from '@/i18n';
import { useState, type ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Table2 } from 'lucide-react';
import { orgNumberLocale } from '@/auth/orgNumberLocale';
import { cn } from '@/lib/utils';

export const SERIES = ['#127a72', '#f47230', '#257de0', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
/** Reserved state colours (always shipped with a label). */
export const STATE_COLORS = { good: '#059669', warning: '#d97706', serious: '#ea580c', critical: '#dc2626', neutral: '#94a3b8', info: '#0284c7' };

const AXIS = { fontSize: 11, fill: '#5a6e6c' };
const GRID = '#e8efee';

export interface SeriesDef {
  key: string;
  label: string;
  color?: string;
}

type Fmt = (v: number) => string;
const id: Fmt = (v) => (Number.isFinite(v) ? v.toLocaleString(orgNumberLocale()) : String(v));

function colorOf(s: SeriesDef, i: number) {
  return s.color ?? SERIES[i % SERIES.length];
}

export function Legend({ items, className }: { items: { label: string; color: string; value?: ReactNode }[]; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2', className)}>
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} aria-hidden />
          {it.label}
          {it.value !== undefined && <span className="tabular font-medium text-ink">{it.value}</span>}
        </span>
      ))}
    </div>
  );
}

interface TooltipPayloadItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

function TooltipCard({ active, payload, label, format = id, labelFormat, toldKey }: { active?: boolean; payload?: TooltipPayloadItem[]; label?: string | number; format?: Fmt; labelFormat?: (l: string) => string; toldKey?: string }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-pop">
      {label !== undefined && <div className="mb-1 font-medium text-ink">{labelFormat ? labelFormat(String(label)) : label}</div>}
      <div className="space-y-0.5">
        {payload.map((p, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-ink-2">
              <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} aria-hidden />
              {p.name}
            </span>
            <span className="tabular font-medium text-ink">{format(Number((toldKey && p.payload?.[toldKey]) ?? p.value))}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface CartesianProps {
  data: Record<string, unknown>[];
  xKey: string;
  series: SeriesDef[];
  height?: number;
  yFormat?: Fmt;
  xFormat?: (v: string) => string;
  showLegend?: boolean;
  yDomain?: [number | 'auto', number | 'auto'];
}

export function LineChartX({ data, xKey, series, height = 220, yFormat = id, xFormat, showLegend = true, yDomain, area }: CartesianProps & { area?: boolean }) {
  const legend = showLegend && series.length > 1;
  const Chart = area ? AreaChart : LineChart;
  return (
    <div className="min-w-0">
      {legend && <Legend className="mb-2" items={series.map((s, i) => ({ label: s.label, color: colorOf(s, i) }))} />}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: '#e2ebea' }} tickFormatter={xFormat} minTickGap={16} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={yFormat} width={yFormat === id ? 44 : 58} domain={yDomain} />
            <Tooltip content={<TooltipCard format={yFormat} labelFormat={xFormat} />} cursor={{ stroke: '#93a8a5', strokeDasharray: '3 3' }} />
            {series.map((s, i) =>
              area ? (
                <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={colorOf(s, i)} strokeWidth={2} fill={colorOf(s, i)} fillOpacity={0.08} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
              ) : (
                <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={colorOf(s, i)} strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
              ),
            )}
          </Chart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function BarChartX({ data, xKey, series, height = 220, yFormat = id, xFormat, stacked, horizontal, showLegend = true, barSize, mark, toldKey, zeroMark }: CartesianProps & { stacked?: boolean; horizontal?: boolean; barSize?: number; /** A line across upright bars, e.g. the target. */ mark?: { value: number; label: string }; /** Field of a row with the true number, when its bar is drawn a little shorter or longer. */ toldKey?: string; /** A value of 0 gets a thin bar, so it differs from no value. */ zeroMark?: boolean }) {
  const legend = showLegend && series.length > 1;
  return (
    <div className="min-w-0">
      {legend && <Legend className="mb-2" items={series.map((s, i) => ({ label: s.label, color: colorOf(s, i) }))} />}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: 6, right: 8, bottom: 0, left: horizontal ? 8 : -8 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={horizontal} horizontal={!horizontal} stroke={GRID} />
            {horizontal ? (
              <>
                <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={yFormat} />
                <YAxis type="category" dataKey={xKey} tick={AXIS} tickLine={false} axisLine={false} width={110} tickFormatter={xFormat} />
              </>
            ) : (
              <>
                <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: '#e2ebea' }} tickFormatter={xFormat} minTickGap={8} />
                <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={yFormat} width={yFormat === id ? 44 : 58} />
              </>
            )}
            <Tooltip content={<TooltipCard format={yFormat} labelFormat={xFormat} toldKey={toldKey} />} cursor={{ fill: 'rgba(16,24,40,0.04)' }} />
            {mark && !horizontal && <ReferenceLine y={mark.value} ifOverflow="extendDomain" stroke="#5a6e6c" strokeDasharray="4 3" label={{ value: mark.label, position: 'insideTopRight', fontSize: 11, fill: '#5a6e6c' }} />}
            {series.map((s, i) => {
              const last = i === series.length - 1;
              const radius: [number, number, number, number] = stacked && !last ? [0, 0, 0, 0] : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
              return (
                <Bar key={s.key} dataKey={s.key} name={s.label} fill={colorOf(s, i)} stackId={stacked ? 'a' : undefined} radius={radius} maxBarSize={barSize ?? 28} minPointSize={zeroMark ? (v) => (typeof v === 'number' ? 3 : 0) : undefined} isAnimationActive={false} stroke="#fff" strokeWidth={stacked ? 1 : 0} />
              );
            })}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export interface DonutDatum {
  key: string;
  label: string;
  value: number;
  color: string;
}

export function DonutChart({ data, height = 180, centerLabel, centerValue, format = id, legend = true }: { data: DonutDatum[]; height?: number; centerLabel?: string; centerValue?: ReactNode; format?: Fmt; legend?: boolean }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const nonZero = data.filter((d) => d.value > 0);
  return (
    <div className="flex min-w-0 flex-col items-center gap-3 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ height, width: height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={nonZero.length ? nonZero : [{ key: 'none', label: 'No data', value: 1, color: '#e2ebea' }]} dataKey="value" nameKey="label" innerRadius="68%" outerRadius="96%" paddingAngle={nonZero.length > 1 ? 1.5 : 0} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
              {(nonZero.length ? nonZero : [{ key: 'none', color: '#e2ebea' }]).map((d) => (
                <Cell key={d.key} fill={d.color} />
              ))}
            </Pie>
            {nonZero.length > 0 && <Tooltip content={<TooltipCard format={format} />} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="tabular text-xl font-semibold">{centerValue ?? format(total)}</span>
          {centerLabel && <span className="text-[11px] text-ink-3">{centerLabel}</span>}
        </div>
      </div>
      {legend && (
        <ul className="grid w-full min-w-0 grid-cols-1 gap-1.5 text-xs">
          {data.map((d) => (
            <li key={d.key} className="flex items-center justify-between gap-3">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: d.color }} aria-hidden />
                <span className="truncate">{d.label}</span>
              </span>
              <span className="tabular font-medium text-ink">
                {format(d.value)}
                <span className="ml-1 font-normal text-ink-4">{total ? Math.round((d.value / total) * 100) : 0}%</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Sparkline({ data, color = SERIES[0], height = 32, width = 96 }: { data: number[]; color?: string; height?: number; width?: number }) {
  if (data.length < 2) return <svg width={width} height={height} aria-hidden />;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * (width - 4) + 2},${height - 3 - ((v - min) / span) * (height - 6)}`).join(' ');
  const [lx, ly] = pts.split(' ').at(-1)!.split(',');
  return (
    <svg width={width} height={height} aria-hidden className="overflow-visible">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.5} fill={color} />
    </svg>
  );
}

/** Horizontal stacked bar for compositions (e.g. attendance mix) with 2px gaps between segments. */
export function StackBar({ segments, height = 10, className }: { segments: { label: string; value: number; color: string }[]; height?: number; className?: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  return (
    <div className={cn('flex w-full gap-[2px] overflow-hidden rounded-full', className)} style={{ height }}>
      {segments
        .filter((s) => s.value > 0)
        .map((s) => (
          <div key={s.label} title={`${s.label}: ${s.value}`} style={{ width: `${(s.value / total) * 100}%`, background: s.color }} className="h-full first:rounded-l-full last:rounded-r-full" />
        ))}
    </div>
  );
}

/** Chart container with title and a chart/table toggle (table view = accessible alternative). */
export function ChartCard({
  title,
  description,
  actions,
  children,
  table,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  table?: { columns: string[]; rows: (string | number)[][] };
  className?: string;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <section className={cn('min-w-0 rounded-2xl border border-line/70 bg-surface p-5 shadow-card', className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[15px] leading-6 font-semibold">{title}</h3>
          {description && <p className="text-[13px] text-ink-3">{description}</p>}
        </div>
        <div className="flex items-center gap-2">
          {actions}
          {table && (
            <div className="inline-flex gap-0.5 rounded-lg bg-mint p-0.5" role="group" aria-label={t('chart.view.label')}>
              {/* WCAG 2.2 target size: each toggle is at least 24 × 24 px (W-M6). */}
              <button type="button" aria-label={t('chart.view.chart')} title={t('chart.view.chart')} aria-pressed={view === 'chart'} onClick={() => setView('chart')} className={cn('inline-flex h-7 w-7 items-center justify-center rounded', view === 'chart' ? 'bg-surface text-ink shadow-card' : 'text-ink-3')}>
                <BarChart3 size={14} aria-hidden />
              </button>
              <button type="button" aria-label={t('chart.view.table')} title={t('chart.view.table')} aria-pressed={view === 'table'} onClick={() => setView('table')} className={cn('inline-flex h-7 w-7 items-center justify-center rounded', view === 'table' ? 'bg-surface text-ink shadow-card' : 'text-ink-3')}>
                <Table2 size={14} aria-hidden />
              </button>
            </div>
          )}
        </div>
      </div>
      {view === 'chart' || !table ? (
        children
      ) : (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-line text-left text-ink-3">
                {table.columns.map((c) => (
                  <th key={c} className="px-2 py-1.5 font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  {r.map((v, j) => (
                    <td key={j} className={cn('px-2 py-1.5', typeof v === 'number' && 'tabular text-right')}>
                      {typeof v === 'number' ? v.toLocaleString(orgNumberLocale()) : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
