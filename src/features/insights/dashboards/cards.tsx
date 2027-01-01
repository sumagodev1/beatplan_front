/**
 * Phase 11 §3.3 (W3): one card of a dashboard. Every card asks the server on its own (`POST /dashboards/widgets/:id/data`),
 * so a slow or failed card never holds the others; its states are those of every insights answer (InsightAnswer). The
 * cards made of figures use the same tiles, trend, ranking and table as before, fed by the card's own answer. Titles
 * come from the server. Nothing is counted here.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { MapPin } from 'lucide-react';
import { t, tn, type MessageKey, hasMessage } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge, Button, Panel } from '@/components/ui';
import { ChartCard } from '@/components/charts';
import { MapView } from '@/components/domain/map/MapView';
import { MAP_COLORS } from '@/components/domain/map/types';
import { pickLabel } from '@/features/platform/errors';
import { Pager } from '@/features/platform/ui';
import { usePlanFormat } from '@/features/planning/ui';
import { InsightAnswer } from '../InsightAnswer';
import { KpiTile } from '../KpiTile';
import { Outdated, useAnswer } from '../useAnswer';
import { useInsightFormat } from '../useInsightFormat';
import type { KpiBreakdown, KpiValues, Period } from '../types';
import { KpiRow } from '../widgets/KpiRow';
import { PeopleBreakdown } from '../widgets/PeopleBreakdown';
import { Ranking } from '../widgets/Ranking';
import { VisitTrend } from '../widgets/VisitTrend';
import type { dashboardsApi } from './api';
import { cardPeriod, cardRequest, ignoredFilters, type BoardFilters, type Portal } from './boardModel';
import { hasBars, TargetAchievementBody, TargetTrendBody, TrendHead, trendTable } from './targetCards';
import type { DashboardWidget, WidgetData, WidgetRanking, WidgetVisits } from './types';

export interface CardProps {
  w: DashboardWidget;
  period: Period;
  oneDay: boolean;
  filters: BoardFilters;
  portal: Portal;
  api: Pick<typeof dashboardsApi, 'data'>;
}
const word = (key: string) => (hasMessage(key) ? t(key as MessageKey) : null);
/** The figure tiles fill the width the card has, whatever its size on the page. */
const TILES = 'grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3';

/** Where a card leads: the page with the same subject in this portal. Own figures always lead to "My work". */
const PAGES: Record<string, Partial<Record<Portal, string>>> = {
  visits: { org: '/org/visits', mgr: '/mgr/visits', me: '/me/visits' },
  tasks: { org: '/org/tasks', mgr: '/mgr/tasks', me: '/me/tasks' },
  attendance: { org: '/org/attendance', mgr: '/mgr/attendance', me: '/me/attendance' },
  approvals: { org: '/org/approvals', mgr: '/mgr/approvals' },
  exceptions: { org: '/org/exceptions', mgr: '/mgr/exceptions' },
  replanning: { org: '/org/exceptions/replanning', mgr: '/mgr/replanning' },
  issues: { org: '/org/issues', mgr: '/mgr/issues' },
  live: { org: '/org/tracking', mgr: '/mgr/team' },
  devices: { org: '/org/devices' },
  targets: { org: '/org/targets', mgr: '/mgr/targets', me: '/me/targets' },
};
const CARD_PAGE: Partial<Record<string, keyof typeof PAGES>> = {
  attendance_today: 'attendance',
  absent_today: 'attendance',
  visits_today: 'visits',
  missed_today: 'exceptions',
  approvals_waiting: 'approvals',
  exceptions_open: 'exceptions',
  replanning_actions: 'replanning',
  open_issues: 'issues',
  tasks_open: 'tasks',
  team_live: 'live',
  live_map: 'live',
  my_beat_today: 'visits',
  my_visits: 'visits',
  my_tasks: 'tasks',
  my_target: 'targets',
  target_achievement: 'targets',
  target_trend: 'targets',
  my_attendance: 'attendance',
};
const ALERT_PAGE: Record<string, keyof typeof PAGES> = { TASKS_OVERDUE: 'tasks', APPROVALS_LATE: 'approvals', GPS_SILENT: 'live', DEVICES_TO_CHECK: 'devices', VISITS_MISSED: 'exceptions', VISITS_FLAGGED: 'visits' };
export function pageOf(widget: string, portal: Portal): string | undefined {
  const page = CARD_PAGE[widget];
  return page && PAGES[page]![widget.startsWith('my_') ? 'me' : portal];
}

export function DashboardCard(p: CardProps) {
  const ignored = ignoredFilters(p.w, p.filters);
  return (
    <div data-testid={`card-${p.w.id}`} data-widget={p.w.widget} className="min-w-0">
      <CardBody {...p} />
      {ignored.length > 0 && !p.w.widget.startsWith('my_') && (
        <p className="mt-1 text-xs text-ink-3" data-testid={`card-${p.w.id}-ignored`}>
          {ignored.map((f) => t('insights.dash.ignores', { filter: t(f.label) })).join(' ')}
        </p>
      )}
    </div>
  );
}

function CardBody(p: CardProps) {
  const { w, api, period, filters, oneDay } = p;
  const testId = `board-${w.widget}`;
  // null: the server found no active type of target, so the card has no target figures; undefined: nothing to say
  const [targetType, setTargetType] = useState<string | null | undefined>(undefined);
  const own = cardPeriod(w, period);
  // the figure cards ask through the same request, with the page the table is on
  const ask = useCallback(
    async (page = 1) => {
      const a = await api.data(w.id, cardRequest(w, period, filters, page));
      setTargetType(a.targetType === null ? null : a.targetType?.label);
      return a;
    },
    [api, w, period, filters],
  );
  const values = useCallback(async () => (await ask()).data as KpiValues, [ask]);
  const codes = Array.isArray(w.config.codes) ? (w.config.codes as string[]) : [];
  const used = cardRequest(w, own, filters);
  const { period: _p, page: _g, ...asked } = used;
  const about =
    targetType === undefined ? null : (
      <p className="mb-2 text-xs text-ink-2" data-testid={`${testId}-target`}>
        {targetType === null ? t('insights.dash.noTargetType') : t('insights.dash.about', { type: targetType })}
      </p>
    );
  switch (w.widget) {
    case 'kpi_row':
    case 'my_kpis':
      return (
        <>
          <KpiRow testId={testId} title={w.title} codes={codes} period={own} filters={asked} fetchValues={values} tilesClass={TILES} className="mb-0" />
          {about}
        </>
      );
    case 'visit_trend':
      // a single day: the server answers the seven days that end with it
      return <VisitTrend testId={testId} title={w.title} codes={TREND} period={own} filters={asked} oneDay={oneDay && w.usesPeriod} serverChooses fetchValues={values} />;
    case 'node_comparison':
      return (
        <>
          <PeopleBreakdown testId={testId} title={w.title} codes={codes} by="CHILD_NODES" period={own} filters={asked} fetchBreakdown={async (req) => (await ask(req.page)).data as KpiBreakdown} />
          {about}
        </>
      );
    case 'ranking':
      return (
        <>
          <Ranking
            testId={testId}
            title={w.title}
            code={String(w.config.code ?? '')}
            length={Number(w.config.length ?? 5)}
            period={own}
            filters={asked}
            fetchBreakdown={async () => (await ask()).data as unknown as KpiBreakdown}
            note={(a) => {
              const { minBase, belowBase } = a as unknown as WidgetRanking;
              return belowBase ? tn('insights.dash.belowBase', belowBase, { min: String(minBase) }) : null;
            }}
          />
          {about}
        </>
      );
    case 'live_map':
      return <LiveMapCard {...p} />;
    default:
      return <DataCard {...p} />;
  }
}
/** The three figures of the visit trend, in the server's order (TREND_CODES); the colours follow this order. */
const TREND = ['planned_visits', 'completed_visits', 'missed_visits'] as const;

const Skeleton = () => <div className="h-24 animate-pulse rounded-lg bg-surface-2" />;

/** Every other card: its data in a panel, with the page it leads to. */
function DataCard({ w, period, filters, portal, api }: CardProps) {
  const base = JSON.stringify([w.id, cardRequest(w, period, filters)]);
  // another question starts on the first page
  const [paged, setPaged] = useState({ base, page: 1 });
  const page = paged.base === base ? paged.page : 1;
  const req = cardRequest(w, period, filters, page);
  const res = useAnswer(() => api.data(w.id, req), JSON.stringify([w.id, req]));
  const to = pageOf(w.widget, portal);
  const more = to ? <More to={to} title={w.title} /> : undefined;
  const plan = usePlanFormat();
  const filtered = Object.keys(filters).some((k) => w.usesFilters.includes(k as never));
  const a = res.data;
  if (a?.widget === 'target_trend' && !res.error && hasBars(a.data))
    return (
      <Outdated stale={res.stale}>
        <ChartCard title={w.title} description={<TrendHead d={a.data} />} actions={more} table={trendTable(a.data, plan)}>
          <TargetTrendBody d={a.data} filtered={filtered} small={w.size === 'S'} />
        </ChartCard>
      </Outdated>
    );
  return (
    <Panel title={w.title} bodyClassName="p-4" className="h-full" actions={more}>
      <InsightAnswer card loading={res.loading && !res.data} error={res.error} onRetry={res.reload} skeleton={<Skeleton />}>
        {res.data && (
          <Outdated stale={res.stale}>
            <Body a={res.data} portal={portal} filtered={filtered} small={w.size === 'S'} onPage={(n) => setPaged({ base, page: n })} />
          </Outdated>
        )}
      </InsightAnswer>
    </Panel>
  );
}
const More = ({ to, title }: { to: string; title: string }) => (
  <Link to={to} aria-label={t('insights.dash.openNamed', { name: title })} className="rounded text-xs font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none">
    {t('insights.dash.open')}
  </Link>
);

type Tone = 'amber' | 'red' | undefined;
/** Counts side by side. `null` = the server does not say (no permission for this part): the line is left out, never 0. */
function Counts({ items }: { items: { key: string; label: string; value: number | null | undefined; tone?: Tone; to?: string }[] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-3">
      {items
        .filter((x) => x.value !== null && x.value !== undefined)
        .map((x) => (
          <div key={x.key} data-testid={`count-${x.key}`} className="flex min-w-0 flex-col-reverse justify-end">
            <dt className="text-xs text-ink-2">{x.to ? <Link to={x.to} className="hover:underline">{x.label}</Link> : x.label}</dt>
            <dd className={cn('text-xl font-semibold tabular-nums', x.value && x.tone === 'red' ? 'text-red-700' : x.value && x.tone === 'amber' ? 'text-amber-800' : 'text-ink')}>{x.value}</dd>
          </div>
        ))}
    </dl>
  );
}
const visitCounts = (v: WidgetVisits) => [
  { key: 'planned', label: t('insights.dash.v.planned'), value: v.planned },
  { key: 'done', label: v.unplannedDone ? t('insights.dash.v.doneOf', { n: String(v.unplannedDone) }) : t('insights.dash.v.done'), value: v.done },
  { key: 'inProgress', label: t('insights.dash.v.inProgress'), value: v.inProgress },
  { key: 'missed', label: t('insights.dash.v.missed'), value: v.missed, tone: 'red' as const },
];
const Nothing = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-2">{children}</p>;
const List = ({ children }: { children: ReactNode }) => <ul className="mt-3 divide-y divide-line text-sm">{children}</ul>;

function Body({ a, portal, filtered, small, onPage }: { a: WidgetData; portal: Portal; filtered: boolean; small: boolean; onPage: (p: number) => void }) {
  const fmt = useInsightFormat();
  const plan = usePlanFormat();
  const pager = (d: { page: number; pageSize: number; total: number }) => <Pager className="px-0" page={d.page} pageSize={d.pageSize} total={d.total} hasMore={d.page * d.pageSize < d.total} onPage={onPage} />;
  switch (a.widget) {
    case 'coverage': {
      const d = a.data;
      return (
        <div className="space-y-3">
          {d.value ? <KpiTile value={d.value} currency={d.figures.currency} /> : <Nothing>{t('insights.kpiRow.empty')}</Nothing>}
          <Counts
            items={[
              { key: 'due', label: t('insights.dash.c.due'), value: d.due },
              { key: 'covered', label: t('insights.dash.c.covered'), value: d.covered },
              { key: 'notVisited', label: t('insights.dash.c.notVisited'), value: d.notVisited, tone: 'amber' },
            ]}
          />
        </div>
      );
    }
    case 'org_counts':
      return <Counts items={a.data.items.map((x) => ({ key: x.key, label: word(`insights.dash.count.${x.key}`) ?? x.key, value: x.value }))} />;
    case 'attendance_today':
    case 'absent_today': {
      const d = a.data;
      return (
        <>
          <Counts
            items={[
              ...(a.widget === 'attendance_today'
                ? [
                    { key: 'attended', label: t('insights.dash.a.attended', { n: String(d.expected) }), value: d.attended },
                    { key: 'late', label: t('insights.dash.a.late'), value: d.late, tone: 'amber' as const },
                  ]
                : []),
              { key: 'notCheckedIn', label: t('insights.dash.a.NOT_CHECKED_IN'), value: d.notCheckedIn, tone: 'amber' },
              { key: 'absent', label: t('insights.dash.a.ABSENT'), value: d.absent, tone: 'red' },
              { key: 'onLeave', label: t('insights.dash.a.ON_LEAVE'), value: d.onLeave },
            ]}
          />
          {d.list.length === 0 ? (
            <div className="mt-3">
              <Nothing>{t(d.people ? 'insights.dash.a.allIn' : 'insights.dash.a.nobody')}</Nothing>
            </div>
          ) : (
            <List>
              {d.list.map((x) => (
                <li key={x.userId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                  <span className="min-w-0 truncate">
                    {x.name}
                    {x.employeeCode && <span className="ml-1.5 text-xs text-ink-3">{x.employeeCode}</span>}
                  </span>
                  <span className="text-xs text-ink-2">
                    {word(`insights.dash.a.${x.state}`) ?? t('insights.dash.a.other')}
                    {x.checkInAt && ` · ${fmt.dateTime(x.checkInAt)}`}
                    {x.lateMinutes ? ` · ${tn('insights.dash.a.lateBy', x.lateMinutes)}` : ''}
                  </span>
                </li>
              ))}
            </List>
          )}
          {pager(d)}
        </>
      );
    }
    case 'visits_today':
    case 'my_visits':
      return <Counts items={visitCounts(a.data)} />;
    case 'my_beat_today':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink">{a.data.beats.length ? a.data.beats.map((b) => b.name).join(', ') : t('insights.dash.noBeat')}</p>
          <Counts items={visitCounts(a.data.visits)} />
          {a.data.next && (
            <p className="text-sm text-ink-2">
              {t('insights.dash.next')}{' '}
              <Link to={`/me/visits/${a.data.next.visitId}`} className="font-medium text-brand-700 hover:underline">
                {a.data.next.customerName}
              </Link>
            </p>
          )}
        </div>
      );
    case 'missed_today':
      return a.data.items.length === 0 ? (
        <Nothing>{t('insights.dash.noMissed')}</Nothing>
      ) : (
        <>
          <List>
            {a.data.items.map((x) => (
              <li key={x.exceptionId} className="py-1.5">
                <span className="font-medium">{x.customerName ?? t('insights.dash.hiddenCustomer')}</span>
                <span className="block text-xs text-ink-2">{[x.userName, fmt.date(x.date), x.reason].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </List>
          {pager(a.data)}
        </>
      );
    case 'replanning_actions':
      return a.data.items.length === 0 ? (
        <Nothing>{t('insights.dash.noReplanning')}</Nothing>
      ) : (
        <>
          <List>
            {a.data.items.map((x) => (
              <li key={x.id} className="py-1.5">
                <Link to={`${PAGES.replanning![portal] ?? '/mgr/replanning'}/${x.id}`} className="font-medium text-brand-700 hover:underline">
                  {x.userName}
                </Link>
                <span className="block text-xs text-ink-2">
                  {[word(`p8.replan.trigger.${x.trigger}`), x.from === x.to ? fmt.date(x.from) : t('insights.period.range', { from: fmt.date(x.from), to: fmt.date(x.to) }), tn('insights.dash.openVisits', x.openVisits)].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </List>
          {pager(a.data)}
        </>
      );
    case 'team_live': {
      const d = a.data;
      const live = PAGES.live![portal];
      return (
        <div className="space-y-3">
          <p className="text-xs text-ink-2">{t('insights.dash.asOf', { n: String(d.total), time: fmt.dateTime(d.generatedAt) })}</p>
          <Counts
            items={[
              { key: 'checkedIn', label: t('insights.dash.t.checkedIn'), value: d.attendance?.checkedIn },
              { key: 'onBreak', label: t('insights.dash.t.onBreak'), value: d.attendance?.onBreak },
              { key: 'notCheckedIn', label: t('insights.dash.a.NOT_CHECKED_IN'), value: d.attendance?.notCheckedIn, tone: 'amber' },
              { key: 'live', label: t('insights.dash.t.live'), value: d.tracking?.live, to: live },
              { key: 'silent', label: t('insights.dash.t.offline'), value: d.tracking?.offline, tone: 'amber' },
              { key: 'done', label: t('insights.dash.t.visitsDone'), value: d.visits?.done },
              { key: 'missed', label: t('insights.dash.v.missed'), value: d.visits?.missed, tone: 'red' },
              { key: 'overdue', label: t('insights.dash.alert.TASKS_OVERDUE'), value: d.tasks?.overdue, tone: 'red' },
              { key: 'exceptions', label: t('insights.dash.t.exceptions'), value: d.exceptions?.open, tone: 'amber' },
            ]}
          />
        </div>
      );
    }
    case 'approvals_waiting':
      return (
        <>
          <Counts
            items={[
              { key: 'waiting', label: t('insights.dash.p.waiting'), value: a.data.waiting },
              { key: 'overdue', label: t('insights.dash.p.overdue'), value: a.data.overdue, tone: 'red' },
              { key: 'delegated', label: t('insights.dash.p.delegated'), value: a.data.delegated },
            ]}
          />
          {a.data.oldestAt && <p className="mt-3 text-xs text-ink-2">{t('insights.dash.p.oldest', { time: fmt.dateTime(a.data.oldestAt) })}</p>}
        </>
      );
    case 'exceptions_open':
      return (
        <Counts
          items={[
            { key: 'total', label: t('insights.dash.e.open'), value: a.data.total },
            { key: 'escalated', label: t('insights.dash.e.escalated'), value: a.data.escalated, tone: 'red' },
            ...a.data.byKind.map((x) => ({ key: x.code, label: x.label, value: x.count })),
          ]}
        />
      );
    case 'open_issues':
      return (
        <Counts
          items={[
            { key: 'open', label: t('insights.dash.e.open'), value: a.data.open },
            { key: 'overdue', label: t('insights.dash.k.overdue'), value: a.data.overdue, tone: 'red' },
            ...a.data.byState.map((x) => ({ key: x.code, label: x.label, value: x.count })),
          ]}
        />
      );
    case 'tasks_open':
    case 'my_tasks':
      return (
        <Counts
          items={[
            { key: 'open', label: t('insights.dash.e.open'), value: a.data.open },
            { key: 'dueToday', label: t('insights.dash.k.dueToday'), value: a.data.dueToday, tone: 'amber' },
            { key: 'overdue', label: t('insights.dash.k.overdue'), value: a.data.overdue, tone: 'red' },
          ]}
        />
      );
    case 'my_pending_work':
      return (
        <Counts
          items={[
            { key: 'visitsPending', label: t('insights.dash.w.visitsPending'), value: a.data.visitsPending, to: '/me/visits' },
            { key: 'visitsMissed', label: t('insights.dash.alert.VISITS_MISSED'), value: a.data.visitsMissed, tone: 'red', to: '/me/visits' },
            { key: 'tasksOverdue', label: t('insights.dash.alert.TASKS_OVERDUE'), value: a.data.tasksOverdue, tone: 'red', to: '/me/tasks' },
          ]}
        />
      );
    case 'alerts':
      return a.data.items.every((x) => x.count === 0) ? (
        <Nothing>{t('insights.dash.noAlerts')}</Nothing>
      ) : (
        <Counts
          items={a.data.items.map((x) => ({
            key: x.alert,
            label: [word(`insights.dash.alert.${x.alert}`) ?? x.alert, x.windowDays && x.windowDays > 1 ? tn('insights.dash.lastDays', x.windowDays) : null].filter(Boolean).join(', '),
            value: x.count,
            tone: 'red',
            to: ALERT_PAGE[x.alert] ? PAGES[ALERT_PAGE[x.alert]!]![portal] : undefined,
          }))}
        />
      );
    case 'my_attendance': {
      const d = a.data;
      return (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-ink">{d.dayOff && !d.checkInAt ? (word(`insights.dash.off.${d.dayOff}`) ?? '') : (word(`insights.dash.s.${d.state}`) ?? '')}</p>
          {d.checkInAt && <p className="text-ink-2">{t('insights.dash.s.in', { time: fmt.dateTime(d.checkInAt) })}</p>}
          {d.checkOutAt && <p className="text-ink-2">{t('insights.dash.s.out', { time: fmt.dateTime(d.checkOutAt) })}</p>}
          {d.lateMinutes ? (
            <Badge tone="amber">{tn('insights.dash.a.lateBy', d.lateMinutes)}</Badge>
          ) : null}
        </div>
      );
    }
    case 'target_achievement':
      return <TargetAchievementBody d={a.data} filtered={filtered} />;
    case 'target_trend':
      return <TargetTrendBody d={a.data} filtered={filtered} small={small} />;
    case 'my_target':
      return a.data.items.length === 0 ? (
        <Nothing>{t('insights.dash.noTarget')}</Nothing>
      ) : (
        <List>
          {a.data.items.map((x) => {
            const k = { target: x.target, actual: x.actual, gap: x.gap };
            return (
              <li key={x.type.code} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                <span className="font-medium">{pickLabel(x.type.labels, undefined, x.type.code)}</span>
                <span className="text-ink-2 tabular-nums">
                  {x.actual === null
                    ? t('insights.dash.g.noActual', { target: plan.figure(k, 'target', x.type.unit) })
                    : t('insights.dash.g.of', { actual: plan.figure(k, 'actual', x.type.unit), target: plan.figure(k, 'target', x.type.unit) })}
                  {x.achievementPct !== null && ` · ${plan.achieved(x.achievementPct)}`}
                </span>
              </li>
            );
          })}
        </List>
      );
    default:
      // a card this version of the web does not know yet
      return <Nothing>{t('insights.dash.unknownCard')}</Nothing>;
  }
}

/** §3.3: opening the map is written to the location log, so it opens on a click, never with the page. */
function LiveMapCard({ w, period, filters, portal, api }: CardProps) {
  const [open, setOpen] = useState(false);
  const req = cardRequest(w, period, filters);
  const res = useAnswer(open ? () => api.data(w.id, req) : null, JSON.stringify([w.id, req]));
  const fmt = useInsightFormat();
  const d = res.current?.widget === 'live_map' ? res.current.data : null;
  const to = pageOf(w.widget, portal);
  return (
    <Panel title={w.title} bodyClassName="p-4" className="h-full" actions={to ? <More to={to} title={w.title} /> : undefined}>
      {!open ? (
        <div className="space-y-2">
          <p className="text-sm text-ink-2">{t('insights.dash.mapHint')}</p>
          <Button size="sm" icon={MapPin} onClick={() => setOpen(true)} data-testid="live-map-open">
            {t('insights.dash.mapOpen')}
          </Button>
        </div>
      ) : (
        <InsightAnswer card loading={res.loading || (res.stale && !res.error)} error={res.error} onRetry={res.reload} empty={!!d && d.points.length === 0} emptyTitle={t('insights.dash.mapEmpty')} skeleton={<Skeleton />}>
          {d && (
            <>
              <MapView
                height={260}
                compact
                markers={d.points.map((x) => ({
                  id: x.userId,
                  pos: { lat: x.lat, lng: x.lng },
                  kind: 'person' as const,
                  color: MAP_COLORS.marker,
                  faded: x.status !== 'LIVE',
                  title: [x.name, word(`p9.track.${x.status}`), fmt.dateTime(x.lastSeenAt)].filter(Boolean).join(', '),
                }))}
              />
              <p className="mt-2 text-xs text-ink-2">{d.points.length < d.total ? t('insights.dash.mapSome', { n: String(d.points.length), total: String(d.total) }) : tn('insights.dash.mapAll', d.total)}</p>
            </>
          )}
        </InsightAnswer>
      )}
    </Panel>
  );
}
