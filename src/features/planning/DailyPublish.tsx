/**
 * Daily plan publish (PHASE8_CONTRACT §2 daily plans, §8; shapes §11.2). The day's DAY plans — copies of the PLANNED
 * items of each person's approved / running weekly plan — are ordinary plans (`GET /admin/plans?kind=DAY&periodId=`).
 * A manager prepares them (`POST /admin/planning/daily/generate`; the server job also does it for today and tomorrow)
 * and publishes the selection (`POST /admin/planning/daily/publish`), which creates the day's visits. Past days cannot
 * be published (400 PAST_DAY), so the button is off for them.
 */
import { usableDate } from '@/lib/dateEntry';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { CalendarCheck, RefreshCw, Send } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsyncFor } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Button, Callout, DataTable, EmptyState, Field, FilterBar, PageHeader, SearchInput, type Column, UrlDateFilter } from '@/components/ui';
import { LoadingState, Pager, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { DeniedState } from '@/features/rbac/ui';
import { TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { dailyApi, periodsApi, plansApi } from './api';
import { madeByOwner, planState, waitsOnPlan, type DailyGenerateResult, type DailyPublishResult, type PlanRow } from './schemas';
import { ActionDialog, OwnPlanBadge, StateBadge, usePlanFormat, useP8, weekdayOf } from './ui';
import { labelOf } from '@/features/studio/hooks';

/**
 * Ready to publish (code review M3): not yet published, not waiting for approval, in an OPEN-category state (engine
 * vocabulary), and — when the server lists the moves — offering `publish`. The server still decides.
 */
export const isReady = (r: PlanRow) => {
  // §11.9.5: a submitted plan (e.g. an own daily plan from the phone) waits for a decision, not for Publish
  if (r.publishedAt || r.pendingApproval || waitsOnPlan(r) || r.statusCategory !== 'OPEN') return false;
  const acts = (r as { actions?: { action?: string }[] }).actions;
  return !Array.isArray(acts) || acts.some((a) => a?.action === 'publish');
};

export default function DailyPublishPage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const today = orgDayOf();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(f('date')) ? usableDate(f('date')) || today : today;
  const past = date < today;
  const [q, setQ] = useState(f('q'));
  const dq = useDebounced(q.trim(), 300);
  const [nodeName, setNodeName] = useState<string | null>(null);
  // Publishing cannot be taken back: only the chosen day's own answer counts, never the one of the day before it.
  const period = useAsyncFor(date, p.planView ? () => periodsApi.list({ kind: 'DAY', containing: date }).then((l) => l[0] ?? null) : null, [date, p.planView]);
  const periodId = period.data?.id ?? null;
  const list = usePaged(
    p.planView && periodId ? (pg) => plansApi.list({ kind: 'DAY', periodId, nodeId: f('node') || undefined, q: dq || undefined, page: pg, pageSize: 50 }) : null,
    [periodId, f('node'), dq],
    [page, setPage],
  );
  const [selected, setSelected] = useState<string[]>([]);
  // Selection survives paging (UI review L6): the rows picked on other pages are kept with their item counts.
  const [pickedRows, setPickedRows] = useState<Map<string, PlanRow>>(new Map());
  const [dialog, setDialog] = useState<null | 'publish' | 'publishAll' | 'generate'>(null);
  const [result, setResult] = useState<DailyPublishResult | null>(null);
  const [generated, setGenerated] = useState<DailyGenerateResult | null>(null);
  const key = useAttemptKey();
  // The plans picked for another day are not picked for this one.
  useEffect(() => {
    setSelected([]);
    setPickedRows(new Map());
    setDialog(null);
  }, [date]);
  const rows = list.current?.rows ?? [];
  const known = new Map([...pickedRows, ...rows.map((r) => [r.id, r] as const)]);
  const chosen = selected.filter((id) => {
    const r = known.get(id);
    return r ? isReady(r) : false;
  });
  const choose = (ids: string[]) => {
    setSelected(ids);
    setPickedRows((m) => {
      const n = new Map([...m].filter(([id]) => ids.includes(id)));
      for (const r of rows) if (ids.includes(r.id)) n.set(r.id, r);
      return n;
    });
  };
  const anyReady = rows.some(isReady);
  const reload = () => {
    period.reload();
    list.reload();
  };
  const cols: Column<PlanRow>[] = useMemo(
    () => [
      {
        key: 'owner',
        header: term.employee,
        cell: (r) => (
          <Link to={paths.plan(r.id)} className="font-medium text-ink-1 underline-offset-2 hover:underline">
            {r.ownerName ?? r.title}
          </Link>
        ),
      },
      {
        key: 'weekly',
        header: t('p8.daily.weekly'),
        cell: (r) =>
          r.parentPlanId ? (
            <Link to={paths.plan(r.parentPlanId)} className="text-brand-700 underline underline-offset-2" aria-label={t('p8.daily.openWeekly', { name: r.ownerName ?? r.title })}>
              {t('p8.daily.openWeeklyShort')}
            </Link>
          ) : (
            <span className="text-ink-3">—</span>
          ),
      },
      { key: 'items', header: t('p8.daily.items'), align: 'right', cell: (r) => r.itemCount },
      { key: 'visits', header: t('p8.daily.visits'), align: 'right', hideBelow: 'md', cell: (r) => r.visitCount },
      {
        key: 'state',
        header: t('p8.plan.status'),
        cell: (r) => (
          <span className="flex flex-wrap items-center gap-1.5">
            <StateBadge state={planState(r)} />
            {madeByOwner(r) && <OwnPlanBadge name={r.ownerName ?? r.title} />}
            {waitsOnPlan(r) && <span className="text-xs text-ink-3">{t('p10.plan.decideFirst')}</span>}
          </span>
        ),
      },
      {
        key: 'published',
        header: t('p8.daily.published'),
        hideBelow: 'lg',
        cell: (r) => (r.publishedAt ? <Badge tone="green">{fmt.time(r.publishedAt)}</Badge> : <span className="text-ink-3">—</span>),
      },
    ],
    [fmt, term, paths],
  );
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  return (
    <>
      <PageHeader
        icon={CalendarCheck}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: t('p8.daily.title') }]}
        title={t('p8.daily.title')}
        description={t('p8.daily.subtitle')}
        actions={
          <>
            {p.planCreate && !past && (
              <Button icon={RefreshCw} onClick={() => setDialog('generate')} data-testid="p8-daily-generate">
                {t('p8.daily.generate')}
              </Button>
            )}
            {p.planPublish && !past && (
              <Button icon={Send} disabled={!periodId || !anyReady} onClick={() => setDialog('publishAll')} data-testid="p8-daily-publish-all">
                {t('p8.daily.publishAllReady')}
              </Button>
            )}
            {p.planPublish && (
              <Button
                variant="primary"
                icon={Send}
                disabled={past || chosen.length === 0}
                title={!past && chosen.length === 0 ? t('p8.daily.selectFirst') : undefined}
                aria-describedby={!past && chosen.length === 0 ? 'p8-daily-select-first' : undefined}
                onClick={() => setDialog('publish')}
                data-testid="p8-daily-publish"
              >
                {t('p8.daily.publishN', { n: chosen.length })}
              </Button>
            )}
          </>
        }
      />
      <FilterBar>
        <Field label={t('p8.daily.date')} className="w-44">
          <UrlDateFilter inputSize="sm" value={date} onChange={(v) => setF('date', v)} data-testid="p8-daily-date" />
        </Field>
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setF('q', v);
          }}
          placeholder={t('p8.daily.search')}
          className="w-full sm:w-56"
        />
      </FilterBar>
      <div className="mb-3 max-w-xl">
        <TerritorySelect
          label={t('p8.plan.node')}
          treeKey={REPORTING_TREE}
          value={f('node') || null}
          name={nodeName}
          onChange={(id, n) => {
            setNodeName(n);
            setF('node', id ?? '');
          }}
          noneLabel={t('p8.allLevels')}
          testId="p8-daily-node"
        />
      </div>
      <Callout tone={past ? 'warning' : 'info'} className="mb-3">
        <span data-testid="p8-daily-day">
          {weekdayOf(date)} {fmt.date(date)} · {past ? t('p8.daily.past') : t('p8.daily.hint')}
        </span>
        {p.planPublish && !past && chosen.length === 0 && (
          <span id="p8-daily-select-first" className="mt-1 block text-xs" data-testid="p8-daily-select-first">
            {t('p8.daily.selectFirst')}
          </span>
        )}
      </Callout>
      {generated && (
        <Callout tone="success" className="mb-3" onDismiss={() => setGenerated(null)}>
          <span data-testid="p8-daily-generated">{t('p8.daily.generated', { plans: generated.plans, items: generated.items, started: generated.started })}</span>
        </Callout>
      )}
      {result && (
        <Callout tone={result.plans < chosen.length ? 'warning' : 'success'} className="mb-3" onDismiss={() => setResult(null)}>
          <span data-testid="p8-daily-result">{t('p8.daily.result', { n: result.plans, count: result.visits })}</span>
        </Callout>
      )}
      {period.error && !period.data ? (
        <ErrorState error={period.error} onRetry={period.reload} />
      ) : period.data === undefined || (periodId && !list.current && !list.error) ? (
        <LoadingState />
      ) : list.error && !list.current ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !periodId || rows.length === 0 ? (
        <EmptyState icon={CalendarCheck} title={t('p8.daily.empty')} description={p.planCreate && !past ? t('p8.daily.emptyHint') : undefined} />
      ) : (
        <>
          <DataTable
            rows={rows}
            columns={cols}
            rowKey={(r) => r.id}
            sortMode="none"
            pageSize={100}
            selectable={p.planPublish && !past}
            selected={selected}
            onSelectedChange={choose}
            rowSelectable={(r) => (isReady(r) ? true : t('p8.daily.notPublishable', { status: labelOf(r.statusLabels, r.status) }))}
          />
          {list.current && <Pager page={list.page} pageSize={list.current.pageSize} total={list.current.total} hasMore={list.current.hasMore} onPage={list.setPage} />}
        </>
      )}
      {dialog === 'generate' && (
        <ActionDialog
          title={t('p8.daily.generate')}
          description={t('p8.daily.generateHint', { date: fmt.date(date) })}
          confirmLabel={t('p8.daily.generate')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const body = { date };
            const r = await dailyApi.generate(body, key('daily.generate', null, body));
            setGenerated(r);
            toast.success(t('p8.daily.generated', { plans: r.plans, items: r.items, started: r.started }));
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'publish' && (
        <ActionDialog
          title={t('p8.daily.publishN', { n: chosen.length })}
          description={t('p8.daily.publishHint', {
            n: chosen.length,
            count: chosen.reduce((s, id) => s + (known.get(id)?.itemCount ?? 0), 0),
            date: fmt.date(date),
          })}
          confirmLabel={t('p8.daily.publish')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const body = { date, planIds: chosen };
            const r = await dailyApi.publish(body, key('daily.publish', null, body));
            setResult(r);
            toast.success(t('p8.daily.result', { n: r.plans, count: r.visits }));
            setDialog(null);
            choose([]);
            list.reload();
          }}
        />
      )}
      {dialog === 'publishAll' && (
        <ActionDialog
          title={t('p8.daily.publishAllReady')}
          description={t('p8.daily.publishAllHint', { date: fmt.date(date) })}
          confirmLabel={t('p8.daily.publish')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            // No planIds: the server publishes every ready daily plan of the day in the caller's scope.
            const body = { date };
            const r = await dailyApi.publish(body, key('daily.publishAll', null, body));
            setResult(r);
            toast.success(t('p8.daily.result', { n: r.plans, count: r.visits }));
            setDialog(null);
            choose([]);
            list.reload();
          }}
        />
      )}
    </>
  );
}
