/**
 * User detail → access (J.2 #10, PHASE4_CONTRACT §4–§6): several roles per user (only ACTIVE or
 * RECONFIRMATION_REQUIRED roles can be given), the resulting permissions / login channels / data scope (the union of
 * the granting roles, previewed live before saving), the reports-to line used by the scope engine, the user's policy
 * overrides and the Effective Policy Viewer with the source of every value.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Save, UserRound } from 'lucide-react';
import { t, tn, type MessageKey } from '@/i18n';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, EmptyState, Field, Panel, Select } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { orgAdminApi } from '@/features/platform/api';
import { isMissingEndpoint, pickLabel } from '@/features/platform/errors';
import { rbacApi } from './api';
import { broadestScope, roleGrants, unionChannels } from './channel';
import { useCatalogue, refreshMyAuthorization } from './hooks';
import { REASON_MIN, POLICY_SECTION_KEYS, type AdminUserDetail, type EffectivePolicy } from './schemas';
import { ChannelBadge, ChannelsBadge, DeniedState, ReadOnlyHint, RoleStatusBadge, ScopeBadge, permissionName, scopeHint } from './ui';
import { PolicyEditor, fmtValue, policyFieldLabel } from './PolicyEditor';
import { PolicySourceBadge } from './PolicySource';
import { flattenPolicy, P4_POLICY_FIELDS } from './policy';

function stateOf(e: unknown) {
  if ((e as { status?: number })?.status === 403) return <DeniedState error={e} compact />;
  return null;
}

/* ---------------- roles + resulting access + reports-to ---------------- */
export function UserAccessPanel({ userId }: { userId: string }) {
  const perms = usePerms();
  const canEdit = perms.has('employee.record.edit') && perms.has('role.record.view');
  const user = useAsync(() => rbacApi.user(userId), [userId]);
  const roles = useAsync(() => rbacApi.roles(), []);
  const matrix = useAsync(() => rbacApi.matrix(), []);
  const catalogue = useCatalogue();

  if (user.error && !user.data) return stateOf(user.error) ?? <ErrorState error={user.error} onRetry={user.reload} missingAsPending />;
  if (!user.data) return <LoadingState />;
  const u = user.data;
  return (
    <div className="grid gap-4 xl:grid-cols-2" data-testid="user-access">
      <RolesEditor key={`${u.id}:${u.version}`} user={u} roles={roles.data} rolesError={roles.error} matrix={matrix.data} canEdit={canEdit} onSaved={() => (user.reload(), refreshMyAuthorization())} />
      <div className="flex flex-col gap-4">
        <Panel title={t('rbac.user.result')} description={t('rbac.user.resultHint')}>
          <div className="space-y-3 px-5 py-4 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-28 text-ink-3">{t('rbac.user.channels')}</span>
              <ChannelsBadge channels={u.channels} testId="user-channels" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-28 text-ink-3">{t('rbac.col.scope')}</span>
              <ScopeBadge scope={u.dataScope} testId="user-scope" />
              <span className="text-xs text-ink-3">{scopeHint(u.dataScope)}</span>
            </div>
            <PermissionList keys={u.permissions ?? []} catalogue={catalogue.data} />
          </div>
        </Panel>
        <ReportsTo key={`${u.id}:${u.version}:rt`} user={u} canEdit={perms.has('employee.record.edit')} onSaved={user.reload} />
      </div>
    </div>
  );
}

function RolesEditor({
  user: u,
  roles,
  rolesError,
  matrix,
  canEdit,
  onSaved,
}: {
  user: AdminUserDetail;
  roles: Awaited<ReturnType<typeof rbacApi.roles>> | undefined;
  rolesError: unknown;
  matrix: Awaited<ReturnType<typeof rbacApi.matrix>> | undefined;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(u.roles.map((r) => r.id));
  const [saving, setSaving] = useState(false);
  const original = u.roles.map((r) => r.id);
  const dirty = selected.length !== original.length || selected.some((id) => !original.includes(id));
  const assignable = (roles ?? []).filter((r) => roleGrants(r.status) || original.includes(r.id));
  const preview = useMemo(() => {
    const chosen = (roles ?? []).filter((r) => selected.includes(r.id) && roleGrants(r.status));
    const keys = new Set(chosen.flatMap((r) => matrix?.roles.find((m) => m.id === r.id)?.permissionKeys ?? []));
    return { channels: unionChannels(chosen.map((r) => r.confirmedChannel)), scope: broadestScope(chosen.map((r) => r.dataScope)), permissions: keys.size, roles: chosen.length };
  }, [roles, matrix, selected]);

  return (
    <Panel title={t('rbac.user.roles')} description={t('rbac.user.rolesHint')}>
      <div className="px-5 py-4">
        {!canEdit && <ReadOnlyHint permission="employee.record.edit" />}
        {rolesError && !roles ? (
          isMissingEndpoint(rolesError) ? (
            <ErrorState error={rolesError} missingAsPending compact />
          ) : (
            <ErrorState error={rolesError} compact />
          )
        ) : !roles ? (
          <LoadingState />
        ) : (
          <fieldset>
            <legend className="sr-only">{t('rbac.user.roles')}</legend>
            <ul className="divide-y divide-line/70 rounded-xl border border-line" data-testid="user-roles">
              {assignable.map((r) => {
                const grants = roleGrants(r.status);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <Checkbox
                      className="min-w-0 flex-1"
                      checked={selected.includes(r.id)}
                      disabled={!canEdit || (!grants && !selected.includes(r.id))}
                      onChange={(on) => setSelected((s) => (on ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                      label={r.name}
                      description={!grants ? t('rbac.user.grantsNothing') : undefined}
                    />
                    <RoleStatusBadge status={r.status} />
                    <ChannelBadge channel={r.confirmedChannel} />
                    <ScopeBadge scope={r.dataScope} />
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
        {dirty && (
          <Callout tone="info" className="mt-3" title={t('rbac.user.preview')}>
            <span className="flex flex-wrap items-center gap-2" data-testid="user-preview">
              {tn('rbac.user.previewRoles', preview.roles)} · <ChannelsBadge channels={preview.channels} testId="preview-channels" /> · <ScopeBadge scope={preview.scope} testId="preview-scope" /> · {tn('rbac.user.previewPerms', preview.permissions)}
            </span>
          </Callout>
        )}
        {canEdit && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" icon={Save} disabled={!dirty} onClick={() => setSaving(true)}>
              {t('rbac.user.saveRoles')}
            </Button>
            {dirty && (
              <Button variant="ghost" onClick={() => setSelected(original)}>
                {t('rbac.discard')}
              </Button>
            )}
          </div>
        )}
      </div>
      <ReasonDialog
        open={saving}
        title={t('rbac.user.saveRolesTitle', { name: u.name })}
        description={t('rbac.user.saveRolesBody')}
        confirmLabel={t('rbac.user.saveRoles')}
        minReason={REASON_MIN}
        missing={selected.length === 0 ? [t('rbac.user.oneRole')] : []}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          const res = await rbacApi.setUserRoles(u.id, { roleIds: selected, reason, version: u.version });
          setSaving(false);
          toast.success(t('rbac.user.rolesSaved', { name: u.name }), tn('rbac.confirm.revoked', res.revokedSessions));
          onSaved();
        }}
      />
    </Panel>
  );
}

function PermissionList({ keys, catalogue }: { keys: string[]; catalogue: Awaited<ReturnType<typeof rbacApi.catalogue>> | undefined }) {
  const set = new Set(keys);
  if (!keys.length) return <p className="text-ink-3" data-testid="user-permissions">{t('rbac.user.noPermissions')}</p>;
  const groups = catalogue ? catalogue.groups.map((g) => ({ label: pickLabel(g.labels, undefined, g.key), keys: g.permissions.filter((p) => set.has(p.key)).map((p) => p.key) })).filter((g) => g.keys.length) : [{ label: t('rbac.tab.permissions'), keys }];
  return (
    <details className="rounded-xl border border-line px-3 py-2" data-testid="user-permissions" data-count={keys.length}>
      <summary className="cursor-pointer font-medium">{tn('rbac.user.permissionCount', keys.length)}</summary>
      <div className="mt-2 space-y-2">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{g.label}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {g.keys.map((k) => (
                <Badge key={k} tone="neutral">
                  {permissionName(k)}
                </Badge>
              ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function ReportsTo({ user: u, canEdit, onSaved }: { user: AdminUserDetail; canEdit: boolean; onSaved: () => void }) {
  const users = useAsync(() => orgAdminApi.users({ pageSize: 200 }), []);
  const [value, setValue] = useState(u.reportsToUserId ?? '');
  const [saving, setSaving] = useState(false);
  const options = (users.data?.rows ?? []).filter((x) => x.id !== u.id).map((x) => ({ value: x.id, label: `${x.name} · ${x.employeeCode}` }));
  if (u.reportsTo && !options.some((o) => o.value === u.reportsTo!.id)) options.unshift({ value: u.reportsTo.id, label: u.reportsTo.name });
  const dirty = value !== (u.reportsToUserId ?? '');
  return (
    <Panel title={t('rbac.user.reportsTo')} description={t('rbac.user.reportsToHint')}>
      <div className="flex flex-wrap items-end gap-2 px-5 py-4">
        <Field label={t('rbac.user.manager')} htmlFor="reports-to" className="min-w-[240px] flex-1">
          <Select id="reports-to" value={value} onChange={setValue} disabled={!canEdit} placeholder={t('rbac.user.noManager')} options={options} />
        </Field>
        {canEdit && (
          <Button variant="primary" icon={Save} disabled={!dirty} onClick={() => setSaving(true)}>
            {t('rbac.user.saveManager')}
          </Button>
        )}
      </div>
      <ReasonDialog
        open={saving}
        title={t('rbac.user.saveManagerTitle', { name: u.name })}
        confirmLabel={t('rbac.user.saveManager')}
        minReason={REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          await rbacApi.setReportsTo(u.id, { reportsToUserId: value || null, reason, version: u.version });
          setSaving(false);
          toast.success(t('rbac.user.managerSaved'));
          onSaved();
        }}
      />
    </Panel>
  );
}

/* ---------------- policy ---------------- */
export function UserPolicyPanel({ userId }: { userId: string }) {
  const perms = usePerms();
  const canEdit = perms.has('org.policy.manage');
  const eff = useAsync(() => rbacApi.effectivePolicy(userId), [userId]);
  const roleNames = useRoleNames();
  const [nonce, setNonce] = useState(0);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title={t('rbac.user.overrides')} description={t('rbac.user.overridesHint')}>
        <div className="px-5 py-2">
          {!canEdit && <ReadOnlyHint permission="org.policy.manage" />}
          <PolicyEditor
            mode="override"
            testId="user-policy"
            deps={[userId, nonce]}
            canEdit={canEdit}
            roleNames={roleNames}
            load={() => rbacApi.userPolicy(userId)}
            save={async (b) => {
              const res = await rbacApi.putUserPolicy(userId, b);
              eff.reload();
              setNonce((n) => n + 1);
              return res;
            }}
            inherited={(path) => {
              if (!eff.data) return undefined;
              const src = eff.data.sources[path];
              if (!src || src === 'USER') return undefined;
              return { value: flattenPolicy(eff.data.effective)[path], source: src };
            }}
          />
        </div>
      </Panel>
      <EffectivePolicyView userId={userId} state={eff} roleNames={roleNames} />
    </div>
  );
}

export function useRoleNames(): Map<string, string> {
  const roles = useAsync(() => rbacApi.roles().catch(() => []), []);
  return useMemo(() => new Map((roles.data ?? []).map((r) => [r.key, r.name])), [roles.data]);
}

/** Effective Policy Viewer (J.2 #5): resolved value of every setting and where it comes from. */
export function EffectivePolicyView({ userId, state, roleNames }: { userId: string; state?: AsyncState<EffectivePolicy>; roleNames?: Map<string, string> }) {
  const own = useAsync(state ? null : () => rbacApi.effectivePolicy(userId), [userId]);
  const eff = state ?? own;
  if (eff.error && !eff.data) return stateOf(eff.error) ?? <ErrorState error={eff.error} onRetry={eff.reload} missingAsPending />;
  if (!eff.data) return <LoadingState />;
  const flat = flattenPolicy(eff.data.effective);
  return (
    <Panel title={t('rbac.effective.title')} description={t('rbac.effective.hint')}>
      <div className="px-5 py-2" data-testid="effective-policy">
        {POLICY_SECTION_KEYS.map((s) => (
          <section key={s} className="border-b border-line py-2 last:border-0">
            <h3 className="px-1 pb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{t(`rbac.policy.section.${s}` as MessageKey)}</h3>
            {P4_POLICY_FIELDS.filter((f) => f.section === s).map((f) => (
              <div key={f.path} className="flex items-center gap-3 px-1 py-1 text-[13px]" data-testid={`effective-${f.path}`}>
                <span className="min-w-0 flex-1 truncate text-ink-2">{policyFieldLabel(f)}</span>
                <span className="tabular shrink-0 font-medium">{fmtValue(f, flat[f.path])}</span>
                <span className="w-[170px] shrink-0 text-right">
                  <PolicySourceBadge source={eff.data!.sources[f.path] ?? 'DEFAULT'} roleNames={roleNames} />
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Panel>
  );
}

/* ---------------- user detail page header helper ---------------- */
export function UserNotFound() {
  return <EmptyState heading="h1" icon={UserRound} title={t('rbac.user.notFound')} description={t('rbac.user.notFoundBody')} action={<Link to="/org/users" className="text-[13px] font-medium text-brand-700 hover:underline">{t('rbac.user.backToUsers')}</Link>} />;
}

