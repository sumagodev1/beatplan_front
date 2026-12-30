/**
 * Super Admin → platform users and roles (PHASE3_CLOSEOUT_CONTRACT E1, J.2 #13): the platform team from
 * GET /platform/users (search, role and status filters and the page in the URL), roles from GET /platform/roles
 * (data), invite, change roles and disable / enable — every change with a reason (min 5). The server refuses to
 * disable you or remove your own SUPER_ADMIN role (SELF) and to disable or demote the last active Super Admin
 * (LAST_SUPER_ADMIN); the screen says so before sending and explains the server's answer.
 */
import { useMemo, useState } from 'react';
import { Ban, Check, KeyRound, ShieldCheck, UserCog, UserPlus, Users } from 'lucide-react';
import { platformAuth } from '@/auth';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDate, relativeTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Avatar, Badge, Callout, Checkbox, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, Panel, SearchInput, Select, StatusBadge } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, isMissingEndpoint } from '@/features/platform/errors';
import { CLOSEOUT_REASON_MIN, PLATFORM_USER_STATUSES, platformUserInviteSchema, zodFieldErrors, type PlatformRoleRow, type PlatformUserRow } from '@/features/platform/schemas';
import { platformUserChangeBlock } from '@/features/platform/rules';
import { Async, ErrorState, Pager, ReasonDialog, ReadOnlyNotice, WriteButton, useAttemptKey, useCanWritePlatform, useDialog, usePaged, useUrlFilters, useUrlPage, useUrlText } from '@/features/platform/ui';

const SUPER_ADMIN = 'SUPER_ADMIN';

/** Name of a role key from the server's role list (falls back to the key humanized). */
function roleName(roles: PlatformRoleRow[] | undefined, key: string) {
  return roles?.find((r) => r.key === key)?.name ?? codeLabel('p.platformRole', key);
}

export default function PlatformUsersPage() {
  const me = platformAuth.use((s) => s.user?.id ?? null);
  const canWrite = useCanWritePlatform();
  const { get, set, reset } = useUrlFilters();
  const [search, setSearch, q] = useUrlText('q');
  const role = get('role');
  const status = get('status');
  const roles = useAsync(() => platformApi.platformRoles(), []);
  const list = usePaged((page) => platformApi.platformUsers({ q: q || undefined, role: role || undefined, status: status || undefined, page }), [q, role, status], useUrlPage());
  // Active Super Admins across the whole team (not just this page) — for the "last Super Admin" explanation.
  const supers = useAsync(() => platformApi.platformUsers({ role: SUPER_ADMIN, status: 'ACTIVE', pageSize: 100 }), [list.data]);
  const activeSuperAdmins = supers.data?.total ?? 2;
  const invite = useDialog();
  const rolesFor = useDialog<PlatformUserRow>();
  const statusFor = useDialog<PlatformUserRow>();
  const reload = () => {
    list.reload();
    supers.reload();
  };
  const filtered = Boolean(q || role || status);

  return (
    <>
      <PageHeader
        title={t('sa.pu.title')}
        icon={Users}
        description={t('sa.pu.description')}
        actions={
          <WriteButton variant="primary" icon={UserPlus} onClick={() => invite.open(true)} disabled={!roles.data} data-testid="pu-invite">
            {t('sa.pu.invite')}
          </WriteButton>
        }
      />
      <ReadOnlyNotice />
      {isMissingEndpoint(list.error) ? (
        <ErrorState error={list.error} missingAsPending />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Panel
            className="xl:col-span-2"
            title={list.data ? tn('sa.pu.count', list.data.total) : t('sa.pu.team')}
            bodyClassName="p-0"
            actions={
              <FilterBar>
                <SearchInput value={search} onChange={setSearch} placeholder={t('sa.pu.search')} className="w-full sm:w-52" />
                <Select
                  selectSize="sm"
                  aria-label={t('sa.pu.role')}
                  value={role}
                  onChange={(v) => set('role', v)}
                  placeholder={t('sa.pu.anyRole')}
                  options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.name }))}
                  className="w-40"
                />
                <Select
                  selectSize="sm"
                  aria-label={t('p.col.status')}
                  value={status}
                  onChange={(v) => set('status', v)}
                  placeholder={t('sa.pu.anyStatus')}
                  options={PLATFORM_USER_STATUSES.map((s) => ({ value: s, label: codeLabel('p.puStatus', s) }))}
                  className="w-32"
                />
              </FilterBar>
            }
            footer={list.data ? <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} className="px-0 py-0" /> : undefined}
          >
            {list.error ? (
              <ErrorState error={list.error} onRetry={list.reload} />
            ) : (
              <DataTable<PlatformUserRow>
                rows={list.data?.rows ?? []}
                rowKey={(u) => u.id}
                pageSize={100}
                empty={
                  list.loading ? (
                    <EmptyState title={t('common.loading')} compact />
                  ) : filtered ? (
                    <EmptyState icon={Users} title={t('sa.pu.noMatch')} compact action={<button className="text-[13px] text-brand-700 underline" onClick={() => {
                      setSearch('');
                      reset();
                    }}>{t('p.clearFilters')}</button>} />
                  ) : (
                    <EmptyState icon={Users} title={t('sa.pu.empty')} compact />
                  )
                }
                columns={[
                  {
                    key: 'name',
                    header: t('sa.pu.member'),
                    sortable: false,
                    cell: (u) => (
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={u.name} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate font-medium">
                            {u.name} {u.id === me && <span className="text-xs font-normal text-ink-3">{t('sa.pu.you')}</span>}
                          </div>
                          <div className="truncate text-xs text-ink-3">{u.email}</div>
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: 'roles',
                    header: t('sa.pu.roles'),
                    sortable: false,
                    cell: (u) => (
                      <span className="flex flex-wrap gap-1" data-testid={`pu-roles-${u.email}`}>
                        {u.roles.map((r) => (
                          <Badge key={r} tone={r === SUPER_ADMIN ? 'violet' : 'neutral'}>
                            {roleName(roles.data, r)}
                          </Badge>
                        ))}
                      </span>
                    ),
                  },
                  { key: 'status', header: t('p.col.status'), sortable: false, cell: (u) => <span data-testid={`pu-status-${u.email}`}><StatusBadge status={u.status} label={codeLabel('p.puStatus', u.status)} /></span> },
                  { key: 'last', header: t('sa.pu.lastLogin'), sortable: false, hideBelow: 'md', cell: (u) => <span className="whitespace-nowrap text-ink-2">{u.lastLoginAt ? relativeTime(u.lastLoginAt) : t('sa.pu.never')}</span> },
                  { key: 'created', header: t('p.col.created'), sortable: false, hideBelow: 'lg', cell: (u) => fmtDate(u.createdAt) },
                  {
                    key: 'actions',
                    header: <span className="sr-only">{t('p.col.actions')}</span>,
                    sortable: false,
                    align: 'right',
                    cell: (u) => (
                      <span className="flex justify-end gap-1">
                        <WriteButton size="xs" icon={UserCog} onClick={() => rolesFor.open(u)} disabled={!roles.data} aria-label={t('sa.pu.changeRolesOf', { name: u.name })}>
                          {t('sa.pu.changeRoles')}
                        </WriteButton>
                        {u.status === 'ACTIVE' ? (
                          <WriteButton size="xs" variant="ghost" icon={Ban} onClick={() => statusFor.open(u)} aria-label={t('sa.pu.disableOf', { name: u.name })}>
                            {t('sa.pu.disable')}
                          </WriteButton>
                        ) : (
                          <WriteButton size="xs" variant="ghost" icon={Check} onClick={() => statusFor.open(u)} aria-label={t('sa.pu.enableOf', { name: u.name })}>
                            {t('sa.pu.enable')}
                          </WriteButton>
                        )}
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </Panel>
          <Panel title={t('sa.pu.rolesTitle')} description={t('sa.pu.rolesHint')} bodyClassName="p-0">
            <Async state={roles} missingAsPending isEmpty={(r) => r.length === 0} empty={<EmptyState icon={KeyRound} title={t('sa.pu.noRoles')} compact />}>
              {(rows) => (
                <ul className="divide-y divide-line" data-testid="pu-role-list">
                  {rows.map((r) => (
                    <li key={r.key} className="px-4 py-3 text-[13px]">
                      <div className="flex items-center gap-2">
                        <ShieldCheck size={14} className="text-brand-700" aria-hidden />
                        <span className="font-medium">{r.name}</span>
                        <code className="text-xs text-ink-3">{r.key}</code>
                      </div>
                      {r.description && <p className="mt-1 text-ink-2">{r.description}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </Async>
            {!canWrite && <p className="border-t border-line px-4 py-2 text-xs text-ink-3">{t('p.readOnly.tip')}</p>}
          </Panel>
        </div>
      )}

      {invite.isOpen && roles.data && <InviteDialog roles={roles.data} onClose={invite.close} onDone={reload} />}
      {rolesFor.item && roles.data && <RolesDialog user={rolesFor.item} roles={roles.data} meId={me} activeSuperAdmins={activeSuperAdmins} onClose={rolesFor.close} onDone={reload} />}
      {statusFor.item && <StatusDialog user={statusFor.item} meId={me} activeSuperAdmins={activeSuperAdmins} onClose={statusFor.close} onDone={reload} />}
    </>
  );
}

function RoleChecks({ roles, value, onChange, error }: { roles: PlatformRoleRow[]; value: string[]; onChange: (v: string[]) => void; error?: string | null }) {
  return (
    <fieldset className="space-y-2" data-testid="pu-role-checks" aria-invalid={error ? true : undefined} aria-describedby={error ? 'pu-roles-error' : undefined}>
      <legend className="mb-1 text-[13px] font-medium">
        {t('sa.pu.roles')} <span className="text-red-700">*</span>
      </legend>
      {roles.map((r) => (
        <Checkbox key={r.key} checked={value.includes(r.key)} onChange={(on) => onChange(on ? [...value, r.key] : value.filter((x) => x !== r.key))} label={r.name} description={r.description ?? undefined} />
      ))}
      {error && (
        <p id="pu-roles-error" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function InviteDialog({ roles, onClose, onDone }: { roles: PlatformRoleRow[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const attemptKey = useAttemptKey();
  const parsed = platformUserInviteSchema.safeParse({ name, email, roles: picked });
  const errors = parsed.success ? {} : zodFieldErrors(parsed.error);
  // A field shows its error once something was typed; empty required fields are listed when confirming (W-M5).
  const err = (k: 'name' | 'email', v: string) => (v.trim() && errors[k] ? t(errors[k] as 'v.name') : null);
  const missing = [errors.name ? t('sa.pu.name') : null, errors.email ? t('sa.pu.email') : null, errors.roles ? t('sa.pu.roles') : null].filter((x): x is string => Boolean(x));
  return (
    <ReasonDialog
      open
      title={t('sa.pu.inviteTitle')}
      description={t('sa.pu.inviteBody')}
      confirmLabel={t('sa.pu.sendInvite')}
      minReason={CLOSEOUT_REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (!parsed.success) return;
        const body = { ...parsed.data, reason };
        const res = await platformApi.invitePlatformUser(body, attemptKey('platformUser.invite', null, body));
        if (res.invitation.status === 'FAILED') toast.warning(t('sa.pu.invitedNoMail', { email: res.user.email }));
        else toast.success(t('sa.pu.invited', { email: res.user.email }));
        onClose();
        onDone();
      }}
    >
      <div className="space-y-3">
        <Field label={t('sa.pu.name')} required htmlFor="pu-name" error={err('name', name)}>
          <Input id="pu-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={err('name', name) ? true : undefined} autoComplete="off" />
        </Field>
        <Field label={t('sa.pu.email')} required htmlFor="pu-email" error={err('email', email)} hint={t('sa.pu.emailHint')}>
          <Input id="pu-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={err('email', email) ? true : undefined} autoComplete="off" />
        </Field>
        <RoleChecks roles={roles} value={picked} onChange={setPicked} error={null} />
      </div>
    </ReasonDialog>
  );
}

function BlockNote({ block }: { block: 'SELF' | 'LAST_SUPER_ADMIN' | null }) {
  if (!block) return null;
  return (
    <Callout tone="warning" className="mt-3" title={t('err.INVALID_TRANSITION.title')}>
      <span data-testid="pu-block" data-reason={block}>
        {t(block === 'SELF' ? 'err.INVALID_TRANSITION.SELF' : 'err.INVALID_TRANSITION.LAST_SUPER_ADMIN')}
      </span>
    </Callout>
  );
}

function RolesDialog({ user, roles, meId, activeSuperAdmins, onClose, onDone }: { user: PlatformUserRow; roles: PlatformRoleRow[]; meId: string | null; activeSuperAdmins: number; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = useState<string[]>(user.roles);
  const block = platformUserChangeBlock(user, { roles: picked }, { meId, activeSuperAdmins });
  const unchanged = useMemo(() => [...picked].sort().join() === [...user.roles].sort().join(), [picked, user.roles]);
  const missing = [...(picked.length ? [] : [t('sa.pu.roles')]), ...(unchanged ? [t('sa.pu.noChange')] : [])];
  return (
    <ReasonDialog
      open
      title={t('sa.pu.rolesOf', { name: user.name })}
      description={t('sa.pu.rolesBody')}
      confirmLabel={t('sa.pu.saveRoles')}
      minReason={CLOSEOUT_REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        await platformApi.updatePlatformUser(user.id, { roles: picked, reason });
        toast.success(t('sa.pu.rolesSaved', { name: user.name }));
        onClose();
        onDone();
      }}
    >
      <RoleChecks roles={roles} value={picked} onChange={setPicked} error={picked.length ? null : t('v.roles')} />
      <BlockNote block={block} />
    </ReasonDialog>
  );
}

function StatusDialog({ user, meId, activeSuperAdmins, onClose, onDone }: { user: PlatformUserRow; meId: string | null; activeSuperAdmins: number; onClose: () => void; onDone: () => void }) {
  const disabling = user.status === 'ACTIVE';
  const next = disabling ? 'DISABLED' : 'ACTIVE';
  const block = disabling ? platformUserChangeBlock(user, { status: 'DISABLED' }, { meId, activeSuperAdmins }) : null;
  return (
    <ReasonDialog
      open
      tone={disabling ? 'danger' : 'primary'}
      title={t(disabling ? 'sa.pu.disableTitle' : 'sa.pu.enableTitle', { name: user.name })}
      description={t(disabling ? 'sa.pu.disableBody' : 'sa.pu.enableBody')}
      confirmLabel={t(disabling ? 'sa.pu.disable' : 'sa.pu.enable')}
      minReason={CLOSEOUT_REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        await platformApi.updatePlatformUser(user.id, { status: next, reason });
        toast.success(t(disabling ? 'sa.pu.disabled' : 'sa.pu.enabled', { name: user.name }));
        onClose();
        onDone();
      }}
    >
      <BlockNote block={block} />
    </ReasonDialog>
  );
}
