/**
 * Organization settings → Policies and Effective policy (J.2 #5, PHASE4_CONTRACT §6) on the API: organization values
 * (unset = built-in default), which roles override what, and the Effective Policy Viewer for any user in scope.
 */
import { Link } from 'react-router';
import { Layers, UserRound } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { Badge, Callout, EmptyState, Field, ListRow, Panel, Select } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { orgAdminApi } from '@/features/platform/api';
import { rbacApi } from './api';
import { roleGrants } from './channel';
import { PolicyEditor } from './PolicyEditor';
import { flattenPolicy } from './policy';
import { ReadOnlyHint } from './ui';
import { EffectivePolicyView, useRoleNames } from './UserAccess';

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
            <PolicyEditor mode="org" testId="org-policy" deps={[]} canEdit={canEdit} load={() => rbacApi.orgPolicy()} save={(b) => rbacApi.putOrgPolicy(b)} />
          </div>
        </Panel>
        <RoleOverridesList />
      </div>
    </>
  );
}

function RoleOverridesList() {
  const list = useAsync(async () => {
    const roles = (await rbacApi.roles()).filter((r) => roleGrants(r.status));
    const docs = await Promise.all(roles.map((r) => rbacApi.rolePolicy(r.id).catch(() => null)));
    return roles.map((r, i) => ({ role: r, count: Object.keys(flattenPolicy(docs[i]?.policy)).length }));
  }, []);
  return (
    <Panel title={t('rbac.policy.roleOverrides')} description={t('rbac.policy.roleOverridesHint')} className="xl:self-start">
      <div className="px-2 py-2" data-testid="role-overrides">
        {list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} compact missingAsPending />
        ) : !list.data ? (
          <LoadingState />
        ) : list.data.filter((x) => x.count > 0).length === 0 ? (
          <p className="px-2 py-2 text-[13px] text-ink-3">{t('rbac.policy.noRoleOverrides')}</p>
        ) : (
          list.data
            .filter((x) => x.count > 0)
            .map((x) => (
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

export function EffectivePolicyTabApi({ userId, onUser }: { userId: string | null; onUser: (id: string) => void }) {
  const users = useAsync(() => orgAdminApi.users({ pageSize: 200 }), []);
  const roleNames = useRoleNames();
  if (users.error && !users.data) return <ErrorState error={users.error} onRetry={users.reload} missingAsPending />;
  if (!users.data) return <LoadingState />;
  const people = users.data.rows.filter((u) => u.status !== 'INACTIVE');
  if (!people.length) return <EmptyState icon={UserRound} title={t('rbac.effective.nobody')} />;
  const current = people.find((u) => u.id === userId) ?? people[0];
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Panel title={t('rbac.effective.pick')}>
        <div className="px-5 py-4">
          <Field label={t('rbac.effective.person')} htmlFor="effective-user">
            <Select id="effective-user" value={current.id} onChange={onUser} options={people.map((u) => ({ value: u.id, label: `${u.name} · ${u.employeeCode}` }))} />
          </Field>
          <div className="mt-3 flex flex-wrap gap-1">
            {current.roleKeys.map((k) => (
              <Badge key={k} tone="neutral">
                {roleNames.get(k) ?? k}
              </Badge>
            ))}
          </div>
          <Link to={`/org/users/${current.id}?tab=policy`} className="mt-3 inline-block text-[13px] font-medium text-brand-700 hover:underline">
            {t('rbac.effective.editOverrides')}
          </Link>
        </div>
      </Panel>
      <div className="xl:col-span-2">
        <EffectivePolicyView key={current.id} userId={current.id} roleNames={roleNames} />
      </div>
    </div>
  );
}
