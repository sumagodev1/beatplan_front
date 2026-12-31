/** Super Admin → hierarchy & user quotas for one organization (J.2 SA-6); the editor is shared with the organization detail. */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Network } from 'lucide-react';
import { useAsyncFor } from '@/auth/hooks';
import { t } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { QuotasPanel } from '@/features/platform/tenant/Quotas';
import { Async, TenantPicker } from '@/features/platform/ui';

export default function QuotasPage() {
  const [params] = useSearchParams();
  const [tenantId, setTenantId] = useState(params.get('tenant') ?? '');
  const tenant = useAsyncFor(tenantId, tenantId ? () => platformApi.tenant(tenantId) : null, [tenantId]);
  return (
    <>
      <PageHeader title={t('sa.quotas.title')} icon={Network} description={t('sa.quotas.description')} actions={<TenantPicker value={tenantId} onChange={setTenantId} className="w-64" />} />
      {tenantId && <Async state={tenant}>{(tn) => <QuotasPanel tenantId={tn.id} maxLevels={tn.maxHierarchyLevels} />}</Async>}
    </>
  );
}
