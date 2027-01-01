/**
 * Phase 11 W7: the calendar of the organization, the team and the person (B9 `GET /insights/calendar`; build guide
 * calendar views, contract §7.1). A month (six weeks), a week or a day, each from the organization's first day of the
 * week; on a phone-sized screen the day is the default. Per day the days off and one line per layer with the server's
 * count — "—" with the reason when there is none, never 0; "moved on" and "missed" shown. The days off say whose
 * calendar they are (`calendarBasis`), and a node says when somebody in it has another calendar (`mixed`). A layer the
 * caller may not see is named as left out, not shown empty. A day opens its items (one person) or its people (a node,
 * `/insights/calendar/day`). View, month or date, layers, subject and day are kept in the URL.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarDays, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { formatList, getLocale, t } from '@/i18n';
import { addDays, orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useAsync } from '@/auth/hooks';
import { useAnswer } from '../useAnswer';
import { Badge, Button, Checkbox, EmptyState, PageHeader, Panel, Segmented } from '@/components/ui';
import { ErrorState, LoadingState, Pager } from '@/features/platform/ui';
import { useP9Paths } from '@/features/fieldwork/ui';
import { useOrgFormat } from '@/features/orgcore/ui';
import { insightsApi } from '../api';
import { reasonText } from '../kpiFormat';
import { weekStartOf } from '../period';
import { useInsightFormat } from '../useInsightFormat';
import { calendarApi } from './api';
import { calendarItemLink } from './links';
import { CALENDAR_LAYERS, type CalendarAnswer, type CalendarCell, type CalendarLayer } from './types';
import { SubjectPickers } from './SubjectPickers';
import { stateText } from './stateText';
import { useLayerSubject } from './useLayerSubject';
import { isDate } from './dates';

export type CalendarScope = 'ORG' | 'TEAM' | 'MINE';
const DAY_PAGE = 25;
const LAYER_DOT: Record<CalendarLayer, string> = {
  planned_visits: 'bg-sky-500',
  completed_visits: 'bg-emerald-600',
  pending_visits: 'bg-amber-500',
  tasks: 'bg-violet-500',
  leave: 'bg-rose-400',
  attendance: 'bg-slate-500',
};
const layerLabel = (l: CalendarLayer) => t(`insights.cal.layer.${l}`);
const omitLabel = (r: string) => t(r === 'MODULE' ? 'insights.cal.omit.MODULE' : r === 'SCOPE' ? 'insights.cal.omit.SCOPE' : 'insights.cal.omit.PERMISSION');

/** The six weeks shown for a month: from the first day of the week on or before the 1st, 42 days (B9's limit). */
export function monthGrid(month: string, weekStart: number): { from: string; to: string } {
  const first = `${month}-01`;
  const iso = ((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const from = addDays(first, -((iso - weekStart + 7) % 7));
  return { from, to: addDays(from, 41) };
}
const monthAdd = (month: string, n: number) => addDays(`${month}-15`, n * 30).slice(0, 7);
export const CALENDAR_VIEWS = ['month', 'week', 'day'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A phone-sized screen opens on the day (B9 §7.1); the view in the address always wins. */
const narrowScreen = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches;
/** The layers in the address: absent = all, `none` = none chosen. */
function layersFrom(raw: string | null): CalendarLayer[] {
  if (raw === null) return [...CALENDAR_LAYERS];
  return CALENDAR_LAYERS.filter((l) => raw.split(',').includes(l));
}
/** Names of a calendar date in the person's language (weekday, month), never shifted by a time zone. */
const dateName = (date: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(getLocale(), { ...o, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

const offText = (o: CalendarAnswer['days'][number]['off'][number]) =>
  [o.kind === 'HOLIDAY' ? (o.name ?? t('insights.cal.holiday')) : t('insights.cal.weeklyOff'), o.half && t('insights.cal.half'), o.optional && t('insights.cal.optional')].filter(Boolean).join(' · ');

/** Why a count is missing: the server's reason; without one "not available", never a guess. */
const leaveLater = (date: string, today: string, cells: readonly CalendarCell[]) => date > today && cells.some((c) => c.layer === 'leave' && c.count === null && c.reason === 'NO_BASE');
const leaveLaterText = () => t('insights.cal.leaveLater', { page: t('p9.nav.leave') });
const whyNone = (reason: string | null | undefined) => (reason ? reasonText({ reason }) : t('insights.notAvailable'));

/** "moved on" (planned) and "missed" (pending) of a count, when there are any. */
const partsOf = (c: { movedOn?: string; missed?: string }) =>
  [c.movedOn && c.movedOn !== '0' && t('insights.cal.movedOn', { n: c.movedOn }), c.missed && c.missed !== '0' && t('insights.cal.missed', { n: c.missed })].filter((x): x is string => !!x);

function CountLine({ cell }: { cell: CalendarCell }) {
  const why = cell.count === null ? whyNone(cell.reason) : null;
  const parts = partsOf(cell);
  return (
    <li className="text-[11px] leading-4" data-layer={cell.layer} data-state={cell.count === null ? (cell.reason ?? 'NONE') : 'VALUE'}>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', LAYER_DOT[cell.layer])} />
        <span className="min-w-0 flex-1 truncate text-ink-3">{layerLabel(cell.layer)}</span>
        <span className={cn('tabular-nums', cell.count === null ? 'text-ink-4' : 'font-medium text-ink')}>{cell.count ?? '—'}</span>
      </span>
      {why && <span className="block truncate pl-3 text-[10px] text-ink-4">{why}</span>}
      {parts.map((x) => (
        <span key={x} className="block truncate pl-3 text-[10px] text-ink-3">
          {x}
        </span>
      ))}
    </li>
  );
}

export function CalendarPage({ scope }: { scope: CalendarScope }) {
  const [search, setSearch] = useSearchParams();
  const fmt = useInsightFormat();
  const paths = useP9Paths();
  const subject = useLayerSubject();
  const today = orgDayOf();
  const rawView = search.get('view');
  // no view in the address: a place in it decides (a date is a day, a month a month), else the size of the screen
  const [narrow] = useState(narrowScreen);
  const view: CalendarView = (CALENDAR_VIEWS as readonly string[]).includes(rawView ?? '')
    ? (rawView as CalendarView)
    : search.get('date')
      ? 'day'
      : search.get('month') || search.get('day')
        ? 'month'
        : narrow
          ? 'day'
          : 'month';
  const month = MONTH_RE.test(search.get('month') ?? '') ? search.get('month')! : today.slice(0, 7);
  const rawDate = search.get('date');
  const date = isDate(rawDate) ? rawDate : today;
  const { from, to } =
    view === 'month' ? monthGrid(month, fmt.weekStart) : view === 'week' ? { from: weekStartOf(date, fmt.weekStart), to: addDays(weekStartOf(date, fmt.weekStart), 6) } : { from: date, to: date };
  const shown = useMemo(() => layersFrom(search.get('layers')), [search]);
  const day = view === 'day' ? date : search.get('day');
  /** `push`: a new place in the browser's history (another view, a step, today), so Back returns to it. */
  const set = (patch: Record<string, string | null>, push = false) =>
    setSearch(
      (s) => {
        const next = new URLSearchParams(s);
        for (const [k, v] of Object.entries(patch))
          if (v === null) next.delete(k);
          else next.set(k, v);
        // the view shown is written with every change, so what is left out of the address never changes it
        if (!next.get('view')) next.set('view', view);
        // another day, period or view: the pages of the day's lists start again
        if (['day', 'month', 'date', 'view'].some((k) => k in patch)) for (const l of CALENDAR_LAYERS) next.delete(`p_${l}`);
        return next;
      },
      { replace: !push },
    );
  const step = (n: number) => (view === 'month' ? set({ month: monthAdd(month, n), day: null }, true) : set({ date: addDays(date, n * (view === 'week' ? 7 : 1)), day: null }, true));
  const switchView = (v: CalendarView) => {
    if (v === view) return; // the view already shown: no new entry in the history
    // keep the place: the open day, else today when it is in the shown days, else the first day
    const at = day ?? (view !== 'month' ? date : today.slice(0, 7) === month ? today : `${month}-01`);
    set(
      v === 'month' ? { view: v, month: at.slice(0, 7), date: null, day: day && day.slice(0, 7) === at.slice(0, 7) ? day : null } : { view: v, date: at, month: null, day: v === 'week' ? day : null },
      true,
    );
  };

  // nothing chosen: the first node the caller sees (their own place in the tree), else their own calendar
  const mine = scope === 'MINE';
  const firstNode = useAsync(mine || subject.node || subject.userId ? null : () => insightsApi.filterOptions({ for: 'CALENDAR', kind: 'NODE', pageSize: 1 }), [mine, subject.node, subject.userId]);
  const fallbackNode = firstNode.data?.available ? (firstNode.data.items[0]?.id ?? null) : null;
  const defaultKnown = mine || !!subject.node || !!subject.userId || !!firstNode.data;
  const nodeId = mine ? null : (subject.node ?? (subject.userId ? null : fallbackNode));
  const userId = mine ? null : subject.userId;
  const ready = subject.ready && defaultKnown && shown.length > 0;
  const key = JSON.stringify([from, to, nodeId, userId, shown]);
  // the month belongs to its subject and layers: when they change (even while the default team is looked up) the old
  // month goes at once (useAnswer `current`); a refresh of the same question keeps it
  const res = useAnswer(ready ? () => calendarApi.calendar({ from, to, ...(nodeId ? { nodeId } : userId ? { userId } : { mine: true }), layers: shown }) : null, key);
  const a = res.current;
  // a day opened or closed by a click is said by a live region; the focus stays on the day (review D10)
  const [said, setSaid] = useState('');
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => dateName(addDays(from, i), { weekday: 'short' })), [from]);
  const heading =
    view === 'month'
      ? dateName(`${month}-01`, { month: 'long', year: 'numeric' })
      : view === 'week'
        ? t('insights.period.range', { from: fmt.date(from), to: fmt.date(to) })
        : dateName(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const title = t(scope === 'ORG' ? 'insights.nav.calendar' : scope === 'TEAM' ? 'insights.nav.teamCalendar' : 'insights.nav.myCalendar');

  return (
    <>
      <PageHeader title={title} icon={CalendarDays} description={a ? a.subject.name : undefined} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Segmented
          size="sm"
          ariaLabel={t('insights.cal.view')}
          testId="cal-view"
          value={view}
          onChange={switchView}
          options={CALENDAR_VIEWS.map((v) => ({ key: v, label: t(`insights.cal.view.${v}`) }))}
        />
        <div className="flex items-center gap-1" role="group" aria-label={t(`insights.cal.view.${view}`)}>
          <Button size="sm" icon={ChevronLeft} aria-label={t(`insights.cal.prev.${view}`)} onClick={() => step(-1)} data-testid="cal-prev" />
          <span className="min-w-36 text-center text-sm font-semibold text-ink" data-testid="cal-month" aria-live="polite">
            {heading}
          </span>
          <Button size="sm" icon={ChevronRight} aria-label={t(`insights.cal.next.${view}`)} onClick={() => step(1)} data-testid="cal-next" />
          <Button size="sm" variant="ghost" onClick={() => set(view === 'month' ? { month: null, day: today } : { date: null, day: null }, true)}>
            {t('insights.cal.today')}
          </Button>
        </div>
        {!mine && (
          <div className="flex flex-wrap items-end gap-3" data-testid="cal-subject">
            <SubjectPickers screen="CALENDAR" prefix="cal" subject={subject} />
          </div>
        )}
      </div>
      <fieldset className="mb-3 flex flex-wrap gap-x-4 gap-y-1" data-testid="cal-layers">
        <legend className="sr-only">{t('insights.cal.layers')}</legend>
        {CALENDAR_LAYERS.map((l) => (
          <Checkbox
            key={l}
            data-testid={`cal-layer-${l}`}
            checked={shown.includes(l)}
            label={layerLabel(l)}
            onChange={(on) => {
              const next = on ? CALENDAR_LAYERS.filter((x) => x === l || shown.includes(x)) : shown.filter((x) => x !== l);
              set({ layers: next.length === CALENDAR_LAYERS.length ? null : next.length ? next.join(',') : 'none' });
            }}
          />
        ))}
      </fieldset>

      {shown.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t('insights.cal.noLayers')} description={t('insights.cal.noLayersHint')} />
      ) : firstNode.error ? (
        <ErrorState error={firstNode.error} onRetry={firstNode.reload} />
      ) : res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !a ? (
        <LoadingState />
      ) : a.layers.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t('insights.cal.nothingVisible')}
          description={t('insights.cal.omitted', { list: formatList(a.omitted.map((o) => `${layerLabel(o.layer)} (${omitLabel(o.reason)})`)) })}
        />
      ) : (
        <>
          <CalendarNotes answer={a} />
          {view !== 'day' && (
            <div className="overflow-x-auto rounded-2xl border border-line bg-surface" data-testid="cal-grid">
              <table className="w-full min-w-[720px] table-fixed border-collapse" aria-label={`${title}: ${heading}`}>
                <thead>
                  <tr>
                    {weekdays.map((w, i) => (
                      <th key={i} scope="col" className="border-b border-line px-2 py-1.5 text-left text-xs font-medium text-ink-3">
                        {w}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: a.days.length / 7 }, (_, w) => (
                    <tr key={w}>
                      {a.days.slice(w * 7, w * 7 + 7).map((d) => (
                        <DayCell
                          key={d.date}
                          d={d}
                          today={a.today}
                          outside={view === 'month' && d.date.slice(0, 7) !== month}
                          tall={view === 'week'}
                          selected={d.date === day}
                          onOpen={() => {
                            const name = dateName(d.date, { weekday: 'long', day: 'numeric', month: 'long' });
                            setSaid(t(d.date === day ? 'insights.cal.dayClosed' : 'insights.cal.dayOpened', { date: name }));
                            set({ day: d.date === day ? null : d.date });
                          }}
                        />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {day && a.days.some((d) => d.date === day) && <DayPanel answer={a} date={day} paths={paths} />}
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite" data-testid="cal-said">
        {said}
      </p>
    </>
  );
}

function DayCell({ d, today, outside, tall, selected, onOpen }: { d: CalendarAnswer['days'][number]; today: string; outside: boolean; tall: boolean; selected: boolean; onOpen: () => void }) {
  const fmt = useInsightFormat();
  return (
    <td
      className={cn('border-r border-b border-line p-1.5 align-top', tall ? 'h-48' : 'h-28', outside && 'bg-surface-2/60', d.off.length > 0 && 'bg-slate-50')}
      aria-current={d.date === today ? 'date' : undefined}
    >
      <button
        type="button"
        className={cn(
          'mb-1 flex w-full items-center gap-1 rounded-md px-1 text-left text-xs hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-600',
          selected && 'bg-mint ring-1 ring-brand-600',
        )}
        onClick={onOpen}
        aria-pressed={selected}
        aria-label={[t('insights.cal.openDay', { date: fmt.date(d.date) }), ...d.off.map(offText)].join(', ')}
        data-testid={`cal-day-${d.date}`}
      >
        <span className={cn('tabular-nums', d.date === today ? 'rounded-full bg-brand-600 px-1.5 font-semibold text-white' : outside ? 'text-ink-4' : 'font-medium text-ink')}>
          {d.date.slice(8, 10)}
        </span>
        {d.off.map((o, i) => (
          <Badge key={i} tone={o.kind === 'HOLIDAY' ? 'amber' : 'neutral'} className="truncate text-[10px]">
            {offText(o)}
          </Badge>
        ))}
      </button>
      <ul>
        {d.cells.map((c) => (
          <CountLine key={c.layer} cell={c} />
        ))}
      </ul>
    </td>
  );
}

function CalendarNotes({ answer: a }: { answer: CalendarAnswer }) {
  const notes: { key: string; text: string; warn?: boolean }[] = [];
  notes.push({ key: 'basis', text: a.calendarBasis === 'PERSON' ? t('insights.cal.basisPerson', { name: a.subject.name }) : t('insights.cal.basisOrg') });
  if (a.mixed) notes.push({ key: 'mixed', text: t('insights.cal.mixed', { name: a.subject.name }), warn: true });
  if (a.omitted.length) notes.push({ key: 'omitted', text: t('insights.cal.omitted', { list: formatList(a.omitted.map((o) => `${layerLabel(o.layer)} (${omitLabel(o.reason)})`)) }) });
  if (a.hiddenPeople) notes.push({ key: 'hidden', text: t('insights.cal.hiddenPeople') });
  // leave is a figure, so a later day has none, also when the leave is approved (P11-B9-1)
  if (a.days.some((d) => leaveLater(d.date, a.today, d.cells))) notes.push({ key: 'leave-later', text: leaveLaterText() });
  return (
    <ul className="mb-3 space-y-1" data-testid="cal-notes">
      {notes.map((n) => (
        <li key={n.key} data-note={n.key} className={cn('flex items-start gap-1.5 text-xs', n.warn ? 'text-amber-800' : 'text-ink-3')}>
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
          {n.text}
        </li>
      ))}
    </ul>
  );
}

function DayPanel({ answer: a, date, paths }: { answer: CalendarAnswer; date: string; paths: ReturnType<typeof useP9Paths> }) {
  const d = a.days.find((x) => x.date === date)!;
  const person = a.subject.kind !== 'NODE';
  const name = dateName(date, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div role="region" aria-label={name} data-testid="cal-day-region">
      <Panel title={name} className="mt-4" bodyClassName="p-3">
        {d.off.length > 0 && (
          <p className="mb-3 flex flex-wrap gap-1" data-testid="cal-day-off">
            {d.off.map((o, i) => (
              <Badge key={i} tone={o.kind === 'HOLIDAY' ? 'amber' : 'neutral'}>
                {offText(o)}
              </Badge>
            ))}
          </p>
        )}
        <div data-testid="cal-day-panel" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {d.cells.map((c) => (
            <section key={c.layer} data-testid={`cal-day-${c.layer}`}>
              <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-ink">
                <span aria-hidden className={cn('h-2 w-2 rounded-full', LAYER_DOT[c.layer])} />
                {layerLabel(c.layer)}
                <span className="ml-auto tabular-nums">{c.count ?? '—'}</span>
              </h3>
              {partsOf(c).map((x) => (
                <p key={x} className="text-xs text-ink-3">
                  {x}
                </p>
              ))}
              {c.count === null ? (
                <p className="text-xs text-ink-3">{leaveLater(date, a.today, [c]) ? leaveLaterText() : whyNone(c.reason)}</p>
              ) : person ? (
                <ItemList cell={c} paths={paths} />
              ) : (
                <NodeDay key={`${a.subject.id}|${date}`} nodeId={a.subject.id} date={date} layer={c.layer} />
              )}
            </section>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function ItemList({ cell, paths }: { cell: CalendarCell; paths: ReturnType<typeof useP9Paths> }) {
  const of = useOrgFormat();
  const items = cell.items ?? [];
  if (!items.length) return <p className="text-xs text-ink-3">{t('insights.cal.noItems')}</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {items.map((it) => {
        const href = calendarItemLink(it.link, paths);
        const name = it.title?.trim() || layerLabel(cell.layer); // an attendance day (or an item without a title) has none
        const state = stateText(it.state, it.stateLabel);
        return (
          <li key={it.id} className="flex items-baseline gap-2 py-1">
            {it.time && <span className="w-12 shrink-0 text-xs text-ink-3 tabular-nums">{of.time(it.time)}</span>}
            {href ? (
              <Link to={href} className="min-w-0 flex-1 truncate text-brand-700 hover:underline">
                {name}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate">{name}</span>
            )}
            {state && <Badge tone="neutral">{state}</Badge>}
          </li>
        );
      })}
      {cell.more ? <li className="py-1 text-xs text-ink-3">{t('insights.cal.more', { n: cell.more })}</li> : null}
    </ul>
  );
}

function NodeDay({ nodeId, date, layer }: { nodeId: string; date: string; layer: CalendarLayer }) {
  const [search, setSearch] = useSearchParams();
  const page = Number(search.get(`p_${layer}`) ?? 1) || 1;
  // the old names go at once; one NodeDay is one node, day and layer (DayPanel keys it), so an outdated answer is only
  // another page of it: the rows are replaced, the pager stays (the focus stays on it, review MM6)
  const res = useAnswer(() => calendarApi.day({ date, nodeId, layer, page, pageSize: DAY_PAGE }), JSON.stringify([date, nodeId, layer, page]));
  const a = res.data;
  if (res.error) return <ErrorState compact error={res.error} onRetry={res.reload} />;
  if (!a) return <LoadingState />;
  if (!res.stale && !a.rows.length) return <p className="text-xs text-ink-3">{t('insights.cal.nobody')}</p>;
  return (
    <>
      {res.stale ? (
        <LoadingState />
      ) : (
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {a.rows.map((r) => (
              <tr key={r.user.id}>
                <th scope="row" className={cn('py-1 text-left font-normal', r.user.inactive && 'text-ink-3')}>
                  {r.user.name}
                  {r.user.inactive && (
                    <Badge tone="neutral" className="ml-2">
                      {t('insights.breakdown.inactivePerson')}
                    </Badge>
                  )}
                  {partsOf(r).map((x) => (
                    <span key={x} className="block text-xs text-ink-3">
                      {x}
                    </span>
                  ))}
                </th>
                <td className="py-1 text-right tabular-nums">
                  {r.count ?? '—'}
                  {r.count === null && <span className="block text-xs text-ink-3">{whyNone(r.reason)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!res.stale && a.hiddenPeople && <p className="mt-1 text-xs text-ink-3">{t('insights.cal.hiddenPeople')}</p>}
      <Pager
        className="mt-2"
        page={page}
        pageSize={a.pagination.pageSize}
        total={a.pagination.total}
        // counted from the page asked for, so quick clicks on "next" never ask past the end while one loads
        hasMore={page * a.pagination.pageSize < a.pagination.total}
        onPage={(p) =>
          setSearch(
            (s) => {
              const next = new URLSearchParams(s);
              next.set(`p_${layer}`, String(p));
              return next;
            },
            { replace: true },
          )
        }
      />
    </>
  );
}

export const OrgCalendarPage = () => <CalendarPage scope="ORG" />;
export const TeamCalendarPage = () => <CalendarPage scope="TEAM" />;
export const MyCalendarPage = () => <CalendarPage scope="MINE" />;
