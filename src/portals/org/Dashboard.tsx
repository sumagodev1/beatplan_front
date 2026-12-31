/**
 * Organization dashboard (/org, PHASE11_CONTRACT §3): the dashboard the organization set up for this person, drawn from
 * the server's layout (DashboardView). Without the permission for the organization's figures the page says so and leads
 * to the team.
 */
import { useNavigate } from 'react-router';
import { FileBarChart, LayoutDashboard, Lock, Settings2 } from 'lucide-react';
import { t } from '@/i18n';
import { usePerms, useTenant } from '@/hooks';
import { Button, EmptyState, PageHeader } from '@/components/ui';
import { DashboardView } from '@/features/insights/dashboards/DashboardView';

export default function OrgDashboard() {
  const tenant = useTenant();
  const perms = usePerms();
  const navigate = useNavigate();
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
  return (
    <>
      <PageHeader
        title={t('route.org.home')}
        icon={LayoutDashboard}
        description={tenant.name}
        actions={
          <>
            {perms.has('dashboard.template.manage') && (
              <Button icon={Settings2} onClick={() => navigate('/org/settings/dashboards')}>
                {t('insights.dash.setUp')}
              </Button>
            )}
            {perms.has('report.standard.view') && (
              <Button icon={FileBarChart} onClick={() => navigate('/org/reports')}>
                {t('insights.dashboard.reports')}
              </Button>
            )}
          </>
        }
      />
      <DashboardView portal="org" />
    </>
  );
}
