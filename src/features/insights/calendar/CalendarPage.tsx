/**
 * Phase 11 W7: the calendar of the organization, the team and the person (B9 `GET /insights/calendar`, SERVER-PENDING).
 * A month of six weeks from the organization's first day of the week; per day the days off and one line per layer with
 * the server's count — "—" with the reason when there is none, never 0. The days off say whose calendar they are
 * (`calendarBasis`), and a node says when somebody in it has another calendar (`mixed`). A layer the caller may not see
 * is named as left out, not shown empty. A day opens its items (one person) or its people (a node,
 * `/insights/calendar/day`). Month, layers, subject and day are kept in the URL.
 */
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarDays, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { formatList, getLocale, t } from '@/i18n';
import { addDays, orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Checkbox, EmptyState, PageHeader, Panel } from '@/components/ui';
import { ErrorState, LoadingState, Pager } from '@/features/platform/ui';
import { useP9Paths } from '@/features/fieldwork/ui';
import { useOrgFormat } from '@/features/orgcore/ui';
import { insightsApi } from '../api';
import { FilterPicker } from '../FilterPicker';
import { reasonText } from '../kpiFormat';
import { useInsightFormat } from '../useInsightFormat';
import { calendarApi } from './api';
import { calendarItemLink } from './links';
import { CALENDAR_LAYERS, type CalendarAnswer, type CalendarCell, type CalendarLayer } from './types';
import { useLayerSubject } from './useLayerSubject';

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
/** Names of a calendar date in the person's language (weekday, month), never shifted by a time zone. */
const dateName = (date: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(getLocale(), { ...o, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

function CountLine({ cell }: { cell: CalendarCell }) {
  const value = cell.count === null ? '—' : cell.count;
  const why = cell.count === null ? reasonText({ reason: cell.reason ?? 'NO_BASE' }) : null;
  const extra = cell.missed && cell.missed !== '0' ? t('insights.cal.missed', { n: cell.missed }) : cell.movedOn && cell.movedOn !== '0' ? t('insights.cal.movedOn', { n: cell.movedOn }) : null;
  return (
    <li className="flex items-center gap-1.5 text-[11px] leading-4" title={why ?? undefined} data-layer={cell.layer} data-state={cell.count === null ? (cell.reason ?? 'NO_BASE') : 'VALUE'}>
      <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', LAYER_DOT[cell.layer])} />
      <span className="min-w-0 flex-1 truncate text-ink-3">{layerLabel(cell.layer)}</span>
      <span className={cn('tabular-nums', cell.count === null ? 'text-ink-4' : 'font-medium text-ink')}>{value}</span>
      {extra && <span className="sr-only">{extra}</span>}
    </li>
  );
}

export function CalendarPage({ scope }: { scope: CalendarScope }) {
  const [search, setSearch] = useSearchParams();
  const fmt = useInsightFormat();
  const paths = useP9Paths();
  const subject = useLayerSubject();
  const today = orgDayOf();
  const month = /^\d{4}-\d{2}$/.test(search.get('month') ?? '') ? search.get('month')! : today.slice(0, 7);
  const { from, to } = monthGrid(month, fmt.weekStart);
  const shown = useMemo(() => {
    const raw = search.get('layers');
    return raw ? CALENDAR_LAYERS.filter((l) => raw.split(',').includes(l)) : [...CALENDAR_LAYERS];
  }, [search]);
  const day = search.get('day');
  const set = (patch: Record<string, string | null>) =>
    setSearch(
      (s) => {
        const next = new URLSearchParams(s);
        for (const [k, v] of Object.entries(patch))
          if (v === null) next.delete(k);
          else next.set(k, v);
        return next;
      },
      { replace: true },
    );

  // nothing chosen: the first node the caller sees (their own place in the tree), else their own calendar
  const mine = scope === 'MINE';
  const firstNode = useAsync(mine || subject.nodeId || subject.userId ? null : () => insightsApi.filterOptions({ for: 'CALENDAR', kind: 'NODE', pageSize: 1 }), [mine, subject.nodeId, subject.userId]);
  const fallbackNode = firstNode.data?.available ? (firstNode.data.items[0]?.id ?? null) : null;
  const defaultKnown = mine || !!subject.nodeId || !!subject.userId || !!firstNode.data || !!firstNode.error;
  const nodeId = mine ? null : (subject.nodeId ?? (subject.userId ? null : fallbackNode));
  const userId = mine ? null : subject.userId;
  const ready = subject.ready && defaultKnown && shown.length > 0;
  const key = JSON.stringify([from, to, nodeId, userId, shown]);
  const res = useAsync(ready ? () => calendarApi.calendar({ from, to, ...(nodeId ? { nodeId } : userId ? { userId } : { mine: true }), layers: shown }) : null, [key, ready]);
  const a = res.data;
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => dateName(addDays(from, i), { weekday: 'short' })), [from]);
  const title = t(scope === 'ORG' ? 'insights.nav.calendar' : scope === 'TEAM' ? 'insights.nav.teamCalendar' : 'insights.nav.myCalendar');

  return (
    <>
      <PageHeader title={title} icon={CalendarDays} description={a ? a.subject.name : undefined} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1" role="group" aria-label={t('insights.cal.month')}>
          <Button size="sm" icon={ChevronLeft} aria-label={t('insights.cal.prev')} onClick={() => set({ month: monthAdd(month, -1), day: null })} data-testid="cal-prev" />
          <span className="min-w-36 text-center text-sm font-semibold text-ink" data-testid="cal-month">
            {dateName(`${month}-01`, { month: 'long', year: 'numeric' })}
          </span>
          <Button size="sm" icon={ChevronRight} aria-label={t('insights.cal.next')} onClick={() => set({ month: monthAdd(month, 1), day: null })} data-testid="cal-next" />
          <Button size="sm" variant="ghost" onClick={() => set({ month: null, day: today })}>
            {t('insights.cal.today')}
          </Button>
        </div>
        {!mine && (
          <>
            <FilterPicker
              id="cal-node"
              className="w-56"
              label={t('insights.filters.node')}
              for="CALENDAR"
              kind="NODE"
              value={subject.nodeId}
              onChange={(id) => subject.choose('nodeId', id)}
              onChecked={(c) => subject.onChecked('nodeId', c)}
              fetchOptions={insightsApi.filterOptions}
            />
            <FilterPicker
              id="cal-person"
              className="w-56"
              label={t('insights.filters.employee')}
              for="CALENDAR"
              kind="EMPLOYEE"
              value={subject.userId}
              onChange={(id) => subject.choose('userId', id)}
              onChecked={(c) => subject.onChecked('userId', c)}
              fetchOptions={insightsApi.filterOptions}
            />
          </>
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
              set({ layers: next.length === CALENDAR_LAYERS.length ? null : next.join(',') });
            }}
          />
        ))}
      </fieldset>

      {shown.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t('insights.cal.noLayers')} description={t('insights.cal.noLayersHint')} />
      ) : res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !a || res.loading ? (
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
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface" data-testid="cal-grid">
            <div className="grid min-w-[720px] grid-cols-7" role="grid" aria-label={title}>
              <div role="row" className="contents">
                {weekdays.map((w, i) => (
                  <div key={i} role="columnheader" className="border-b border-line px-2 py-1.5 text-xs font-medium text-ink-3">
                    {w}
                  </div>
                ))}
              </div>
              {Array.from({ length: 6 }, (_, w) => (
                <div role="row" className="contents" key={w}>
                  {a.days.slice(w * 7, w * 7 + 7).map((d) => {
                    const outside = d.date.slice(0, 7) !== month;
                    const selected = d.date === day;
                    return (
                      <div
                        key={d.date}
                        role="gridcell"
                        aria-selected={selected}
                        className={cn('min-h-28 border-b border-r border-line p-1.5', outside && 'bg-surface-2/60', d.off.length > 0 && 'bg-slate-50')}
                      >
                        <button
                          type="button"
                          className={cn(
                            'mb-1 flex w-full items-center gap-1 rounded-md px-1 text-left text-xs hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-600',
                            selected && 'bg-mint ring-1 ring-brand-600',
                          )}
                          onClick={() => set({ day: selected ? null : d.date })}
                          aria-label={t('insights.cal.openDay', { date: fmt.date(d.date) })}
                          data-testid={`cal-day-${d.date}`}
                        >
                          <span className={cn('tabular-nums', d.date === a.today ? 'rounded-full bg-brand-600 px-1.5 font-semibold text-white' : outside ? 'text-ink-4' : 'font-medium text-ink')}>
                            {d.date.slice(8, 10)}
                          </span>
                          {d.off.map((o, i) => (
                            <Badge key={i} tone={o.kind === 'HOLIDAY' ? 'amber' : 'neutral'} className="truncate text-[10px]">
                              {o.kind === 'HOLIDAY' ? (o.name ?? t('insights.cal.holiday')) : t('insights.cal.weeklyOff')}
                              {o.half ? ` · ${t('insights.cal.half')}` : ''}
                              {o.optional ? ` · ${t('insights.cal.optional')}` : ''}
                            </Badge>
                          ))}
                        </button>
                        <ul>
                          {d.cells.map((c) => (
                            <CountLine key={c.layer} cell={c} />
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          {day && a.days.some((d) => d.date === day) && <DayPanel answer={a} date={day} paths={paths} />}
        </>
      )}
    </>
  );
}

function CalendarNotes({ answer: a }: { answer: CalendarAnswer }) {
  const notes: { key: string; text: string; warn?: boolean }[] = [];
  notes.push({ key: 'basis', text: a.calendarBasis === 'PERSON' ? t('insights.cal.basisPerson', { name: a.subject.name }) : t('insights.cal.basisOrg') });
  if (a.mixed) notes.push({ key: 'mixed', text: t('insights.cal.mixed', { name: a.subject.name }), warn: true });
  if (a.omitted.length) notes.push({ key: 'omitted', text: t('insights.cal.omitted', { list: formatList(a.omitted.map((o) => `${layerLabel(o.layer)} (${omitLabel(o.reason)})`)) }) });
  if (a.hiddenPeople) notes.push({ key: 'hidden', text: t('insights.cal.hiddenPeople') });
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
  return (
    <Panel title={dateName(date, { weekday: 'long', day: 'numeric', month: 'long' })} className="mt-4" bodyClassName="p-3">
      <div data-testid="cal-day-panel" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {d.cells.map((c) => (
          <section key={c.layer} data-testid={`cal-day-${c.layer}`}>
            <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-ink">
              <span aria-hidden className={cn('h-2 w-2 rounded-full', LAYER_DOT[c.layer])} />
              {layerLabel(c.layer)}
              <span className="ml-auto tabular-nums">{c.count ?? '—'}</span>
            </h3>
            {c.count === null ? (
              <p className="text-xs text-ink-3">{reasonText({ reason: c.reason ?? 'NO_BASE' })}</p>
            ) : person ? (
              <ItemList cell={c} paths={paths} />
            ) : (
              <NodeDay nodeId={a.subject.id} date={date} layer={c.layer} />
            )}
          </section>
        ))}
      </div>
    </Panel>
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
        return (
          <li key={it.id} className="flex items-baseline gap-2 py-1">
            {it.time && <span className="w-12 shrink-0 text-xs text-ink-3 tabular-nums">{of.time(it.time)}</span>}
            {href ? (
              <Link to={href} className="min-w-0 flex-1 truncate text-brand-700 hover:underline">
                {it.title}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate">{it.title}</span>
            )}
            <Badge tone="neutral">{it.stateLabel}</Badge>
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
  const res = useAsync(() => calendarApi.day({ date, nodeId, layer, page, pageSize: DAY_PAGE }), [date, nodeId, layer, page]);
  const a = res.data;
  if (res.error) return <ErrorState compact error={res.error} onRetry={res.reload} />;
  if (!a) return <LoadingState />;
  if (!a.rows.length) return <p className="text-xs text-ink-3">{t('insights.cal.nobody')}</p>;
  return (
    <>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-line">
          {a.rows.map((r) => (
            <tr key={r.user.id}>
              <td className={cn('py-1', r.user.inactive && 'text-ink-3')}>{r.user.name}</td>
              <td className="py-1 text-right tabular-nums" title={r.count === null ? reasonText({ reason: r.reason ?? 'NO_BASE' }) : undefined}>
                {r.count ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {a.hiddenPeople && <p className="mt-1 text-xs text-ink-3">{t('insights.cal.hiddenPeople')}</p>}
      <Pager
        className="mt-2"
        page={a.pagination.page}
        pageSize={a.pagination.pageSize}
        total={a.pagination.total}
        hasMore={a.pagination.page * a.pagination.pageSize < a.pagination.total}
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
