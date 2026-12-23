/**
 * Organization → subscription & usage (Org Admin, read-only; GET /admin/entitlements): plan, enabled modules, limits
 * with usage, level quotas, and support access granted to the platform team (revoke with a reason).
 */
import { useState } from 'react';
import { Gauge, LifeBuoy, RefreshCw } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, EmptyState, PageHeader, Panel } from '@/components/ui';
import { orgAdminApi } from '@/features/platform/api';
import { codeLabel, featureName, planName, rememberFeatureLabels } from '@/features/platform/errors';
import { GrantTable, RevokeDialog } from '@/features/platform/tenant/Support';
import { QuotaAlerts } from '@/features/platform/tenant/QuotaAlerts';
import type { SupportGrantRow } from '@/features/platform/schemas';
import { Async, ErrorState, LoadingState, Metric, Pager, fmtGb, limitText, usePaged, usedOfLimit } from '@/features/platform/ui';

export default function OrgSubscriptionPage() {
  const ent = useAsync(() => orgAdminApi.entitlements(), []);
  // D2: the entitlement items carry their catalogue labels.
  if (ent.data) rememberFeatureLabels(ent.data.items);
  return (
    <>
      <PageHeader
        title={t('org.sub.title')}
        icon={Gauge}
        description={t('org.sub.description')}
        actions={
          <Button size="sm" icon={RefreshCw} onClick={ent.reload}>
            {t('p.refresh')}
          </Button>
        }
      />
      <Async state={ent}>
        {(e) => (
          <div className="space-y-4">
            <Callout tone={e.subscriptionActive ? 'info' : 'warning'} title={t('org.sub.plan', { plan: planName(e.planKey), status: codeLabel('p.subStatus', e.subscriptionStatus) })}>
              {e.subscriptionActive ? t('org.sub.planHint') : t('org.sub.inactive')}
            </Callout>
            <QuotaAlerts alerts={e.alerts} audience="org" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Metric label={t('sa.usage.activeUsers')} value={e.usage.activeUsers} />
              <Metric label={t('sa.usage.totalUsers')} value={e.usage.totalUsers} testId="org-total-users" />
              <Metric label={t('sa.usage.depth')} value={e.usage.hierarchyDepthUsed} />
              <Metric label={t('sa.usage.devices')} value={e.usage.maxDevicesOfOneUser} />
              <Metric label={t('sa.usage.storage')} value={fmtGb(e.usage.storageGb)} />
            </div>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <Panel title={t('sa.ent.modules')} bodyClassName="p-0">
                <ul className="divide-y divide-line">
                  {e.items
                    .filter((i) => i.kind === 'MODULE')
                    .map((i) => (
                      <li key={i.key} className="flex items-center justify-between px-4 py-2 text-[13px]" data-testid={`org-module-${i.key}`}>
                        <span>{featureName(i.key)}</span>
                        {i.enabled ? <Badge tone="green">{t('p.on')}</Badge> : <Badge tone="neutral">{t('org.sub.notIncluded')}</Badge>}
                      </li>
                    ))}
                </ul>
              </Panel>
              <Panel title={t('sa.ent.limits')} bodyClassName="p-0">
                <ul className="divide-y divide-line">
                  {e.items
                    .filter((i) => i.kind === 'LIMIT')
                    .map((i) => (
                      <li key={i.key} className="flex items-center justify-between px-4 py-2 text-[13px]" data-testid={`org-limit-${i.key}`}>
                        <span>{featureName(i.key)}</span>
                        <span className="tabular text-ink-2">{i.used !== null ? usedOfLimit(i.key, i.used, i.limit, e.usage.storageGb) : limitText(i.limit)}</span>
                      </li>
                    ))}
                </ul>
              </Panel>
              <Panel title={t('sa.ent.features')} bodyClassName="p-0">
                <ul className="divide-y divide-line">
                  {e.items
                    .filter((i) => i.kind === 'FEATURE')
                    .map((i) => (
                      <li key={i.key} className="flex items-center justify-between px-4 py-2 text-[13px]">
                        <span>{featureName(i.key)}</span>
                        {i.enabled ? <Badge tone="green">{t('p.on')}</Badge> : <Badge tone="neutral">{t('org.sub.notIncluded')}</Badge>}
                      </li>
                    ))}
                </ul>
              </Panel>
            </div>
            <Panel title={t('org.sub.levelQuotas')} bodyClassName="p-0">
              {e.levelQuotas.length === 0 ? (
                <EmptyState title={t('org.sub.noLevelQuotas')} compact />
              ) : (
                <ul className="divide-y divide-line">
                  {e.levelQuotas.map((q) => (
                    <li key={`${q.treeKey}:${q.levelOrder}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px]">
                      <span>
                        {codeLabel('p.tree', q.treeKey)} · {t('org.sub.level', { n: q.levelOrder })}
                        {q.levelName ? ` (${q.levelName})` : ''}
                      </span>
                      <span className="text-ink-2">{t('org.sub.levelUsage', { used: q.usersAtLevel, limit: limitText(q.maxUsersInLevel) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <SupportAccess />
          </div>
        )}
      </Async>
    </>
  );
}

function SupportAccess() {
  const [nonce, setNonce] = useState(0);
  const grants = usePaged((page) => orgAdminApi.supportGrants(page), [nonce]);
  const [revoking, setRevoking] = useState<SupportGrantRow | null>(null);
  return (
    <Panel
      title={t('org.sub.support')}
      description={t('org.sub.supportHint')}
      bodyClassName="p-0"
      footer={grants.data ? <Pager page={grants.page} pageSize={grants.data.pageSize} total={grants.data.total} hasMore={grants.data.hasMore} onPage={grants.setPage} className="p-0" /> : undefined}
    >
      {grants.error ? (
        <ErrorState error={grants.error} onRetry={grants.reload} />
      ) : !grants.data ? (
        <LoadingState />
      ) : grants.data.rows.length === 0 ? (
        <EmptyState icon={LifeBuoy} title={t('org.sub.noSupport')} compact />
      ) : (
        <GrantTable rows={grants.data.rows} onRevoke={setRevoking} orgSide />
      )}
      <RevokeDialog
        grant={revoking}
        onClose={() => setRevoking(null)}
        onRevoke={async (id, reason) => {
          await orgAdminApi.revokeSupport(id, reason);
          toast.success(t('sa.support.revoked'));
          setRevoking(null);
          setNonce((n) => n + 1);
        }}
      />
    </Panel>
  );
}
