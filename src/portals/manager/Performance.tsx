/**
 * Employee performance (W2): the people of the manager's node with their figures and the server's total, from
 * `POST /kpis/breakdown` (§2.8a). No subject is sent: the server uses the node the manager is placed in (P11-C40). The
 * search narrows the rows and the total on the server (`q`); the period and the filters (§8.2b) are kept in the URL.
 */
import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { t } from '@/i18n';
import { PageHeader, SearchInput } from '@/components/ui';
import { LoadingState, useDebounced } from '@/features/platform/ui';
import { FigureFilters, useFigureFilters } from '@/features/insights/widgets/FigureFilters';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { PeopleBreakdown } from '@/features/insights/widgets/PeopleBreakdown';
import { SEED_KPI_ROWS } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';

const SEARCH_DELAY_MS = 300;

export default function PerformancePage() {
  const { period, setPeriod } = useDashboardPeriod();
  const [q, setQ] = useState('');
  const search = useDebounced(q, SEARCH_DELAY_MS);
  const row = SEED_KPI_ROWS['MANAGER.performance'];
  const ff = useFigureFilters();

  return (
    <>
      <PageHeader title={t('route.mgr.performance')} icon={TrendingUp} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <SearchInput value={q} onChange={setQ} placeholder={t('insights.breakdown.search')} className="w-full sm:ml-auto sm:w-64" />
      </div>
      <FigureFilters testId="perf-filters" codes={row.codes} state={ff} />
      {ff.ready ? <PeopleBreakdown testId="perf-people" figureAbove={false} title={t(row.title)} codes={row.codes} period={period} filters={ff.filters} q={search} /> : <LoadingState />}
    </>
  );
}
