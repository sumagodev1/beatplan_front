/**
 * User detail → access (J.2 #10, PHASE4_CONTRACT §4–§6): several roles per user (only ACTIVE or
 * RECONFIRMATION_REQUIRED roles can be given), the resulting permissions / login channels / data scope (the union of
 * the granting roles, previewed live before saving, with what the person loses), the reports-to line used by the scope
 * engine, the user's policy overrides and the Effective Policy Viewer with the source of every value.
 *
 * What the server always refuses is not offered: without `role.record.manage` one's own roles, roles beyond the
 * caller's permissions or scope, and people beyond them are read-only (with the reason); nobody edits their own policy
 * overrides (SELF_OVERRIDE).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, Save, UserRound } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, EmptyState, Field, Panel } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { pickLabel } from '@/features/platform/errors';
import { rbacApi } from './api';
import { broadestScope, grantedChannel, roleGrants, scopeBroader, unionChannels, type LoginChannel } from './channel';
import { roleGrantBlock, userManageBlock, type GrantBlock } from './grants';
import { useCatalogueMap } from './hooks';
import { SensitiveConfirm, sensitiveAdded } from './SensitiveConfirm';
import { useActor, useCatalogue, useOrgPolicy, useOverrideLayer, usePolicyFields, useRoleMatrix, useRoleNames, useRoles, refreshMyAuthorization, invalidateRbacCache } from './hooks';
import { REASON_MIN, type AdminUserDetail, type EffectivePolicy } from './schemas';
import { ChannelBadge, ChannelsBadge, DeniedState, ReadOnlyHint, RoleStatusBadge, ScopeBadge, channelLabel, permissionName, scopeHint, scopeLabel, scopeText } from './ui';
import { LayerOffNotice, PolicyEditor } from './PolicyEditor';
import { PolicySourceBadge } from './PolicySource';
import { defaultPolicy, flattenPolicy, mergePolicy, sectionsOf } from './policy';
import { usePolicyText } from './policyText';
import { UserPicker, type PickedUser } from './UserPicker';

export { useRoleNames } from './hooks';

function stateOf(e: unknown) {
  if ((e as { status?: number })?.status === 403) return <DeniedState error={e} compact />;
  return null;
}

/** Why the caller cannot do something to this person / role, in words. */
export function grantBlockText(b: GrantBlock, target: 'role' | 'user'): string {
  if (b.reason === 'OWN_ROLES') return t('rbac.user.block.ownRoles');
  if (b.reason === 'SCOPE_ESCALATION') {
    const scope = scopeText(b.dataScope, b.scopeMaxDepth);
    // CR-006: name the permission whose scope is broader than the caller's own scope for it.
    if (b.scopedPermission) return t(target === 'role' ? 'rbac.user.block.roleScopePerm' : 'rbac.user.block.userScopePerm', { scope, name: permissionName(b.scopedPermission) });
    return t(target === 'role' ? 'rbac.user.block.roleScope' : 'rbac.user.block.userScope', { scope });
  }
  return t(target === 'role' ? 'rbac.user.block.rolePermission' : 'rbac.user.block.userPermission', { name: permissionName(b.permission) });
}

/* ---------------- roles + resulting access + reports-to ---------------- */
export function UserAccessPanel({ userId }: { userId: string }) {
  const perms = usePerms();
  const actor = useActor();
  const user = useAsync(() => rbacApi.user(userId), [userId]);
  const roles = useRoles();
  const matrix = useRoleMatrix();
  const catalogue = useCatalogue();

  if (user.error && !user.data) return stateOf(user.error) ?? <ErrorState error={user.error} onRetry={user.reload} />;
  if (!user.data) return <LoadingState />;
  const u = user.data;
  const canEditRoles = perms.has('employee.record.edit') && perms.has('role.record.view');
  const rolesBlock = canEditRoles ? userManageBlock(actor, u, { roles: true }) : null;
  const userBlock = perms.has('employee.record.edit') ? userManageBlock(actor, u) : null;
  const saved = () => {
    user.reload();
    refreshMyAuthorization();
  };
  return (
    <div className="grid gap-4 xl:grid-cols-2" data-testid="user-access">
      <RolesEditor key={`${u.id}:${u.version}`} user={u} roles={roles.data} rolesError={roles.error} matrix={matrix.data} canEdit={canEditRoles && !rolesBlock} block={rolesBlock} onSaved={saved} />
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
        <ReportsTo key={`${u.id}:${u.version}:rt`} user={u} canEdit={perms.has('employee.record.edit') && !userBlock} block={userBlock} onSaved={user.reload} />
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
  block,
  onSaved,
}: {
  user: AdminUserDetail;
  roles: Awaited<ReturnType<typeof rbacApi.roles>> | undefined;
  rolesError: unknown;
  matrix: Awaited<ReturnType<typeof rbacApi.matrix>> | undefined;
  canEdit: boolean;
  block: GrantBlock | null;
  onSaved: () => void;
}) {
  const actor = useActor();
  const [selected, setSelected] = useState<string[]>(u.roles.map((r) => r.id));
  const [saving, setSaving] = useState(false);
  const [sensitiveOk, setSensitiveOk] = useState(false);
  const catalogueMap = useCatalogueMap(useCatalogue().data);
  const original = u.roles.map((r) => r.id);
  const dirty = selected.length !== original.length || selected.some((id) => !original.includes(id));
  const assignable = (roles ?? []).filter((r) => roleGrants(r.status) || original.includes(r.id));
  const keysOf = (id: string) => matrix?.roles.find((m) => m.id === id)?.permissionKeys ?? [];
  const preview = useMemo(() => {
    const chosen = (roles ?? []).filter((r) => selected.includes(r.id) && roleGrants(r.status));
    const keys = new Set(chosen.flatMap((r) => matrix?.roles.find((m) => m.id === r.id)?.permissionKeys ?? []));
    return {
      channels: unionChannels(chosen.map((r) => grantedChannel(r.confirmedChannel, r.calculatedChannel))),
      scope: broadestScope(chosen.map((r) => r.dataScope)),
      permissions: keys.size,
      keys,
      roles: chosen.length,
    };
  }, [roles, matrix, selected]);
  const lost: LoginChannel[] = u.channels.filter((c) => !preview.channels.includes(c));
  const narrows = scopeBroader(u.dataScope, preview.scope);
  const danger = dirty && (lost.length > 0 || narrows);
  // Audit P4-S3: sensitive permissions the new roles add to this person.
  const held = new Set(u.permissions ?? []);
  const sensitiveKeys = dirty
    ? sensitiveAdded(
        [...preview.keys].filter((k) => !held.has(k)),
        (k) => Boolean(catalogueMap.get(k)?.sensitive),
      )
    : [];

  return (
    <Panel title={t('rbac.user.roles')} description={t('rbac.user.rolesHint')}>
      <div className="px-5 py-4">
        {block ? (
          <p className="mb-3 text-[13px] text-ink-3" data-testid="roles-blocked">
            {grantBlockText(block, 'user')}
          </p>
        ) : (
          !canEdit && <ReadOnlyHint permission="employee.record.edit" />
        )}
        {rolesError && !roles ? (
          <ErrorState error={rolesError} compact />
        ) : !roles ? (
          <LoadingState />
        ) : (
          <fieldset>
            <legend className="sr-only">{t('rbac.user.roles')}</legend>
            <ul className="divide-y divide-line/70 rounded-xl border border-line" data-testid="user-roles">
              {assignable.map((r) => {
                const grants = roleGrants(r.status);
                const on = selected.includes(r.id);
                // A role the caller may not give stays as it is (it can still be removed when the person holds it).
                const why = matrix ? roleGrantBlock(actor, { permissionKeys: keysOf(r.id), dataScope: r.dataScope, scopeMaxDepth: r.scopeMaxDepth }) : null;
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2" data-testid={`user-role-${r.key}`}>
                    <Checkbox
                      className="min-w-0 flex-1"
                      checked={on}
                      disabled={!canEdit || (!on && (!grants || Boolean(why)))}
                      onChange={(v) => setSelected((s) => (v ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                      label={r.name}
                      description={!grants ? t('rbac.user.grantsNothing') : canEdit && why && !on ? <span data-testid="role-blocked">{grantBlockText(why, 'role')}</span> : undefined}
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
          <Callout tone={danger ? 'danger' : 'info'} className="mt-3" title={t('rbac.user.preview')}>
            <span className="flex flex-wrap items-center gap-2" data-testid="user-preview">
              {tn('rbac.user.previewRoles', preview.roles)} · <ChannelsBadge channels={preview.channels} testId="preview-channels" /> · <ScopeBadge scope={preview.scope} testId="preview-scope" /> ·{' '}
              {tn('rbac.user.previewPerms', preview.permissions)}
            </span>
            <LossList name={u.name} lost={lost} narrows={narrows ? { from: u.dataScope, to: preview.scope } : null} />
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
        tone={danger ? 'danger' : undefined}
        title={t('rbac.user.saveRolesTitle', { name: u.name })}
        description={t('rbac.user.saveRolesBody')}
        confirmLabel={t('rbac.user.saveRoles')}
        minReason={REASON_MIN}
        missing={[...(selected.length === 0 ? [t('rbac.user.oneRole')] : []), ...(sensitiveKeys.length && !sensitiveOk ? [t('rbac.sensitive.missing')] : [])]}
        onClose={() => {
          setSaving(false);
          setSensitiveOk(false);
        }}
        onConfirm={async (reason) => {
          const res = await rbacApi.setUserRoles(u.id, { roleIds: selected, reason, version: u.version });
          setSaving(false);
          toast.success(t('rbac.user.rolesSaved', { name: u.name }), tn('rbac.confirm.revoked', res.revokedSessions));
          onSaved();
        }}
      >
        <SensitiveConfirm keys={sensitiveKeys} checked={sensitiveOk} onChange={setSensitiveOk} />
        <LossList name={u.name} lost={lost} narrows={narrows ? { from: u.dataScope, to: preview.scope } : null} />
      </ReasonDialog>
    </Panel>
  );
}

/** What the person loses with the new roles: a login channel (signed out there) and / or a narrower data scope. */
function LossList({ name, lost, narrows }: { name: string; lost: LoginChannel[]; narrows: { from: string; to: string } | null }) {
  if (!lost.length && !narrows) return null;
  return (
    <ul className="mt-2 space-y-1 text-[13px] text-red-800" data-testid="user-loses">
      {lost.map((c) => (
        <li key={c} className="flex gap-1.5" data-testid={`user-loses-${c}`}>
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />
          <span>{t(c === 'MOBILE' ? 'rbac.user.losesMobile' : 'rbac.user.losesWeb', { name, channel: channelLabel(c) })}</span>
        </li>
      ))}
      {narrows && (
        <li className="flex gap-1.5" data-testid="user-loses-scope">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />
          <span>{t('rbac.user.losesScope', { name, from: scopeLabel(narrows.from), to: scopeLabel(narrows.to) })}</span>
        </li>
      )}
    </ul>
  );
}

function PermissionList({ keys, catalogue }: { keys: string[]; catalogue: Awaited<ReturnType<typeof rbacApi.catalogue>> | undefined }) {
  const set = new Set(keys);
  if (!keys.length)
    return (
      <p className="text-ink-3" data-testid="user-permissions">
        {t('rbac.user.noPermissions')}
      </p>
    );
  const groups = catalogue
    ? catalogue.groups.map((g) => ({ label: pickLabel(g.labels, undefined, g.key), keys: g.permissions.filter((p) => set.has(p.key)).map((p) => p.key) })).filter((g) => g.keys.length)
    : [{ label: t('rbac.tab.permissions'), keys }];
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

function ReportsTo({ user: u, canEdit, block, onSaved }: { user: AdminUserDetail; canEdit: boolean; block: GrantBlock | null; onSaved: () => void }) {
  const initial: PickedUser | null = u.reportsTo ? { id: u.reportsTo.id, name: u.reportsTo.name } : null;
  const [value, setValue] = useState<PickedUser | null>(initial);
  const [saving, setSaving] = useState(false);
  const dirty = (value?.id ?? null) !== (u.reportsToUserId ?? null);
  return (
    <Panel title={t('rbac.user.reportsTo')} description={t('rbac.user.reportsToHint')}>
      <div className="flex flex-wrap items-end gap-2 px-5 py-4">
        {block && (
          <p className="w-full text-[13px] text-ink-3" data-testid="reports-to-blocked">
            {grantBlockText(block, 'user')}
          </p>
        )}
        <Field label={t('rbac.user.manager')} htmlFor="reports-to" hint={t('rbac.user.managerHint')} className="min-w-[240px] flex-1">
          <UserPicker id="reports-to" value={value} onChange={setValue} exclude={[u.id]} disabled={!canEdit} clearable clearLabel={t('rbac.user.noManager')} />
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
          await rbacApi.setReportsTo(u.id, { reportsToUserId: value?.id ?? null, reason, version: u.version });
          setSaving(false);
          invalidateRbacCache();
          toast.success(t('rbac.user.managerSaved'));
          onSaved();
        }}
      />
    </Panel>
  );
}

/* ---------------- policy ---------------- */
/**
 * What applies to a person below their own overrides: Default → Organization → their granting roles (the server's
 * merge without the user layer). Used for the "Inherits …" text of paths the person overrides.
 */
function useBelowUserPolicy(userId: string) {
  const fields = usePolicyFields();
  const org = useOrgPolicy();
  const roles = useRoles();
  const user = useAsync(() => rbacApi.user(userId), [userId]);
  const granting = useMemo(() => (user.data?.roles ?? []).filter((r) => roleGrants(r.status)), [user.data]);
  const overrides = useAsync(
    granting.length
      ? () =>
          Promise.all(
            granting.map((r) =>
              rbacApi
                .rolePolicy(r.id)
                .then((d) => d.policy)
                .catch(() => ({})),
            ),
          )
      : null,
    [granting.map((r) => r.id).join()],
  );
  return useMemo(() => {
    if (!org.data || !roles.data || !user.data || (granting.length && !overrides.data)) return null;
    const merged = mergePolicy(
      {
        defaults: defaultPolicy(fields),
        org: org.data.policy,
        roles: granting.map((r, i) => ({ key: r.key, policyPriority: roles.data!.find((x) => x.id === r.id)?.policyPriority ?? 0, policy: overrides.data?.[i] ?? {} })),
        user: null,
      },
      fields,
    );
    return { values: flattenPolicy(merged.effective), sources: merged.sources as Record<string, string> };
  }, [fields, org.data, roles.data, user.data, granting, overrides.data]);
}

export function UserPolicyPanel({ userId }: { userId: string }) {
  const perms = usePerms();
  const actor = useActor();
  const self = actor.userId === userId;
  const canEdit = perms.has('org.policy.manage') && !self;
  const eff = useAsync(() => rbacApi.effectivePolicy(userId), [userId]);
  const below = useBelowUserPolicy(userId);
  const roleNames = useRoleNames();
  const [nonce, setNonce] = useState(0);
  const layerOn = useOverrideLayer('USER');
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title={t('rbac.user.overrides')} description={t('rbac.user.overridesHint')}>
        <div className="px-5 py-2">
          {self && perms.has('org.policy.manage') ? (
            <p className="mb-3 text-[13px] text-ink-3" data-testid="self-override">
              {t('rbac.user.selfOverride')}
            </p>
          ) : (
            !canEdit && <ReadOnlyHint permission="org.policy.manage" />
          )}
          {layerOn === false ? (
            <LayerOffNotice layer="USER" canEdit={canEdit} load={() => rbacApi.userPolicy(userId)} save={(b) => rbacApi.putUserPolicy(userId, b)} onCleared={() => eff.reload()} />
          ) : (
            <PolicyEditor
              mode="override"
              subject="person"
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
                // The person's own override: what applies without it (organization / roles), not the platform default.
                if (below) return { value: below.values[path], source: below.sources[path] ?? 'DEFAULT' };
                if (!eff.data) return undefined;
                const src = eff.data.sources[path];
                if (!src || src === 'USER') return undefined;
                return { value: flattenPolicy(eff.data.effective)[path], source: src };
              }}
            />
          )}
        </div>
      </Panel>
      <EffectivePolicyView userId={userId} state={eff} roleNames={roleNames} />
    </div>
  );
}

/** Effective Policy Viewer (J.2 #5): resolved value of every setting and where it comes from. */
export function EffectivePolicyView({ userId, state, roleNames }: { userId: string; state?: AsyncState<EffectivePolicy>; roleNames?: Map<string, string> }) {
  const own = useAsync(state ? null : () => rbacApi.effectivePolicy(userId), [userId]);
  const fields = usePolicyFields();
  const text = usePolicyText();
  const eff = state ?? own;
  if (eff.error && !eff.data) return stateOf(eff.error) ?? <ErrorState error={eff.error} onRetry={eff.reload} />;
  if (!eff.data) return <LoadingState />;
  const flat = flattenPolicy(eff.data.effective);
  return (
    <Panel title={t('rbac.effective.title')} description={t('rbac.effective.hint')}>
      <div className="px-5 py-2" data-testid="effective-policy">
        {sectionsOf(fields).map((s) => (
          <section key={s} className="border-b border-line py-2 last:border-0">
            <h3 className="px-1 pb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{text.section(s)}</h3>
            {fields
              .filter((f) => f.section === s)
              .map((f) => (
                <div key={f.path} className="flex items-center gap-3 px-1 py-1 text-[13px]" data-testid={`effective-${f.path}`}>
                  <span className="min-w-0 flex-1 truncate text-ink-2">{text.field(f)}</span>
                  <span className="tabular shrink-0 font-medium">{text.value(f, flat[f.path])}</span>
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
  return (
    <EmptyState
      heading="h1"
      icon={UserRound}
      title={t('rbac.user.notFound')}
      description={t('rbac.user.notFoundBody')}
      action={
        <Link to="/org/users" className="text-[13px] font-medium text-brand-700 hover:underline">
          {t('rbac.user.backToUsers')}
        </Link>
      }
    />
  );
}
