/**
 * Super Admin → Organization detail (J.2 SA-5): overview, status + history, subscription, entitlements + overrides,
 * quotas, usage, branding, domains, configuration versions (diff + rollback), support access and payments.
 * Each tab loads its own data (PHASE3_CONTRACT §2–§6); the selected tab is kept in the URL (`?tab=`).
 */
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, Building2, CreditCard, SearchX, FileClock, Gauge, Globe, History, LifeBuoy, Network, Palette, ReceiptText, ToggleRight } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { Badge, Button, EmptyState, PageHeader, Tabs } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { isNotFound, rememberFeatureLabels, rememberPlanNames } from '@/features/platform/errors';
import { Async, TenantStatusBadge } from '@/features/platform/ui';
import { OverviewTab, StatusTab } from '@/features/platform/tenant/Overview';
import { SubscriptionTab } from '@/features/platform/tenant/Subscription';
import { EntitlementsTab } from '@/features/platform/tenant/Entitlements';
import { QuotasPanel } from '@/features/platform/tenant/Quotas';
import { UsageTab } from '@/features/platform/tenant/Usage';
import { BrandingPanel } from '@/features/platform/tenant/Branding';
import { DomainsTab } from '@/features/platform/tenant/Domains';
import { ConfigVersionsTab } from '@/features/platform/tenant/ConfigVersions';
import { SupportPanel } from '@/features/platform/tenant/Support';
import { PaymentsTab } from '@/features/platform/tenant/Payments';

const TABS = ['overview', 'status', 'subscription', 'entitlements', 'quotas', 'usage', 'branding', 'domains', 'config', 'support', 'payments'] as const;
type Tab = (typeof TABS)[number];

export default function TenantDetailPage() {
  const { tenantId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'overview';
  const setTab = (k: Tab) => {
    if (k === 'overview') params.delete('tab');
    else params.set('tab', k);
    setParams(params, { replace: true });
  };
  const tenant = useAsync(() => platformApi.tenant(tenantId), [tenantId]);
  // Catalogue labels for module / limit names in every tab (preflight, add-ons, history).
  const catalogue = useAsync(() => platformApi.features(), []);
  if (catalogue.data) rememberFeatureLabels(catalogue.data);
  const plans = useAsync(() => platformApi.plans(), []);
  if (plans.data) rememberPlanNames(plans.data);
  const navigate = useNavigate();
  // W-M9: an unknown / removed organization gets its own state with a way back.
  if (isNotFound(tenant.error)) {
    return (
      <>
        <PageHeader title={t('p.notFound.title')} icon={Building2} breadcrumbs={[{ label: t('sa.tenants.title'), to: '/sa/tenants' }, { label: t('p.notFound.title') }]} />
        <div data-testid="tenant-not-found">
          <EmptyState
            icon={SearchX}
            title={t('p.notFound.title')}
            description={t('p.notFound.body')}
            action={
              <Button variant="primary" icon={ArrowLeft} onClick={() => navigate('/sa/tenants')}>
                {t('p.notFound.back')}
              </Button>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={tenant.data?.name ?? t('sa.tenant.title')}
        icon={Building2}
        breadcrumbs={[{ label: t('sa.tenants.title'), to: '/sa/tenants' }, { label: tenant.data?.code ?? '…' }]}
        badge={
          tenant.data ? (
            <span className="flex items-center gap-1.5">
              <TenantStatusBadge status={tenant.data.status} />
              <Badge tone="neutral">{t('sa.tenant.configVersion', { v: tenant.data.configVersion })}</Badge>
            </span>
          ) : undefined
        }
        description={tenant.data ? `${tenant.data.code} · ${tenant.data.industry ?? '—'} · ${tenant.data.timezone}` : undefined}
      />
      <Async state={tenant}>
        {(tn) => (
          <>
            <Tabs
              className="mb-4"
              value={tab}
              onChange={setTab}
              items={[
                { key: 'overview', label: t('sa.tab.overview'), icon: Building2 },
                { key: 'status', label: t('sa.tab.status'), icon: History },
                { key: 'subscription', label: t('sa.tab.subscription'), icon: ReceiptText },
                { key: 'entitlements', label: t('sa.tab.entitlements'), icon: ToggleRight },
                { key: 'quotas', label: t('sa.tab.quotas'), icon: Network },
                { key: 'usage', label: t('sa.tab.usage'), icon: Gauge },
                { key: 'branding', label: t('sa.tab.branding'), icon: Palette },
                { key: 'domains', label: t('sa.tab.domains'), icon: Globe },
                { key: 'config', label: t('sa.tab.config'), icon: FileClock },
                { key: 'support', label: t('sa.tab.support'), icon: LifeBuoy },
                { key: 'payments', label: t('sa.tab.payments'), icon: CreditCard },
              ]}
            />
            {tab === 'overview' && <OverviewTab tenant={tn} onChanged={tenant.reload} />}
            {tab === 'status' && <StatusTab tenant={tn} onChanged={tenant.reload} />}
            {tab === 'subscription' && <SubscriptionTab tenant={tn} onChanged={tenant.reload} />}
            {tab === 'entitlements' && <EntitlementsTab tenantId={tn.id} onChanged={tenant.reload} />}
            {tab === 'quotas' && <QuotasPanel tenantId={tn.id} maxLevels={tn.maxHierarchyLevels} />}
            {tab === 'usage' && <UsageTab tenantId={tn.id} />}
            {tab === 'branding' && <BrandingPanel tenantId={tn.id} tenantName={tn.name} orgCode={tn.code} onChanged={tenant.reload} />}
            {tab === 'domains' && <DomainsTab tenantId={tn.id} />}
            {tab === 'config' && <ConfigVersionsTab tenantId={tn.id} onChanged={tenant.reload} />}
            {tab === 'support' && <SupportPanel tenantId={tn.id} />}
            {tab === 'payments' && <PaymentsTab tenant={tn} />}
          </>
        )}
      </Async>
    </>
  );
}
