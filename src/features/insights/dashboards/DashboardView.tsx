/**
 * Phase 11 §3.1–§3.3 (W3): a dashboard as the organization set it up — the dashboards that fit the person as chips, one
 * period and the filters its cards take (both in the address), the cards in their order and size, and "My cards": hide,
 * move, own period. The layout is the server's; a card without permission or module is not in it. A dashboard, period or
 * filter in the address that is not offered (any more) falls back, it never shows a wrong figure.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { toast } from '@/store/toast';
import { Button, Checkbox, Dialog, EmptyState, Field, IconButton, Segmented, Select } from '@/components/ui';
import { ActionError, ErrorState, LoadingState } from '@/features/platform/ui';
import { insightsApi } from '../api';
import type { FetchFilterOptions } from '../FilterPicker';
import { PeriodPicker } from '../PeriodPicker';
import { PERIOD_PRESETS, type PeriodPreset } from '../types';
import { FigureFilters, useFigureFilters } from '../widgets/FigureFilters';
import { useDashboardPeriod } from '../widgets/useDashboardPeriod';
import { dashboardsApi } from './api';
import { BOARD_FILTERS, choiceBody, myCards, openingBoard, type BoardFilters, type MyCard, type Portal } from './boardModel';
import { DashboardCard } from './cards';
import type { DashboardLayout, WidgetSize } from './types';

type Api = Pick<typeof dashboardsApi, 'list' | 'layout' | 'choose' | 'data'>;
export interface DashboardViewProps {
  portal: Portal;
  api?: Api;
  fetchOptions?: FetchFilterOptions;
}
/** The width of a card: of 1 / 2 / 4 columns on a phone, a tablet and a wide screen. */
const SPAN: Record<WidgetSize, string> = { S: '', M: 'md:col-span-2', L: 'md:col-span-2 xl:col-span-3', FULL: 'md:col-span-2 xl:col-span-4' };

export function DashboardView({ portal, api = dashboardsApi, fetchOptions = insightsApi.filterOptions }: DashboardViewProps) {
  const perms = usePerms();
  const [search, setSearch] = useSearchParams();
  const list = useAsync(() => api.list(), []);
  const asked = search.get('board');
  const key = !list.data ? null : list.data.some((x) => x.key === asked) ? asked : openingBoard(list.data, portal, perms.has('dashboard.org.view'));
  const layout = useAsync(key ? () => api.layout(key) : null, [key]);
  // my new order comes with the answer of the change, without asking again
  const [mine, setMine] = useState<DashboardLayout | null>(null);
  const shown = mine?.key === key ? mine : layout.data?.key === key ? layout.data : null;
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.data && !key) return <EmptyState title={t('insights.dash.noBoard')} description={t('insights.dash.noBoardHint')} />;
  return (
    <>
      {list.data && list.data.length > 1 && key && (
        <div className="mb-4 overflow-x-auto">
          <Segmented
            ariaLabel={t('insights.dash.which')}
            testId="board-choice"
            value={key}
            options={list.data.map((x) => ({ key: x.key, label: x.title }))}
            onChange={(k) => {
              setMine(null);
              setSearch((s) => {
                const next = new URLSearchParams(s);
                next.set('board', k);
                return next;
              });
            }}
          />
        </div>
      )}
      {layout.error && !shown ? <ErrorState error={layout.error} onRetry={layout.reload} /> : !shown ? <LoadingState /> : <Board key={shown.key} l={shown} portal={portal} api={api} fetchOptions={fetchOptions} onMine={setMine} />}
    </>
  );
}

function Board({ l, portal, api, fetchOptions, onMine }: { l: DashboardLayout; portal: Portal; api: Api; fetchOptions: FetchFilterOptions; onMine: (l: DashboardLayout) => void }) {
  const { period, setPeriod, days } = useDashboardPeriod(l.period.preset as PeriodPreset);
  const defs = useMemo(() => BOARD_FILTERS.filter((f) => l.filters.includes(f.param)), [l.filters]);
  const ff = useFigureFilters<BoardFilters>(defs);
  const [arrange, setArrange] = useState(false);
  const cards = l.widgets.filter((w) => !w.hidden);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3" data-testid="board-top">
        <PeriodPicker value={period} onChange={setPeriod} />
        <Button size="sm" variant="secondary" icon={SlidersHorizontal} onClick={() => setArrange(true)} data-testid="board-arrange">
          {t('insights.dash.mine')}
        </Button>
      </div>
      {defs.length > 0 && <FigureFilters testId={`${portal}-filters`} for="DASHBOARD" filterKey={l.key} defs={defs} state={ff} fetchOptions={fetchOptions} />}
      {!ff.ready ? (
        <LoadingState />
      ) : cards.length === 0 ? (
        <EmptyState title={t(l.widgets.length ? 'insights.dash.allHidden' : 'insights.dash.noneOpen')} description={t(l.widgets.length ? 'insights.dash.allHiddenHint' : 'insights.dash.noneOpenHint')} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-4" data-testid="board">
          {cards.map((w) => (
            <Cell key={w.id} size={w.size}>
              <DashboardCard w={w} period={period} oneDay={days.from === days.to} filters={ff.filters} portal={portal} api={api} />
            </Cell>
          ))}
        </div>
      )}
      {arrange && <MyCardsDialog l={l} api={api} onClose={() => setArrange(false)} onSaved={onMine} />}
    </>
  );
}
const Cell = ({ size, children }: { size: WidgetSize; children: ReactNode }) => <div className={cn('min-w-0', SPAN[size] ?? SPAN.M)}>{children}</div>;

function MyCardsDialog({ l, api, onClose, onSaved }: { l: DashboardLayout; api: Api; onClose: () => void; onSaved: (l: DashboardLayout) => void }) {
  const [cards, setCards] = useState<MyCard[]>(() => myCards(l));
  const [period, setPeriod] = useState<PeriodPreset>(l.period.preset as PeriodPreset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const move = (i: number, by: -1 | 1) => {
    const next = [...cards];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    setCards(next);
  };
  const save = useCallback(
    async (body: Parameters<Api['choose']>[1]) => {
      setBusy(true);
      setError(null);
      try {
        onSaved(await api.choose(l.key, body));
        toast.success(t('insights.dash.mineSaved'));
        onClose();
      } catch (e) {
        setError(e);
        setBusy(false);
      }
    },
    [api, l.key, onClose, onSaved],
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('insights.dash.mineTitle', { name: l.title })}
      description={t('insights.dash.mineHint')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => void save({ hidden: [], order: [], period: null })} className="mr-auto" data-testid="mine-reset">
            {t('insights.dash.mineReset')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save(choiceBody(cards, period))} data-testid="mine-save">
            {t('st.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ActionError error={error} />
        <Field label={t('insights.dash.minePeriod')}>
          <Select value={period} onChange={(v) => setPeriod(v as PeriodPreset)} options={PERIOD_PRESETS.map((p) => ({ value: p, label: t(`insights.period.${p}`) }))} />
        </Field>
        <ol className="divide-y divide-line" data-testid="mine-cards">
          {cards.map((c, i) => (
            <li key={c.id} className="flex items-center gap-2 py-1.5">
              <Checkbox className="min-w-0 flex-1" checked={c.shown} onChange={() => setCards(cards.map((x) => (x.id === c.id ? { ...x, shown: !x.shown } : x)))} label={c.title} />
              <IconButton size="sm" icon={ArrowUp} label={t('insights.builder.moveUp', { name: c.title })} disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton size="sm" icon={ArrowDown} label={t('insights.builder.moveDown', { name: c.title })} disabled={i === cards.length - 1} onClick={() => move(i, 1)} />
            </li>
          ))}
        </ol>
      </div>
    </Dialog>
  );
}
