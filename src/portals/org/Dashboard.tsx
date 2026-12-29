/**
 * Organization dashboard (PHASE11_CONTRACT §3.2 ORG_ADMIN). Every figure comes from the server, each widget by its own
 * request with its own states (§3.3): the visit and attendance rows, visits per day, the teams of level 1 compared, the
 * ranking and the sales row. Parts whose server widget is not built yet are left out rather than counted in the browser.
 */
import { useNavigate } from 'react-router';
import { FileBarChart, LayoutDashboard, Lock } from 'lucide-react';
import { t } from '@/i18n';
import { usePerms, useTenant } from '@/hooks';
import { Button, EmptyState, PageHeader } from '@/components/ui';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { KpiRow } from '@/features/insights/widgets/KpiRow';
import { PeopleBreakdown } from '@/features/insights/widgets/PeopleBreakdown';
import { Ranking } from '@/features/insights/widgets/Ranking';
import { VisitTrend } from '@/features/insights/widgets/VisitTrend';
import { SEED_KPI_ROWS, SEED_NODE_COMPARISON, SEED_RANKING, SEED_VISIT_TREND } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';

const ORG = { kind: 'ORG' } as const;

export default function OrgDashboard() {
  const tenant = useTenant();
  const perms = usePerms();
  const navigate = useNavigate();
  // §3.3: one period for the whole dashboard, kept in the URL
  const { period, setPeriod, days } = useDashboardPeriod();

  if (!perms.has('dashboard.org.view')) {
    return (
      <>
        <PageHeader title={t('route.org.home')} icon={LayoutDashboard} />
        <EmptyState
          icon={Lock}
          title={t('insights.dashboard.orgDenied')}
          description={t('insights.dashboard.orgDeniedHint')}
          action={<Button onClick={() => navigate('/mgr')}>{t('insights.dashboard.openTeam')}</Button>}
        />
      </>
    );
  }

  const row = (key: 'ORG_ADMIN.visits' | 'ORG_ADMIN.attendance' | 'ORG_ADMIN.business', testId: string) => (
    <KpiRow testId={testId} title={t(SEED_KPI_ROWS[key].title)} codes={SEED_KPI_ROWS[key].codes} subject={ORG} period={period} />
  );

  return (
    <>
      <PageHeader
        title={t('route.org.home')}
        icon={LayoutDashboard}
        description={tenant.name}
        actions={
          perms.has('report.standard.view') ? (
            <Button icon={FileBarChart} onClick={() => navigate('/org/reports')}>
              {t('insights.dashboard.reports')}
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>

      {row('ORG_ADMIN.visits', 'org-kpi-visits')}
      {row('ORG_ADMIN.attendance', 'org-kpi-attendance')}

      <div className="mb-4">
        <VisitTrend testId="org-visit-trend" title={t(SEED_VISIT_TREND.title)} codes={SEED_VISIT_TREND.codes} subject={ORG} period={period} oneDay={days.from === days.to} />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <PeopleBreakdown
            testId="org-nodes"
            title={t(SEED_NODE_COMPARISON.title)}
            codes={SEED_NODE_COMPARISON.codes}
            subject={ORG}
            by="CHILD_NODES"
            tree={SEED_NODE_COMPARISON.tree}
            period={period}
          />
        </div>
        <Ranking testId="org-ranking" title={t(SEED_RANKING.title)} code={SEED_RANKING.code} length={SEED_RANKING.length} subject={ORG} period={period} />
      </div>

      {row('ORG_ADMIN.business', 'org-kpi-business')}
    </>
  );
}
