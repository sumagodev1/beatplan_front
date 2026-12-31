/**
 * My dashboard (/me, PHASE11_CONTRACT §3.2 EMPLOYEE): own figures, today's visits, tasks, target and attendance, as the
 * organization set them up. A person who has more dashboards finds them as chips.
 */
import { LayoutDashboard } from 'lucide-react';
import { t } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { DashboardView } from '@/features/insights/dashboards/DashboardView';

export default function EmployeeDashboard() {
  return (
    <>
      <PageHeader title={t('route.me.home')} icon={LayoutDashboard} />
      <DashboardView portal="me" />
    </>
  );
}
