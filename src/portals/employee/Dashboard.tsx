/**
 * My dashboard (PHASE11_CONTRACT §3.2 EMPLOYEE): own figures only, subject ME — they need no dashboard key. `my_kpis`
 * and `my_visits` from the server, each with its own states (§3.3). The parts whose server widget is not built yet
 * (today's beat, tasks, target, pending work, attendance) are left out rather than counted in the browser; each has its
 * own screen in the menu.
 */
import { LayoutDashboard } from 'lucide-react';
import { t } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { KpiRow } from '@/features/insights/widgets/KpiRow';
import { VisitTrend } from '@/features/insights/widgets/VisitTrend';
import { SEED_KPI_ROWS, SEED_VISIT_TREND, TREND_TITLES } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';

const ME = { kind: 'ME' } as const;

export default function EmployeeDashboard() {
  const { period, setPeriod, days } = useDashboardPeriod();
  return (
    <>
      <PageHeader title={t('route.me.home')} icon={LayoutDashboard} />
      <div className="mb-4">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      <KpiRow testId="me-kpi-mine" title={t(SEED_KPI_ROWS['EMPLOYEE.mine'].title)} codes={SEED_KPI_ROWS['EMPLOYEE.mine'].codes} subject={ME} period={period} />
      <VisitTrend testId="me-visit-trend" title={(b) => t(TREND_TITLES.mine[b])} codes={SEED_VISIT_TREND.codes} subject={ME} period={period} oneDay={days.from === days.to} />
    </>
  );
}
