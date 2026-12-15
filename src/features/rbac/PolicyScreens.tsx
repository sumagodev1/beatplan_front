/**
 * Organization settings → Policies and Effective policy (J.2 #5, PHASE4_CONTRACT §6) on the API: organization values
 * (unset = built-in default), which roles override what, and the Effective Policy Viewer for any user in scope.
 */
import { Link } from 'react-router';
import { Layers, UserRound } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { Badge, Callout, EmptyState, Field, ListRow, Panel } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { orgAdminApi } from '@/features/platform/api';
import { rbacApi } from './api';
import { roleGrants } from './channel';
import { PolicyEditor } from './PolicyEditor';
import { flattenPolicy } from './policy';
import { ReadOnlyHint } from './ui';
import { EffectivePolicyView } from './UserAccess';
import { invalidateRbacCache, useRoleNames, useRoles } from './hooks';
import { UserPicker } from './UserPicker';
import type { RoleRow } from './schemas';

export function OrgPoliciesTab() {
  const perms = usePerms();
  const canEdit = perms.has('org.policy.manage');
  return (
    <>
      <Callout tone="info" icon={Layers} className="mb-4" title={t('rbac.policy.layers.title')}>
        {t('rbac.policy.layers.body')}{' '}
        <Link to="/org/settings?tab=effective" className="font-medium text-brand-700 hover:underline">
          {t('rbac.effective.title')}
        </Link>
      </Callout>
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Panel title={t('rbac.policy.orgTitle')} description={t('rbac.policy.orgHint')}>
          <div className="px-5 py-2">
            {!canEdit && <ReadOnlyHint permission="org.policy.manage" />}
            <PolicyEditor
              mode="org"
              testId="org-policy"
              deps={[]}
              canEdit={canEdit}
              load={() => rbacApi.orgPolicy()}
              save={async (b) => {
                const res = await rbacApi.putOrgPolicy(b);
                invalidateRbacCache();
                return res;
              }}
            />
          </div>
        </Panel>
        <RoleOverridesList />
      </div>
    </>
  );
}

/** At most this many override reads at a time while the server does not send `overrideCount` on role rows. */
const PARALLEL = 4;

async function overrideCounts(roles: RoleRow[]): Promise<number[]> {
  if (roles.every((r) => typeof r.overrideCount === 'number')) return roles.map((r) => r.overrideCount!);
  const out: number[] = new Array(roles.length).fill(0);
  let next = 0;
  const worker = async () => {
    while (next < roles.length) {
      const i = next++;
      const r = roles[i];
      out[i] = typeof r.overrideCount === 'number' ? r.overrideCount : Object.keys(flattenPolicy((await rbacApi.rolePolicy(r.id).catch(() => null))?.policy)).length;
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, roles.length) }, worker));
  return out;
}

function RoleOverridesList() {
  const roles = useRoles();
  const granting = (roles.data ?? []).filter((r) => roleGrants(r.status));
  const counts = useAsync(roles.data ? () => overrideCounts(granting) : null, [roles.data]);
  const error = roles.error ?? counts.error;
  const list = counts.data ? granting.map((role, i) => ({ role, count: counts.data![i] ?? 0 })).filter((x) => x.count > 0) : null;
  return (
    <Panel title={t('rbac.policy.roleOverrides')} description={t('rbac.policy.roleOverridesHint')} className="xl:self-start">
      <div className="px-2 py-2" data-testid="role-overrides">
        {error && !list ? (
          <ErrorState error={error} onRetry={roles.error ? roles.reload : counts.reload} compact />
        ) : !list ? (
          <LoadingState />
        ) : list.length === 0 ? (
          <p className="px-2 py-2 text-[13px] text-ink-3">{t('rbac.policy.noRoleOverrides')}</p>
        ) : (
          list.map((x) => (
            <ListRow
              key={x.role.id}
              title={x.role.name}
              subtitle={tn('rbac.policy.fields', x.count)}
              right={
                <Link to={`/org/roles/${x.role.id}?tab=policy`} className="text-xs font-medium text-brand-700 hover:underline" aria-label={t('rbac.policy.openRole', { name: x.role.name })}>
                  {t('rbac.open')}
                </Link>
              }
            />
          ))
        )}
      </div>
    </Panel>
  );
}

/** Effective policy of anybody in scope: a server-side search picker (organizations of any size). */
export function EffectivePolicyTabApi({ userId, onUser }: { userId: string | null; onUser: (id: string) => void }) {
  // Without a chosen person: the first active person of the caller's scope.
  const first = useAsync(userId ? null : () => orgAdminApi.users({ status: 'ACTIVE', pageSize: 1 }), [userId]);
  const id = userId ?? first.data?.rows[0]?.id ?? null;
  const person = useAsync(id ? () => rbacApi.user(id) : null, [id]);
  const roleNames = useRoleNames();
  if (first.error && !first.data) return <ErrorState error={first.error} onRetry={first.reload} />;
  if (!userId && !first.data) return <LoadingState />;
  if (!id) return <EmptyState icon={UserRound} title={t('rbac.effective.nobody')} />;
  const current = person.data;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Panel title={t('rbac.effective.pick')}>
        <div className="px-5 py-4">
          <Field label={t('rbac.effective.person')} htmlFor="effective-user">
            <UserPicker id="effective-user" value={current ? { id: current.id, name: current.name, employeeCode: current.employeeCode } : null} onChange={(u) => u && onUser(u.id)} />
          </Field>
          {current && (
            <>
              <div className="mt-3 flex flex-wrap gap-1">
                {current.roles.map((r) => (
                  <Badge key={r.id} tone="neutral">
                    {roleNames.get(r.key) ?? r.name}
                  </Badge>
                ))}
              </div>
              <Link to={`/org/users/${current.id}?tab=policy`} className="mt-3 inline-block text-[13px] font-medium text-brand-700 hover:underline">
                {t('rbac.effective.editOverrides')}
              </Link>
            </>
          )}
        </div>
      </Panel>
      <div className="xl:col-span-2">
        <EffectivePolicyView key={id} userId={id} roleNames={roleNames} />
      </div>
    </div>
  );
}
