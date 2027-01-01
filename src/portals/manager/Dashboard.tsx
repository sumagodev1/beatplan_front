/**
 * Team dashboard (/mgr, PHASE11_CONTRACT §3.2 MANAGER, TEAM_LEADER, REGIONAL): the dashboard the organization set up for
 * this person, drawn from the server's layout (DashboardView). The server uses the part of the organization the person
 * is responsible for (P11-C40).
 */
import { useNavigate } from 'react-router';
import { LayoutDashboard, Lock, TrendingUp } from 'lucide-react';
import { t } from '@/i18n';
import { usePerms } from '@/hooks';
import { Button, EmptyState, PageHeader } from '@/components/ui';
import { DashboardView } from '@/features/insights/dashboards/DashboardView';

export default function ManagerDashboard() {
  const perms = usePerms();
  const navigate = useNavigate();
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
      <DashboardView portal="mgr" />
    </>
  );
}
