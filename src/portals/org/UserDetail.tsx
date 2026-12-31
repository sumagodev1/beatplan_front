/**
 * Organization → user detail (J.2 #10, PHASE4_CONTRACT §4–§5) on the API: roles (several per user), resulting
 * permissions / login channels / data scope, reports-to (derived) and the position in the hierarchy tree (Phase 5),
 * status (deactivate / reactivate via PATCH /admin/users/:id),
 * policy overrides and the effective policy with sources.
 * Users outside the viewer's data scope answer 404 (no existence leak) and show "not found".
 */
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { KeyRound, Network, Power, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { toast } from '@/store/toast';
import { Button, Callout, PageHeader, StatusBadge, Tabs } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { REASON_MIN, type AdminUserDetail } from '@/features/rbac/schemas';
import { isApiError, isNotFound } from '@/features/platform/errors';
import { rbacApi } from '@/features/rbac/api';
import { DeniedState, RoleStatusBadge } from '@/features/rbac/ui';
import { EffectivePolicyView, UserAccessPanel, UserNotFound, UserPolicyPanel, grantBlockText } from '@/features/rbac/UserAccess';
import { useActor } from '@/features/rbac/hooks';
import { userManageBlock } from '@/features/rbac/grants';
import { PositionInTree } from '@/features/hierarchy/PositionInTree';

const TABS = ['access', 'position', 'policy', 'effective'] as const;
type Tab = (typeof TABS)[number];

export default function UserDetailPage() {
  const { userId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'access';
  const user = useAsync(() => rbacApi.user(userId), [userId]);
  const [statusDialog, setStatusDialog] = useState(false);

  if (user.error && !user.data) {
    if (isNotFound(user.error)) return <UserNotFound />;
    if ((user.error as { status?: number }).status === 403) return <DeniedState error={user.error} />;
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
        actions={<StatusAction user={u} onOpen={() => setStatusDialog(true)} />}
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
          { key: 'position', label: t('h.user.tab'), icon: Network },
          { key: 'policy', label: t('rbac.user.tab.policy'), icon: SlidersHorizontal },
          { key: 'effective', label: t('rbac.effective.title'), icon: ShieldCheck },
        ]}
      />
      {tab === 'access' && <UserAccessPanel userId={u.id} />}
      {tab === 'position' && <PositionInTree userId={u.id} userName={u.name} dataScope={u.dataScope} onChanged={user.reload} />}
      {tab === 'policy' && <UserPolicyPanel key={u.id} userId={u.id} />}
      {tab === 'effective' && <EffectivePolicyView userId={u.id} />}
      {statusDialog && <StatusDialog user={u} onClose={() => setStatusDialog(false)} onDone={user.reload} />}
    </>
  );
}

/**
 * Status change (PATCH /admin/users/:id): any change needs employee.record.edit + employee.record.deactivate, only
 * ACTIVE ↔ INACTIVE (EXITED / LOCKED / SUSPENDED have their own flows), never deactivating oneself, and — without
 * role.record.manage — only people within the caller's permissions and scope. Nothing the server always refuses is
 * offered; a blocked action shows its reason as visible text (keyboard and screen-reader users get it too).
 */
function StatusAction({ user: u, onOpen }: { user: AdminUserDetail; onOpen: () => void }) {
  const perms = usePerms();
  const actor = useActor();
  if (!perms.has('employee.record.edit') || !perms.has('employee.record.deactivate')) return null;
  if (u.status !== 'ACTIVE' && u.status !== 'INACTIVE') return null;
  const active = u.status === 'ACTIVE';
  const manage = userManageBlock(actor, u);
  const blocked = active && u.id === actor.userId ? t('rbac.user.status.self') : manage ? grantBlockText(manage, 'user') : null;
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button icon={Power} variant={active ? 'ghost' : 'primary'} disabled={Boolean(blocked)} onClick={onOpen} data-testid="user-status-action" aria-describedby={blocked ? 'user-status-blocked' : undefined}>
        {active ? t('rbac.user.status.deactivate') : t('rbac.user.status.reactivate')}
      </Button>
      {blocked && (
        <span id="user-status-blocked" className="max-w-xs text-right text-xs text-ink-3" data-testid="user-status-blocked">
          {blocked}
        </span>
      )}
    </span>
  );
}

function StatusDialog({ user: u, onClose, onDone }: { user: AdminUserDetail; onClose: () => void; onDone: () => void }) {
  const deactivate = u.status === 'ACTIVE';
  const [quotaRefused, setQuotaRefused] = useState(false);
  return (
    <ReasonDialog
      open
      tone={deactivate ? 'danger' : undefined}
      title={t(deactivate ? 'rbac.user.status.deactivateTitle' : 'rbac.user.status.reactivateTitle', { name: u.name })}
      description={t(deactivate ? 'rbac.user.status.deactivateBody' : 'rbac.user.status.reactivateBody')}
      confirmLabel={deactivate ? t('rbac.user.status.deactivate') : t('rbac.user.status.reactivate')}
      minReason={REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        try {
          await rbacApi.setUserStatus(u.id, { status: deactivate ? 'INACTIVE' : 'ACTIVE', reason, version: u.version });
        } catch (e) {
          // Reactivation counts the person's current and planned positions again: a hierarchy quota may refuse it.
          setQuotaRefused(!deactivate && isApiError(e, 'QUOTA_EXCEEDED'));
          throw e;
        }
        onClose();
        toast.success(t(deactivate ? 'rbac.user.status.deactivated' : 'rbac.user.status.reactivated', { name: u.name }));
        onDone();
      }}
    >
      {quotaRefused && (
        <Callout tone="info" data-testid="reactivate-quota-hint">
          {t('h.user.reactivateQuota', { name: u.name })}
        </Callout>
      )}
    </ReasonDialog>
  );
}
