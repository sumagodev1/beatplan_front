import { useSearchParams } from 'react-router';
import { BarChart3, Banknote, ListChecks, Receipt, Scale } from 'lucide-react';
import { PageHeader, Tabs } from '@/components/ui';
import { ClaimsReview } from '@/features/expenses/ClaimsReview';
import { ExpenseAnalyticsTab, PayrollTab, PoliciesTab } from '@/features/expenses/FinanceTabs';

type TabKey = 'claims' | 'policies' | 'payroll' | 'analytics';

export default function ExpensesPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabKey = raw === 'policies' || raw === 'payroll' || raw === 'analytics' ? raw : 'claims';
  const setTab = (k: TabKey) => {
    const n = new URLSearchParams(params);
    n.set('tab', k);
    n.delete('id');
    setParams(n, { replace: true });
  };
  return (
    <>
      <PageHeader
        title="Expenses & claims"
        description="TA/DA, fuel, lodging, client meals and miscellaneous claims — policy checks by grade, GPS-verified travel, multi-level approvals and payroll export."
        icon={Receipt}
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'claims', label: 'Claims', icon: ListChecks },
          { key: 'policies', label: 'Policies', icon: Scale },
          { key: 'payroll', label: 'Payroll export', icon: Banknote },
          { key: 'analytics', label: 'History & analytics', icon: BarChart3 },
        ]}
      />
      {tab === 'claims' && <ClaimsReview />}
      {tab === 'policies' && <PoliciesTab />}
      {tab === 'payroll' && <PayrollTab />}
      {tab === 'analytics' && <ExpenseAnalyticsTab />}
    </>
  );
}
