/**
 * Team dashboard (PHASE11_CONTRACT §3.2 MANAGER). Every figure comes from the server; no subject is sent, so the server
 * uses the node the manager is placed in (or their own figures) and the rows name it (P11-C40). Each widget asks on its
 * own (§3.3): the visit and attendance rows, visits per day and the ranking. Parts whose server widget is not built
 * yet are left out rather than counted in the browser.
 */
import { useNavigate } from 'react-router';
import { LayoutDashboard, Lock, TrendingUp } from 'lucide-react';
import { t } from '@/i18n';
import { usePerms } from '@/hooks';
import { Button, EmptyState, PageHeader } from '@/components/ui';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { LoadingState } from '@/features/platform/ui';
import { FigureFilters, useFigureFilters } from '@/features/insights/widgets/FigureFilters';
import { KpiRow } from '@/features/insights/widgets/KpiRow';
import { Ranking } from '@/features/insights/widgets/Ranking';
import { VisitTrend } from '@/features/insights/widgets/VisitTrend';
import { SEED_KPI_ROWS, SEED_RANKING, SEED_VISIT_TREND, TREND_TITLES } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';

/** Every code of the dashboard's cards: a filter option is offered when one of them accepts it (§8.2b). */
const CODES = [...SEED_KPI_ROWS['MANAGER.visits'].codes, ...SEED_KPI_ROWS['MANAGER.attendance'].codes, ...SEED_VISIT_TREND.codes, SEED_RANKING.code];

export default function ManagerDashboard() {
  const perms = usePerms();
  const navigate = useNavigate();
  // §3.3: one period for the dashboard, kept in the URL
  const { period, setPeriod, days } = useDashboardPeriod();
  const ff = useFigureFilters();
  const filters = ff.filters;

  // without a figures key for others the server would answer the caller's own figures (P11-C40): never under "Team"
  if (!perms.any('dashboard.team.view', 'dashboard.org.view')) {
    return (
      <>
        <PageHeader title={t('route.mgr.home')} icon={LayoutDashboard} />
        <EmptyState
          icon={Lock}
          title={t('insights.dashboard.teamDenied')}
          description={t('insights.dashboard.teamDeniedHint')}
          action={<Button onClick={() => navigate('/me')}>{t('insights.dashboard.openMine')}</Button>}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('route.mgr.home')}
        icon={LayoutDashboard}
        actions={
          <Button icon={TrendingUp} onClick={() => navigate('/mgr/performance')}>
            {t('route.mgr.performance')}
          </Button>
        }
      />
      <div className="mb-4">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      <FigureFilters testId="mgr-filters" codes={CODES} state={ff} />

      {!ff.ready ? (
        <LoadingState />
      ) : (
        <>
          <KpiRow testId="mgr-kpi-visits" title={t(SEED_KPI_ROWS['MANAGER.visits'].title)} codes={SEED_KPI_ROWS['MANAGER.visits'].codes} period={period} filters={filters} />
          <KpiRow testId="mgr-kpi-attendance" title={t(SEED_KPI_ROWS['MANAGER.attendance'].title)} codes={SEED_KPI_ROWS['MANAGER.attendance'].codes} period={period} filters={filters} />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="min-w-0 xl:col-span-2">
              <VisitTrend testId="mgr-visit-trend" title={(b) => t(TREND_TITLES.team[b])} codes={SEED_VISIT_TREND.codes} period={period} filters={filters} oneDay={days.from === days.to} />
            </div>
            <Ranking testId="mgr-ranking" title={t(SEED_RANKING.title)} code={SEED_RANKING.code} length={SEED_RANKING.length} period={period} filters={filters} />
          </div>
        </>
      )}
    </>
  );
}
