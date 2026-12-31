/**
 * Super Admin → support access (J.2 SA-13): pick an organization, grant time-boxed read-only access with a reason,
 * revoke, and — with an active grant — the support overview (counts only; no personal data).
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { LifeBuoy } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { PageHeader, Panel } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { isForbidden } from '@/features/platform/errors';
import { SupportPanel } from '@/features/platform/tenant/Support';
import { ErrorState, LoadingState, Metric, TenantPicker } from '@/features/platform/ui';

export default function SupportPage() {
  const [params] = useSearchParams();
  const [tenantId, setTenantId] = useState(params.get('tenant') ?? '');
  const [version, setVersion] = useState(0);
  return (
    <>
      <PageHeader title={t('sa.supportPage.title')} icon={LifeBuoy} description={t('sa.supportPage.description')} actions={<TenantPicker value={tenantId} onChange={setTenantId} className="w-64" />} />
      {tenantId && (
        <div className="space-y-4">
          <Overview key={`${tenantId}:${version}`} tenantId={tenantId} />
          {/* Its own panel for each organization: no dialog, ticket or grant of the one before. */}
          <SupportPanel key={tenantId} tenantId={tenantId} onChanged={() => setVersion((v) => v + 1)} />
        </div>
      )}
    </>
  );
}

function Overview({ tenantId }: { tenantId: string }) {
  const o = useAsync(() => platformApi.supportOverview(tenantId), [tenantId]);
  return (
    <Panel title={t('sa.supportPage.overview')} description={t('sa.supportPage.overviewHint')}>
      {o.loading && !o.data ? (
        <LoadingState />
      ) : o.error ? (
        isForbidden(o.error) ? (
          <p className="text-[13px] text-ink-3" data-testid="support-no-grant">
            {t('sa.supportPage.needGrant')}
          </p>
        ) : (
          <ErrorState error={o.error} onRetry={o.reload} compact />
        )
      ) : o.data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Metric label={t('sa.supportPage.users')} value={o.data.users.total} />
          <Metric label={t('sa.supportPage.devices')} value={o.data.devices.active} />
          <Metric label={t('sa.supportPage.sessions')} value={o.data.sessions.active} />
          <Metric label={t('sa.supportPage.sync')} value={o.data.sync.operationsLast24h} />
          <Metric label={t('sa.supportPage.rejected')} value={o.data.sync.rejectedLast24h} />
        </div>
      ) : null}
    </Panel>
  );
}
