/**
 * Daily plan publish (PHASE8_CONTRACT §2 daily plans, §8; shapes §11.2). The day's DAY plans — copies of the PLANNED
 * items of each person's approved / running weekly plan — are ordinary plans (`GET /admin/plans?kind=DAY&periodId=`).
 * A manager prepares them (`POST /admin/planning/daily/generate`; the server job also does it for today and tomorrow)
 * and publishes the selection (`POST /admin/planning/daily/publish`), which creates the day's visits. Past days cannot
 * be published (400 PAST_DAY), so the button is off for them.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { CalendarCheck, RefreshCw, Send } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Callout, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Button, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { dailyApi, periodsApi, plansApi } from './api';
import { planState, type DailyGenerateResult, type DailyPublishResult, type PlanRow } from './schemas';
import { ActionDialog, StateBadge, usePlanFormat, useP8, weekdayOf } from './ui';

/** Ready to publish: not yet published and not finished / cancelled (the server checks the workflow `publish` move). */
const isReady = (r: PlanRow) => !r.publishedAt && !r.pendingApproval && !['COMPLETED', 'CANCELLED', 'DONE', 'CLOSED'].includes(r.statusCategory);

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
  const date = /^\d{4}-\d{2}-\d{2}$/.test(f('date')) ? f('date') : today;
  const past = date < today;
  const [q, setQ] = useState(f('q'));
  const dq = useDebounced(q.trim(), 300);
  const [nodeName, setNodeName] = useState<string | null>(null);
  const period = useAsync(p.planView ? () => periodsApi.list({ kind: 'DAY', containing: date }).then((l) => l[0] ?? null) : null, [date, p.planView]);
  const periodId = period.data?.id ?? null;
  const list = usePaged(
    p.planView && periodId ? (pg) => plansApi.list({ kind: 'DAY', periodId, nodeId: f('node') || undefined, q: dq || undefined, page: pg, pageSize: 50 }) : null,
    [periodId, f('node'), dq],
    [page, setPage],
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<null | 'publish' | 'generate'>(null);
  const [result, setResult] = useState<DailyPublishResult | null>(null);
  const [generated, setGenerated] = useState<DailyGenerateResult | null>(null);
  const key = useAttemptKey();
  const rows = list.data?.rows ?? [];
  const ready = rows.filter(isReady);
  const chosen = selected.filter((id) => ready.some((r) => r.id === id));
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
      { key: 'state', header: t('p8.plan.status'), cell: (r) => <StateBadge state={planState(r)} /> },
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
            {p.planPublish && (
              <Button variant="primary" icon={Send} disabled={past || chosen.length === 0} onClick={() => setDialog('publish')} data-testid="p8-daily-publish">
                {t('p8.daily.publishN', { n: chosen.length })}
              </Button>
            )}
          </>
        }
      />
      <FilterBar>
        <Field label={t('p8.daily.date')} className="w-44">
          <Input type="date" inputSize="sm" value={date} onChange={(e) => setF('date', e.target.value)} data-testid="p8-daily-date" />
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
          testId="p8-daily-node"
        />
      </div>
      <Callout tone={past ? 'warning' : 'info'} className="mb-3">
        <span data-testid="p8-daily-day">
          {weekdayOf(date)} {fmt.date(date)} · {past ? t('p8.daily.past') : t('p8.daily.hint')}
        </span>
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
      ) : period.data === undefined || (periodId && !list.data && !list.error) ? (
        <LoadingState />
      ) : list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !periodId || rows.length === 0 ? (
        <EmptyState icon={CalendarCheck} title={t('p8.daily.empty')} description={p.planCreate && !past ? t('p8.daily.emptyHint') : undefined} />
      ) : (
        <>
          <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} sortMode="none" pageSize={100} selectable={p.planPublish && !past} selected={selected} onSelectedChange={setSelected} />
          {list.data && <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />}
          {p.planPublish && selected.length > chosen.length && <p className="mt-1 text-xs text-ink-3">{t('p8.daily.notReady', { n: selected.length - chosen.length })}</p>}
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
            const r = await dailyApi.generate(body, key(body));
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
            count: ready.filter((r) => chosen.includes(r.id)).reduce((s, r) => s + r.itemCount, 0),
            date: fmt.date(date),
          })}
          confirmLabel={t('p8.daily.publish')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const body = { date, planIds: chosen };
            const r = await dailyApi.publish(body, key(body));
            setResult(r);
            toast.success(t('p8.daily.result', { n: r.plans, count: r.visits }));
            setDialog(null);
            setSelected([]);
            list.reload();
          }}
        />
      )}
    </>
  );
}
