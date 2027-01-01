/**
 * Phase 11 §3.3 (P11-B217): the cards `target_achievement` and `target_trend`. Every value, percentage and reason is the
 * server's, written by the rules of the targets pages (`usePlanFormat`, `AchievementValue`): a missed target never reads
 * as reached, an empty value says why, the colours follow the limits of the KPI settings. Nothing is added up here.
 */
import { t, tn } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { Badge } from '@/components/ui';
import { BarChartX, STATE_COLORS } from '@/components/charts';
import { pickLabel } from '@/features/platform/errors';
import { AchievementValue, achievementReasonText, ActualValue, PlannedValue, usePlanFormat, type PlanFormat } from '@/features/planning/ui';
import { achievementRule, judgedTone, type Judged } from '@/features/planning/policy';
import { useStudioCached } from '@/features/studio/hooks';
import { insightsApi } from '../api';
import type { WidgetTargetAchievement, WidgetTargetTrend } from './types';

type Item = WidgetTargetAchievement['items'][number];
type Point = WidgetTargetTrend['points'][number];
type Type = Item['type'];
const typeText = (type: Type) => pickLabel(type.labels, undefined, type.code);
/** Percentages of several owners cannot be added up (§2.8): "nothing to count" would be the wrong reason. */
const notAdded = (of: WidgetTargetAchievement['of'], type: Type, x: { target: number | null; actual: number | null; reason?: string }) =>
  (of.kind === 'PEOPLE' || of.kind === 'ORG') && type.aggregation === 'AVG' && x.reason === 'NO_BASE' && x.target === null && x.actual === null;

/** Whose targets, in words. */
function whose(of: WidgetTargetAchievement['of'], count?: number): string | null {
  switch (of.kind) {
    case 'ME':
      return t('insights.dash.tg.mine');
    case 'NODE':
    case 'USER':
      return of.name ?? null;
    case 'PEOPLE':
      return count === undefined ? t('insights.dash.tg.people') : tn('insights.dash.tg.peopleN', count);
    case 'ORG':
      return t('insights.dash.tg.org');
    default:
      return null;
  }
}

/** Target, planned, actual, gap and achievement of each type of target for one week or month. */
export function TargetAchievementBody({ d, filtered }: { d: WidgetTargetAchievement; filtered: boolean }) {
  const fmt = usePlanFormat();
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2" data-testid="target-card-head">
        <span>{[fmt.period(d.periodKind, d.from, d.to), whose(d.of, d.count)].filter(Boolean).join(' · ')}</span>
        {d.closed && <Badge className="whitespace-normal">{t('insights.dash.tg.closed')}</Badge>}
      </p>
      {d.items.length === 0 ? (
        <NoTarget of={d.of} filtered={filtered} />
      ) : (
        <ul className="divide-y divide-line">
          {d.items.map((x) => (
            <Row key={x.typeCode} x={x} of={d.of} fmt={fmt} />
          ))}
        </ul>
      )}
    </div>
  );
}

function NoTarget({ of, filtered }: { of: WidgetTargetAchievement['of']; filtered: boolean }) {
  return (
    <div className="space-y-1 text-sm text-ink-2" data-testid="target-card-empty">
      <p>{t('insights.dash.noTarget')}</p>
      {/* targets may be set lower down only: the whole organization has none of its own then */}
      {!filtered && (of.kind === 'NODE' || of.kind === 'ORG') && <p className="text-xs text-ink-3">{t('insights.dash.tg.lowerDown')}</p>}
    </div>
  );
}

function Row({ x, of, fmt }: { x: Item; of: WidgetTargetAchievement['of']; fmt: PlanFormat }) {
  const unit = x.type.unit;
  const apart = notAdded(of, x.type, x);
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0" data-testid={`target-${x.typeCode}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h4 className="min-w-0 text-sm font-medium text-ink">{typeText(x.type)}</h4>
        <div className="text-right text-sm">
          <span className="sr-only">{t('p8.kpi.achievement')}: </span>
          {apart ? <span className="text-xs text-ink-3">{t('insights.dash.tg.notAdded')}</span> : <AchievementValue kpi={x} kpiKey={x.type.kpiKey} />}
        </div>
      </div>
      {!apart && (
        <>
          <Bar pct={x.achievementPct} kpiKey={x.type.kpiKey} judged={x} />
          <MostAllowed kpiKey={x.type.kpiKey} judged={x} />
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-x-3 gap-y-2 text-[13px]">
            <Part label={t('p8.kpi.target')}>{fmt.figure(x, 'target', unit)}</Part>
            <Part label={t('p8.kpi.actual')}>
              <ActualValue kpi={x} unit={unit} />
            </Part>
            <Part label={t('p8.kpi.gap')}>{fmt.figure(x, 'gap', unit)}</Part>
            <Part label={t('p8.kpi.planned')}>
              <PlannedValue kpi={x} unit={unit} />
            </Part>
          </dl>
        </>
      )}
    </li>
  );
}
const Part = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-ink-3">{label}</dt>
    <dd className="font-medium text-ink tabular-nums [&>span]:items-start">{children}</dd>
  </div>
);

const useRule = (kpiKey: string | null) => achievementRule(useStudioCached('p11-kpis', insightsApi.kpis).data ?? undefined, kpiKey);
/** Where lower is better, more than 100 % is a missed target: said in words, not by the colour alone. */
function MostAllowed({ kpiKey, judged }: { kpiKey: string | null; judged: Judged }) {
  const rule = useRule(kpiKey);
  return (judged.direction ? judged.direction === 'DOWN' : rule.lowerIsBetter) ? <p className="text-xs text-ink-3">{t('insights.dash.tg.mostAllowed')}</p> : null;
}
const BAR_COLOR = { green: STATE_COLORS.good, amber: STATE_COLORS.warning, red: STATE_COLORS.critical } as const;
/** How far, as a bar; the number with its words stands above it. Below 100 % it never looks full. */
function Bar({ pct, kpiKey, judged }: { pct: number | null; kpiKey: string | null; judged: Judged }) {
  const rule = useRule(kpiKey);
  if (pct === null) return null;
  const tone = judgedTone(pct, judged, rule);
  const width = pct >= 100 ? 100 : Math.min(Math.max(pct, 0), 98);
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden data-testid="target-bar">
      <div className="h-full rounded-full" style={{ width: `${width}%`, background: BAR_COLOR[tone as keyof typeof BAR_COLOR] ?? STATE_COLORS.neutral }} />
    </div>
  );
}

/** Why a month has no percentage. No target in the month is said as that, not as "nothing to count". */
function pointReason(p: Point): string | null {
  if (p.achievementPct !== null) return null;
  if (p.target === null && (p.reason === 'NO_BASE' || !p.reason)) return t('insights.dash.tt.none');
  return achievementReasonText(p) ?? t('insights.notAvailable');
}

/** Bars are drawn when a month has a percentage; else the card says in words why there is none. */
export const hasBars = (d: WidgetTargetTrend) => d.points.some((p) => p.achievementPct !== null);
/** The table of the trend: the table view of the card, and what a screen reader reads instead of the bars. */
export function trendTable(d: WidgetTargetTrend, fmt: PlanFormat, today = orgDayOf()): { columns: string[]; rows: string[][] } {
  const unit = d.type?.unit;
  return {
    columns: [t('insights.dash.opt.periodKind.MONTH'), t('p8.kpi.target'), t('p8.kpi.actual'), t('p8.kpi.gap'), t('p8.kpi.achievement')],
    rows: d.points.map((p) => [
      monthText(p, fmt, today),
      fmt.figure(p, 'target', unit),
      [fmt.figure(p, 'actual', unit), p.hiddenPeople && t('insights.hiddenPeopleGps')].filter(Boolean).join(' · '),
      fmt.figure(p, 'gap', unit),
      p.achievementPct !== null ? fmt.achieved(p.achievementPct) : `— ${pointReason(p) ?? ''}`.trim(),
    ]),
  };
}
const monthText = (p: Point, fmt: PlanFormat, today: string) => {
  const month = fmt.period('MONTH', p.from, p.to);
  return p.to >= today ? t('insights.dash.tt.soFar', { month }) : month;
};

/**
 * How high a month is drawn. Just missed must not look reached beside the line: below 100 % at most 98, and over an
 * allowed maximum at least 102. Axis, tooltip, text and table keep the true number.
 */
export function drawnPct(p: Point, lowerIsBetter: boolean): number | null {
  const pct = p.achievementPct;
  if (pct === null) return null;
  if (pct < 100) return Math.min(pct, 98);
  return pct > 100 && (p.direction ? p.direction === 'DOWN' : lowerIsBetter) ? Math.max(pct, 102) : pct;
}

/** What the trend is about and whose it is; above the bars and above the table. */
export const TrendHead = ({ d }: { d: WidgetTargetTrend }) => <span data-testid="target-card-head">{[d.type && typeText(d.type), whose(d.of)].filter(Boolean).join(' · ')}</span>;

/** One type of target month by month: a bar per month with the line at 100 %, and the latest month in words. */
export function TargetTrendBody({ d, filtered, small }: { d: WidgetTargetTrend; filtered: boolean; small: boolean }) {
  const fmt = usePlanFormat();
  const today = orgDayOf();
  const rule = useRule(d.type?.kpiKey ?? null);
  if (!d.type) return <p className="text-sm text-ink-2">{t('insights.dash.noTargetType')}</p>;
  const last = d.points.at(-1);
  const some = d.points.some((p) => p.target !== null || p.actual !== null || p.hiddenPeople || (p.reason && p.reason !== 'NO_BASE'));
  const missing = new Map<string, string[]>();
  for (const p of d.points) {
    const why = pointReason(p);
    if (why) missing.set(why, [...(missing.get(why) ?? []), fmt.period('MONTH', p.from, p.to)]);
  }
  const table = trendTable(d, fmt, today);
  // a mean of several owners has no value in any month: said once instead of twelve times
  const cannotAdd = (d.of.kind === 'PEOPLE' || d.of.kind === 'ORG') && d.type.aggregation === 'AVG' && !some;
  return (
    <div className="relative space-y-3">
      {/* with bars the frame of the card says it, so that it stays above the table view too */}
      {!hasBars(d) && (
        <p className="text-xs text-ink-2">
          <TrendHead d={d} />
        </p>
      )}
      {cannotAdd ? (
        <p className="text-sm text-ink-2">{t('insights.dash.tg.notAdded')}</p>
      ) : !some ? (
        <div data-testid="target-card-empty" className="space-y-1 text-sm text-ink-2">
          <p>{t('insights.dash.tt.empty', { n: String(d.points.length) })}</p>
          {!filtered && (d.of.kind === 'NODE' || d.of.kind === 'ORG') && <p className="text-xs text-ink-3">{t('insights.dash.tg.lowerDown')}</p>}
        </div>
      ) : (
        <>
          {last && last.target !== null && (
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-sm" data-testid="target-trend-latest">
              <span className="min-w-0 text-ink-2 tabular-nums">
                {monthText(last, fmt, today)}:{' '}
                {last.actual === null
                  ? t('insights.dash.g.targetOnly', { target: fmt.figure(last, 'target', d.type.unit) })
                  : t('insights.dash.g.of', { actual: fmt.figure(last, 'actual', d.type.unit), target: fmt.figure(last, 'target', d.type.unit) })}
              </span>
              <AchievementValue kpi={last} kpiKey={d.type.kpiKey} />
            </div>
          )}
          <MostAllowed kpiKey={d.type.kpiKey} judged={last ?? {}} />
          {hasBars(d) && (
            <div role="group" aria-label={t('insights.dash.tt.caption', { type: typeText(d.type) })} data-testid="target-trend-chart">
              <BarChartX
                data={d.points.map((p) => ({ month: p.from, pct: drawnPct(p, rule.lowerIsBetter), told: p.achievementPct }))}
                toldKey="told"
                zeroMark
                xKey="month"
                series={[{ key: 'pct', label: t('p8.kpi.achievement') }]}
                height={small ? 150 : 210}
                xFormat={(m) => fmt.month(m)}
                yFormat={(v) => fmt.achieved(v)}
                mark={{ value: 100, label: t('p8.kpi.target') }}
              />
            </div>
          )}
          {/* in a box: a table itself would keep its width and push the page sideways on a phone */}
          <div className="sr-only">
            <table data-testid="target-trend-table">
              <caption>{t('insights.dash.tt.caption', { type: typeText(d.type) })}</caption>
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r) => (
                  <tr key={r[0]}>
                    {r.map((v, i) => (i === 0 ? <th key={i} scope="row">{v}</th> : <td key={i}>{v}</td>))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missing.size > 0 && (
            <ul className="space-y-0.5 text-xs text-ink-3" aria-hidden data-testid="target-trend-missing">
              {[...missing].map(([why, months]) => (
                <li key={why}>{t('insights.dash.tt.missing', { months: months.join(', '), why })}</li>
              ))}
            </ul>
          )}
          {d.points.some((p) => p.hiddenPeople) && <p className="text-xs text-ink-3">{t('insights.hiddenPeopleGps')}</p>}
        </>
      )}
    </div>
  );
}
