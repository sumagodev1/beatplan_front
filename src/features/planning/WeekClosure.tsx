/**
 * Week closure (PHASE8_CONTRACT §6, §8; shapes §11.6): per week and reporting node, planned / completed / missed /
 * pending / carried forward / unplanned, sales, collection, coverage, productivity, adherence, target, achievement and
 * gap — per child node (drill down) and per person (server-paged) with totals. An open week shows a live preview with
 * the same definitions; closing a finished week flags still-planned visits as pending, freezes the summary, carries
 * the open work on (same weekday of the week after, else the next working day) and completes the running plans. Closed weeks are listed with what the
 * closure did (by a person or by the nightly job).
 */
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { Lock, Sigma } from 'lucide-react';
import { ApiError, mayHaveBeenSaved } from '@/api';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsyncFor } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Callout, Card, DataTable, EmptyState, FilterBar, PageHeader, Tabs, Button, type Column } from '@/components/ui';
import { LoadingState, Pager, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { DeniedState } from '@/features/rbac/ui';
import { TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { closureApi } from './api';
import type { WeekClosureRow, WeekEmployeeFigures, WeekFigures, WeekSummary } from './schemas';
import { AchievementBadge, ActionDialog, currentPeriod, PeriodPicker, usePeriods, usePlanFormat, useP8 } from './ui';

export default function WeekClosurePage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const canView = p.planView || p.periodClose || p.exceptionView;
  const periods = usePeriods('WEEK', canView);
  const [nodeName, setNodeName] = useState<string | null>(null);
  const [page, setPage] = useUrlPage();
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const tab = params.get('tab') === 'closed' ? 'closed' : 'summary';
  // Default: the last week that has ended (the one to close).
  const today = orgDayOf();
  const lastEnded = periods.data ? [...periods.data].reverse().find((x) => x.endDate < today) : undefined;
  const periodId = params.get('period') || lastEnded?.id || currentPeriod(periods.data, today)?.id || '';
  const nodeId = params.get('node') || '';
  // Closing cannot be taken back: figures and button belong to the week and level chosen now, or there are none. Another
  // page of the people is the same week: the list stays until the next one is here, and the keyboard focus with it.
  const res = useAsyncFor(
    JSON.stringify([periodId, nodeId]),
    periodId && canView && tab === 'summary' ? () => closureApi.summary({ periodId, nodeId: nodeId || undefined, page, pageSize: 25 }) : null,
    [periodId, nodeId, page, tab, canView],
  );
  const shown = res.data?.periodId === periodId ? res.data : undefined;
  // The week the dialog was opened for: it stays that one whatever is chosen or loaded behind it.
  const [closing, setClosing] = useState<WeekSummary | null>(null);
  if (!canView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  const period = periods.data?.find((x) => x.id === periodId);
  const ended = period ? period.endDate <= today : false;
  return (
    <>
      <PageHeader
        icon={Sigma}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: t('p8.close.title') }]}
        title={t('p8.close.title')}
        description={t('p8.close.subtitle')}
        actions={
          p.periodClose &&
          tab === 'summary' &&
          shown &&
          !shown.frozen && (
            <Button variant="primary" icon={Lock} disabled={!ended} title={!ended ? t('p8.close.notEnded') : undefined} onClick={() => setClosing(shown)} data-testid="p8-close-week">
              {t('p8.close.close')}
            </Button>
          )
        }
      />
      <Tabs
        className="mb-3"
        value={tab}
        onChange={(v) => setF('tab', v === 'summary' ? '' : v)}
        items={[
          { key: 'summary', label: t('p8.close.tab.summary') },
          { key: 'closed', label: t('p8.close.tab.closed'), hidden: !(p.periodClose || p.planView) },
        ]}
      />
      {tab === 'closed' ? (
        <ClosedWeeks
          onOpen={(id) => {
            const n = new URLSearchParams(params);
            n.delete('tab');
            n.delete('page');
            n.set('period', id);
            setParams(n, { replace: true });
          }}
        />
      ) : periods.error && !periods.data ? (
        <ErrorState error={periods.error} onRetry={periods.reload} />
      ) : !periods.data ? (
        <LoadingState />
      ) : (
        <>
          <FilterBar>
            <PeriodPicker periods={periods.data} value={periodId} onChange={(v) => setF('period', v)} label={t('p8.close.week')} testId="p8-close-period" />
          </FilterBar>
          <div className="mb-3 max-w-xl">
            <TerritorySelect
              label={t('p8.plan.node')}
              treeKey={REPORTING_TREE}
              value={nodeId || null}
              name={nodeName}
              onChange={(id, n) => {
                setNodeName(n);
                setF('node', id ?? '');
              }}
              noneLabel={t('p8.allLevels')}
              testId="p8-close-node"
            />
          </div>
          {!periodId ? (
            <EmptyState icon={Sigma} title={t('p8.period.noneHere')} />
          ) : res.error && !shown ? (
            <ErrorState error={res.error} onRetry={res.reload} />
          ) : !shown ? (
            <LoadingState />
          ) : (
            <Summary
              data={shown}
              ended={ended}
              page={page}
              onPage={setPage}
              onNode={(id, name) => {
                setNodeName(name);
                setF('node', id);
              }}
            />
          )}
        </>
      )}
      {closing && (
        <CloseWeek
          data={closing}
          closedNow={shown?.periodId === closing.periodId && shown.frozen}
          onClose={() => setClosing(null)}
          onDone={() => {
            res.reload();
            periods.reload();
          }}
        />
      )}
    </>
  );
}

function CloseWeek({
  data,
  closedNow,
  onClose,
  onDone,
}: {
  data: WeekSummary;
  /** The page behind has loaded again and this week is closed: nothing left to do here. */
  closedNow: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const fmt = usePlanFormat();
  const key = useAttemptKey();
  const [unclear, setUnclear] = useState(false);
  return (
    <ActionDialog
      title={t('p8.close.close')}
      description={t('p8.close.closeHint', { range: fmt.range(data.periodStart, data.periodEnd) })}
      confirmLabel={t('p8.close.close')}
      cancelLabel={closedNow ? t('common.close') : undefined}
      tone="danger"
      disabled={closedNow}
      onClose={onClose}
      onConfirm={async () => {
        const body = { periodId: data.periodId };
        setUnclear(false);
        let r: WeekClosureRow;
        try {
          r = await closureApi.close(body, key('week.close', null, body));
        } catch (e) {
          // Somebody else closed it or is closing it, or the answer was lost: look again; a second try has the same key.
          const lost = mayHaveBeenSaved(e);
          const reason = e instanceof ApiError ? (e.details as { reason?: string } | null | undefined)?.reason : undefined;
          if (lost || reason === 'ALREADY_CLOSED' || reason === 'IN_PROGRESS') onDone();
          if (lost) return setUnclear(true);
          throw e;
        }
        toast.success(t('p8.close.closedDone', { flagged: r.pendingFlagged, carried: r.carriedForward, plansText: tn('p8.close.plansCompleted', r.plansCompleted) }));
        onClose();
        onDone();
      }}
    >
      <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2" data-testid="p8-close-impact">
        <li>{t('p8.close.step.flag')}</li>
        <li>{t('p8.close.step.freeze')}</li>
        <li>{t('p8.close.step.carry', { missed: data.totals.missed, pending: data.totals.pending })}</li>
        <li>{t('p8.close.step.plans')}</li>
      </ul>
      {unclear && (
        <Callout tone={closedNow ? 'success' : 'warning'} className="mt-3">
          <span data-testid="p8-close-unclear">{t(closedNow ? 'p11.close.unclearClosed' : 'p11.close.unclear')}</span>
        </Callout>
      )}
    </ActionDialog>
  );
}

type Col = { key: string; label: string; cell: (r: WeekFigures) => ReactNode };

function useColumns(frozen: boolean): Col[] {
  const fmt = usePlanFormat();
  return [
    {
      key: 'planned',
      label: t('p8.close.planned'),
      // B4b: in a running week adherence counts only what was due by now; say that number when it differs (never for a closed week)
      cell: (r) =>
        !frozen && typeof r.plannedToDate === 'number' && r.plannedToDate !== r.planned ? (
          <span className="inline-flex flex-col" data-testid="week-planned-to-date">
            <span>{fmt.num(r.planned)}</span>
            <span className="text-xs text-ink-3">{tn('p11.close.plannedToDate', r.plannedToDate, { n: fmt.num(r.plannedToDate) })}</span>
          </span>
        ) : (
          fmt.num(r.planned)
        ),
    },
    { key: 'completed', label: t('p8.close.completed'), cell: (r) => fmt.num(r.completed) },
    { key: 'missed', label: t('p8.close.missed'), cell: (r) => fmt.num(r.missed) },
    { key: 'pending', label: t('p8.close.pending'), cell: (r) => fmt.num(r.pending) },
    { key: 'carriedForward', label: t('p8.close.carried'), cell: (r) => fmt.num(r.carriedForward) },
    { key: 'unplanned', label: t('p8.close.unplanned'), cell: (r) => fmt.num(r.unplanned) },
    { key: 'sales', label: t('p8.close.sales'), cell: (r) => fmt.money(r.sales) },
    { key: 'collection', label: t('p8.close.collection'), cell: (r) => fmt.money(r.collection) },
    { key: 'coveragePct', label: t('p8.close.coverage'), cell: (r) => fmt.pct(r.coveragePct) },
    { key: 'productivePct', label: t('p8.close.productive'), cell: (r) => fmt.pct(r.productivePct) },
    { key: 'adherencePct', label: t('p8.close.adherence'), cell: (r) => fmt.pct(r.adherencePct) },
    { key: 'target', label: t('p8.kpi.target'), cell: (r) => fmt.num(r.target) },
    { key: 'achievementPct', label: t('p8.kpi.achievement'), cell: (r) => <AchievementBadge pct={r.achievementPct} /> },
    { key: 'gap', label: t('p8.kpi.gap'), cell: (r) => fmt.num(r.gap) },
  ];
}

function FiguresTable<R extends WeekFigures>({
  rows,
  totals,
  label,
  caption,
  head,
  rowKey,
  rowHead,
  testId,
  frozen,
}: {
  rows: R[];
  /** The figures of a closed week. */
  frozen: boolean;
  totals?: WeekFigures;
  label: string;
  caption: string;
  head: string;
  rowKey: (r: R) => string;
  rowHead: (r: R) => ReactNode;
  testId: string;
}) {
  const cols = useColumns(frozen);
  return (
    <Card padded={false} data-testid={testId}>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        <table className="w-full text-[13px]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line text-xs text-ink-3">
              <th scope="col" className="sticky left-0 z-[1] bg-surface px-3 py-2 text-left font-medium">
                {head}
              </th>
              {cols.map((c) => (
                <th key={c.key} scope="col" className="px-2 py-2 text-right font-medium whitespace-nowrap">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} className="border-b border-line">
                <th scope="row" className="sticky left-0 z-[1] min-w-40 bg-surface px-3 py-1.5 text-left font-medium text-ink-1">
                  {rowHead(r)}
                </th>
                {cols.map((c) => (
                  <td key={c.key} className="px-2 py-1.5 text-right whitespace-nowrap">
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr className="bg-mint font-semibold" data-testid="p8-close-totals">
                <th scope="row" className="sticky left-0 z-[1] bg-mint px-3 py-2 text-left">
                  {t('p8.close.total')}
                </th>
                {cols.map((c) => (
                  <td key={c.key} className="px-2 py-2 text-right whitespace-nowrap">
                    {c.cell(totals)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  );
}

function Summary({ data, ended, page, onPage, onNode }: { data: WeekSummary; ended: boolean; page: number; onPage: (p: number) => void; onNode: (id: string, name: string) => void }) {
  const term = useTerm();
  const fmt = usePlanFormat();
  const range = fmt.range(data.periodStart, data.periodEnd);
  const c = data.closure;
  return (
    <div className="space-y-3">
      {data.frozen && c ? (
        <Callout tone="success" icon={Lock} title={t('p8.close.frozen')}>
          <span data-testid="p8-close-frozen">
            {t('p8.close.frozenAt', { at: fmt.dateTime(c.finishedAt ?? c.startedAt), name: c.closedByName ?? t('p8.close.byJob') })} ·{' '}
            {t('p8.close.didWhat', { flagged: c.pendingFlagged, carried: c.carriedForward, plansText: tn('p8.close.plansCompleted', c.plansCompleted) })}
          </span>
          {Object.keys(c.timings ?? {}).length > 0 && (
            <span className="mt-1 block text-xs text-ink-3" data-testid="p8-close-timings">
              {t('p8.close.timings', {
                list: Object.entries(c.timings)
                  .map(([k, ms]) => `${k} ${fmt.num(ms)} ms`)
                  .join(', '),
              })}
            </span>
          )}
        </Callout>
      ) : !ended ? (
        <Callout>{t('p8.close.notEnded')}</Callout>
      ) : (
        <Callout tone="warning">{t('p8.close.ready', { missed: data.totals.missed, pending: data.totals.pending })}</Callout>
      )}
      {!data.frozen && <p className="text-xs text-ink-3">{t('p8.close.livePreview')}</p>}
      {data.nodes.length > 0 && (
        <FiguresTable
          rows={data.nodes}
          frozen={data.frozen}
          label={t('p8.close.nodesLabel')}
          caption={t('p8.close.nodesCaption', { range })}
          head={t('p8.plan.node')}
          rowKey={(r) => r.nodeId}
          rowHead={(r) => (
            <button type="button" className="inline-flex min-h-6 items-center text-left text-brand-700 underline-offset-2 hover:underline" onClick={() => onNode(r.nodeId, r.nodeName)}>
              {r.nodeName}
              <span className="ml-1 text-xs font-normal text-ink-3">({tn('p8.close.peopleN', r.employees)})</span>
            </button>
          )}
          testId="p8-close-nodes"
        />
      )}
      {data.employees.length === 0 ? (
        <EmptyState icon={Sigma} title={t('p8.close.empty')} />
      ) : (
        <>
          <FiguresTable
            rows={data.employees}
            frozen={data.frozen}
            totals={data.totals}
            label={t('p8.close.tableLabel')}
            caption={t('p8.close.caption', { range })}
            head={term.employee}
            rowKey={(r: WeekEmployeeFigures) => r.userId}
            rowHead={(r: WeekEmployeeFigures) => (
              <>
                {r.userName}
                {r.nodeName && <span className="block text-xs font-normal text-ink-3">{r.nodeName}</span>}
              </>
            )}
            testId="p8-close-table"
          />
          <Pager page={page} pageSize={data.pageSize} total={data.total} hasMore={data.page * data.pageSize < data.total} onPage={onPage} />
        </>
      )}
      <p className="text-xs text-ink-3">
        <Badge tone="neutral">{t('p8.close.definitions')}</Badge> {t('p8.close.definitionsBody')}
      </p>
      <p className="text-xs text-ink-3" data-testid="p8-close-carry-note">
        {t('p8.close.carryNote')}
      </p>
    </div>
  );
}

function ClosedWeeks({ onOpen }: { onOpen: (periodId: string) => void }) {
  const fmt = usePlanFormat();
  const [page, setPage] = useUrlPage();
  const list = usePaged((pg) => closureApi.list({ page: pg, pageSize: 25 }), [], [page, setPage]);
  const cols: Column<WeekClosureRow>[] = [
    { key: 'week', header: t('p8.close.week'), cell: (r) => <span className="font-medium text-ink-1">{fmt.period('WEEK', r.periodStart, r.periodEnd)}</span> },
    {
      key: 'status',
      header: t('p8.plan.status'),
      cell: (r) => <Badge tone={r.status === 'DONE' ? 'green' : 'amber'}>{t(r.status === 'DONE' ? 'p8.close.status.DONE' : 'p8.close.status.RUNNING')}</Badge>,
    },
    { key: 'by', header: t('p8.close.closedBy'), hideBelow: 'md', cell: (r) => r.closedByName ?? t('p8.close.byJob') },
    { key: 'at', header: t('p8.close.closedAt'), hideBelow: 'md', cell: (r) => fmt.dateTime(r.finishedAt ?? r.startedAt) },
    { key: 'employees', header: t('p8.close.people'), align: 'right', cell: (r) => fmt.num(r.employees) },
    { key: 'flagged', header: t('p8.close.flagged'), align: 'right', hideBelow: 'lg', cell: (r) => fmt.num(r.pendingFlagged) },
    { key: 'carried', header: t('p8.close.carried'), align: 'right', cell: (r) => fmt.num(r.carriedForward) },
    { key: 'plans', header: t('p8.close.plansDone'), align: 'right', hideBelow: 'lg', cell: (r) => fmt.num(r.plansCompleted) },
  ];
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingState />;
  if (list.data.rows.length === 0) return <EmptyState icon={Lock} title={t('p8.close.noneClosed')} />;
  return (
    <>
      <DataTable
        rows={list.data.rows}
        columns={cols}
        rowKey={(r) => r.id}
        sortMode="none"
        pageSize={100}
        onRowClick={(r) => onOpen(r.periodId)}
        rowLabel={(r) => t('p8.close.openWeek', { week: fmt.period('WEEK', r.periodStart, r.periodEnd) })}
      />
      <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
    </>
  );
}
