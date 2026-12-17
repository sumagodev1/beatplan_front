/**
 * Week closure (PHASE8_CONTRACT §6, §8): per week and node, planned / completed / missed / pending / carried forward,
 * sales, collection, coverage, productivity, achievement and gap per person with totals. Closing a finished week
 * freezes the summary (later edits do not change it) and rolls the open pending work into the next week's input.
 */
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { Lock, Sigma } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Button, Callout, Card, EmptyState, FilterBar, PageHeader } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { closureApi } from './api';
import type { ClosureLine, WeekClosure } from './schemas';
import { AchievementBadge, currentPeriod, PeriodPicker, usePeriods, usePlanFormat, useP8, nameOf } from './ui';

export default function WeekClosurePage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const periods = usePeriods('WEEK', p.planView);
  const [nodeName, setNodeName] = useState<string | null>(null);
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  // Default: the last week that has ended (the one to close).
  const today = orgDayOf();
  const lastEnded = periods.data ? [...periods.data].reverse().find((x) => x.endDate < today) : undefined;
  const periodId = params.get('period') || lastEnded?.id || currentPeriod(periods.data, today)?.id || '';
  const nodeId = params.get('node') || '';
  const res = useAsync(periodId && p.planView ? () => closureApi.get(periodId, { nodeId: nodeId || undefined }) : null, [periodId, nodeId]);
  const [closing, setClosing] = useState(false);
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  const period = periods.data?.find((x) => x.id === periodId);
  const ended = period ? period.endDate < today : false;
  return (
    <>
      <PageHeader
        icon={Sigma}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: t('p8.close.title') }]}
        title={t('p8.close.title')}
        description={t('p8.close.subtitle')}
        actions={
          p.periodClose &&
          res.data &&
          !res.data.frozen && (
            <Button variant="primary" icon={Lock} disabled={!ended} title={!ended ? t('err.CONFLICT.PERIOD_NOT_ENDED') : undefined} onClick={() => setClosing(true)} data-testid="p8-close-week">
              {t('p8.close.close')}
            </Button>
          )
        }
      />
      {periods.error && !periods.data ? (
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
              testId="p8-close-node"
            />
          </div>
          {res.error && !res.data ? <ErrorState error={res.error} onRetry={res.reload} /> : !res.data ? <LoadingState /> : <Summary data={res.data} ended={ended} />}
        </>
      )}
      {closing && res.data && (
        <ReasonDialog
          open
          title={t('p8.close.close')}
          description={t('p8.close.closeHint', { pending: res.data.nextWeekInput.pending, carried: res.data.nextWeekInput.carriedForward })}
          confirmLabel={t('p8.close.close')}
          tone="danger"
          onClose={() => setClosing(false)}
          onConfirm={async (reason) => {
            await closureApi.close(periodId, { version: res.data!.version, reason });
            toast.success(t('p8.close.closed'));
            setClosing(false);
            res.reload();
            periods.reload();
          }}
        />
      )}
    </>
  );
}

function Summary({ data, ended }: { data: WeekClosure; ended: boolean }) {
  const term = useTerm();
  const fmt = usePlanFormat();
  const money = (v: number) => {
    try {
      return new Intl.NumberFormat(data.currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency: data.currency, maximumFractionDigits: 0 }).format(v);
    } catch {
      return fmt.num(v);
    }
  };
  const cols: { key: keyof ClosureLine | 'name'; label: string; cell: (r: ClosureLine) => ReactNode }[] = [
    { key: 'planned', label: t('p8.close.planned'), cell: (r) => fmt.num(r.planned) },
    { key: 'completed', label: t('p8.close.completed'), cell: (r) => fmt.num(r.completed) },
    { key: 'missed', label: t('p8.close.missed'), cell: (r) => fmt.num(r.missed) },
    { key: 'pending', label: t('p8.close.pending'), cell: (r) => fmt.num(r.pending) },
    { key: 'carriedForward', label: t('p8.close.carried'), cell: (r) => fmt.num(r.carriedForward) },
    { key: 'sales', label: t('p8.close.sales'), cell: (r) => money(r.sales) },
    { key: 'collection', label: t('p8.close.collection'), cell: (r) => money(r.collection) },
    { key: 'coveragePct', label: t('p8.close.coverage'), cell: (r) => fmt.pct(r.coveragePct) },
    { key: 'productivePct', label: t('p8.close.productive'), cell: (r) => fmt.pct(r.productivePct) },
    { key: 'achievementPct', label: t('p8.kpi.achievement'), cell: (r) => <AchievementBadge pct={r.achievementPct} /> },
    { key: 'gap', label: t('p8.kpi.gap'), cell: (r) => fmt.num(r.gap) },
  ];
  return (
    <div className="space-y-3">
      {data.frozen ? (
        <Callout tone="success" icon={Lock} title={t('p8.close.frozen')}>
          <span data-testid="p8-close-frozen">{t('p8.close.frozenAt', { at: fmt.dateTime(data.period.closedAt), name: data.closedByName ?? '—' })}</span>
        </Callout>
      ) : !ended ? (
        <Callout>{t('p8.close.notEnded')}</Callout>
      ) : (
        <Callout tone="warning">{t('p8.close.ready', { pending: data.nextWeekInput.pending, carried: data.nextWeekInput.carriedForward })}</Callout>
      )}
      {data.rows.length === 0 ? (
        <EmptyState icon={Sigma} title={t('p8.close.empty')} />
      ) : (
        <Card padded={false} data-testid="p8-close-table">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p8.close.tableLabel')}>
            <table className="w-full text-[13px]">
              <caption className="sr-only">{t('p8.close.caption', { range: fmt.range(data.period.startDate, data.period.endDate) })}</caption>
              <thead>
                <tr className="border-b border-line text-xs text-ink-3">
                  <th scope="col" className="px-3 py-2 text-left font-medium">
                    {term.employee}
                  </th>
                  {cols.map((c) => (
                    <th key={c.key} scope="col" className="px-2 py-2 text-right font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={r.user?.id ?? i} className="border-b border-line">
                    <th scope="row" className="px-3 py-1.5 text-left font-medium text-ink-1">
                      {nameOf(r.user)}
                      {r.nodeName && <span className="block text-xs font-normal text-ink-3">{r.nodeName}</span>}
                    </th>
                    {cols.map((c) => (
                      <td key={c.key} className="px-2 py-1.5 text-right">
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-mint font-semibold" data-testid="p8-close-totals">
                  <th scope="row" className="px-3 py-2 text-left">
                    {t('p8.close.total')}
                  </th>
                  {cols.map((c) => (
                    <td key={c.key} className="px-2 py-2 text-right">
                      {c.cell(data.totals)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
      <p className="text-xs text-ink-3">
        <Badge tone="neutral">{t('p8.close.nextWeek')}</Badge> {t('p8.close.nextWeekBody', { pending: data.nextWeekInput.pending, carried: data.nextWeekInput.carriedForward })}
      </p>
    </div>
  );
}
