/** Super Admin → white-label branding for one organization (J.2 SA-10); the editor is shared with the organization detail. */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Palette } from 'lucide-react';
import { useAsyncFor } from '@/auth/hooks';
import { t } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { BrandingPanel } from '@/features/platform/tenant/Branding';
import { Async, TenantPicker } from '@/features/platform/ui';

export default function BrandingPage() {
  const [params] = useSearchParams();
  const [tenantId, setTenantId] = useState(params.get('tenant') ?? '');
  const tenant = useAsyncFor(tenantId, tenantId ? () => platformApi.tenant(tenantId) : null, [tenantId]);
  return (
    <>
      <PageHeader title={t('sa.branding.title')} icon={Palette} description={t('sa.branding.description')} actions={<TenantPicker value={tenantId} onChange={setTenantId} className="w-64" />} />
      {tenantId && <Async state={tenant}>{(tn) => <BrandingPanel tenantId={tn.id} tenantName={tn.name} orgCode={tn.code} />}</Async>}
    </>
  );
}
