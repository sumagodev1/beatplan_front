/**
 * Organization → user detail (J.2 #10, PHASE4_CONTRACT §4) on the API: roles (several per user), resulting
 * permissions / login channels / data scope, reports-to, policy overrides and the effective policy with sources.
 * Users outside the viewer's data scope answer 404 (no existence leak) and show "not found".
 */
import { useParams, useSearchParams } from 'react-router';
import { KeyRound, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { PageHeader, StatusBadge, Tabs } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { isMissingEndpoint, isNotFound } from '@/features/platform/errors';
import { rbacApi } from '@/features/rbac/api';
import { DeniedState, RoleStatusBadge } from '@/features/rbac/ui';
import { EffectivePolicyView, UserAccessPanel, UserNotFound, UserPolicyPanel } from '@/features/rbac/UserAccess';

const TABS = ['access', 'policy', 'effective'] as const;
type Tab = (typeof TABS)[number];

export default function UserDetailPage() {
  const { userId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'access';
  const user = useAsync(() => rbacApi.user(userId), [userId]);

  if (user.error && !user.data) {
    if (isNotFound(user.error) && !isMissingEndpoint(user.error)) return <UserNotFound />;
    if ((user.error as { status?: number }).status === 403) return <DeniedState error={user.error} />;
    if (isMissingEndpoint(user.error)) return <ErrorState error={user.error} missingAsPending />;
    return <ErrorState error={user.error} onRetry={user.reload} />;
  }
  if (!user.data) return <LoadingState />;
  const u = user.data;
  return (
    <>
      <PageHeader
        icon={UserRound}
        breadcrumbs={[{ label: t('org.users.title'), to: '/org/users' }, { label: u.name }]}
        title={u.name}
        badge={<StatusBadge status={u.status} />}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs">{u.employeeCode}</span> · {u.mobile}
            {u.roles.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1">
                · {r.name} <RoleStatusBadge status={r.status} />
              </span>
            ))}
          </span>
        }
      />
      <Tabs<Tab>
        className="mb-4"
        value={tab}
        onChange={(k) => {
          const next = new URLSearchParams(params);
          next.set('tab', k);
          setParams(next, { replace: true });
        }}
        items={[
          { key: 'access', label: t('rbac.user.tab.access'), icon: KeyRound },
          { key: 'policy', label: t('rbac.user.tab.policy'), icon: SlidersHorizontal },
          { key: 'effective', label: t('rbac.effective.title'), icon: ShieldCheck },
        ]}
      />
      {tab === 'access' && <UserAccessPanel userId={u.id} />}
      {tab === 'policy' && <UserPolicyPanel userId={u.id} />}
      {tab === 'effective' && <EffectivePolicyView userId={u.id} />}
    </>
  );
}
