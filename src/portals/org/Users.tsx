/**
 * Organization → users & licences (Org Admin; GET/POST /admin/users). Creating a user is checked server-side against
 * the plan: USER_LIMIT_EXCEEDED, HIERARCHY_LIMIT_EXCEEDED and QUOTA_EXCEEDED are shown with an upgrade hint.
 * Role choices come from GET /admin/roles (names; falls back to the role keys in use while the endpoint is missing).
 * At the licence limit the Add user action is disabled with an explanation. Phase 4: the list is data-scoped by the
 * server, filters by status and exports the users in scope as CSV (employee.record.view + report.export.run).
 */
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { UserPlus, Users as UsersIcon } from 'lucide-react';
import { newIdempotencyKey } from '@/api/http';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, Dialog, EmptyState, Field, FilterBar, Input, MultiSelect, PageHeader, Panel, SearchInput, Select, StatusBadge } from '@/components/ui';
import { usePerms } from '@/hooks';
import { orgAdminApi } from '@/features/platform/api';
import { codeLabel, isMissingEndpoint, platformErrorView } from '@/features/platform/errors';
import { NodePicker, useMinDate } from '@/features/hierarchy/dialogs';
import { activeLevelsOf, useHierarchyPerms, useLevels } from '@/features/hierarchy/hooks';
import { todayIso } from '@/features/hierarchy/engine';
import { REPORTING_TREE, type HNode } from '@/features/hierarchy/schemas';
import { adminUserCreateSchema, zodFieldErrors, type AdminUserCreateRequest } from '@/features/platform/schemas';
import { ErrorState, ExportButton, LoadingState, Pager, limitText, usePaged, useUrlPage, useUrlText } from '@/features/platform/ui';
import { rbacApi } from '@/features/rbac/api';
import { useActor, useRoleMatrix, useRoles } from '@/features/rbac/hooks';
import { roleGrantBlock } from '@/features/rbac/grants';

export interface RoleChoice {
  value: string;
  label: string;
}

/** D1: role choices from GET /admin/roles; before the backend serves it (404), the role keys already in use. */
export function roleChoices(roles: { key: string; name: string }[] | null, usedKeys: string[]): RoleChoice[] {
  if (roles) return roles.map((r) => ({ value: r.key, label: r.name }));
  return [...new Set(usedKeys)].sort().map((k) => ({ value: k, label: codeLabel('role', k) }));
}

/** True when every user licence is taken (unlimited = never). */
export function atLicenceLimit(item: { limit: number | null; used: number | null } | undefined): boolean {
  return Boolean(item && item.limit !== null && (item.used ?? 0) >= item.limit);
}

export default function OrgUsersPage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const [search, setSearch, q] = useUrlText('q');
  const [params, setParams] = useSearchParams();
  const status = ['ACTIVE', 'INACTIVE'].includes(params.get('status') ?? '') ? (params.get('status') as string) : '';
  const setStatus = (v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set('status', v);
    else next.delete('status');
    next.delete('page');
    setParams(next, { replace: true });
  };
  const [nonce, setNonce] = useState(0);
  const users = usePaged((page) => orgAdminApi.users({ search: q || undefined, status: status || undefined, page }), [q, status, nonce], useUrlPage());
  const ent = useAsync(() => orgAdminApi.entitlements(), [nonce]);
  // Phase 4: only roles that grant (ACTIVE / RECONFIRMATION_REQUIRED) can be given; a Phase 3 server sends no status.
  const roles = useAsync(
    () =>
      orgAdminApi
        .roles()
        .then((rows) => rows.filter((r) => !r.status || r.status === 'ACTIVE' || r.status === 'RECONFIRMATION_REQUIRED'))
        .catch((e) => (isMissingEndpoint(e) ? null : Promise.reject(e))),
    [],
  );
  const [creating, setCreating] = useState(false);
  const maxUsers = ent.data?.items.find((i) => i.key === 'max_users');
  const full = atLicenceLimit(maxUsers);
  // Phase 4 review: without role.record.manage only roles within the caller's permissions and data scope can be given
  // (403 otherwise) — those are not offered.
  const actor = useActor();
  const canSeeRoles = perms.has('role.record.view');
  const matrix = useRoleMatrix(canSeeRoles);
  const rbacRoles = useRoles(canSeeRoles);
  const { choices, notOffered } = useMemo(() => {
    const all = roleChoices(
      roles.data ?? null,
      (users.data?.rows ?? []).flatMap((u) => u.roleKeys),
    );
    const none = { scope: 0, right: 0 };
    if (!matrix.data || !rbacRoles.data) return { choices: all, notOffered: none };
    // Only roles the caller may give are offered, and the reasons are counted apart: a right the caller does not hold,
    // or a scope outside the caller's own (DATA_SCOPE_RULES §4).
    const out = { ...none };
    const offered = all.filter((c) => {
      const row = rbacRoles.data!.find((r) => r.key === c.value);
      const keys = matrix.data!.roles.find((r) => r.key === c.value)?.permissionKeys ?? [];
      const block = row ? roleGrantBlock(actor, { permissionKeys: keys, dataScope: row.dataScope, scopeMaxDepth: row.scopeMaxDepth }) : null;
      if (block?.reason === 'SCOPE_ESCALATION') out.scope++;
      else if (block) out.right++;
      return !block;
    });
    return { choices: offered, notOffered: out };
  }, [roles.data, users.data, matrix.data, rbacRoles.data, actor]);
  // W-H2: creating needs the create permission (viewing is not enough).
  const canCreate = perms.has('employee.record.create');
  const canExport = perms.has('employee.record.view') && perms.has('report.export.run');

  return (
    <>
      <PageHeader
        title={t('org.users.title')}
        icon={UsersIcon}
        description={t('org.users.description')}
        actions={
          canCreate || canExport ? (
            <>
              {canExport && (
                <ExportButton testId="users-export" fileName="users.csv" label={t('rbac.users.export')} onExport={() => rbacApi.exportUsers({ search: q || undefined, status: status || undefined })} />
              )}
              {canCreate && (
                <span title={full ? t('org.users.fullTip') : undefined} className="inline-flex">
                  <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)} disabled={full} aria-description={full ? t('org.users.fullTip') : undefined}>
                    {t('org.users.add')}
                  </Button>
                </span>
              )}
            </>
          ) : undefined
        }
      />
      {maxUsers && (
        <Callout tone={full ? 'warning' : 'info'} className="mb-4" title={full ? t('org.users.fullTitle') : undefined}>
          <span data-testid="licence-usage">{t('org.users.licences', { used: maxUsers.used ?? 0, limit: limitText(maxUsers.limit) })}</span>
          {full && (
            <span className="mt-1 block" data-testid="licence-full">
              {t('org.users.fullBody')}
            </span>
          )}
        </Callout>
      )}
      <Panel
        bodyClassName="p-0"
        footer={users.data ? <Pager page={users.page} pageSize={users.data.pageSize} total={users.data.total} hasMore={users.data.hasMore} onPage={users.setPage} className="p-0" /> : undefined}
      >
        <FilterBar className="border-b border-line px-4 py-3">
          <SearchInput value={search} onChange={setSearch} placeholder={t('org.users.search')} className="w-72" />
          <Select
            selectSize="sm"
            className="w-44"
            aria-label={t('rbac.users.status')}
            value={status}
            onChange={setStatus}
            options={[
              { value: '', label: t('rbac.users.allStatuses') },
              { value: 'ACTIVE', label: codeLabel('status', 'ACTIVE') },
              { value: 'INACTIVE', label: codeLabel('status', 'INACTIVE') },
            ]}
          />
        </FilterBar>
        {users.error ? (
          <ErrorState error={users.error} onRetry={users.reload} />
        ) : !users.data ? (
          <LoadingState />
        ) : users.data.rows.length === 0 ? (
          <EmptyState icon={UsersIcon} title={q ? t('org.users.noMatch') : t('org.users.none')} compact />
        ) : (
          <DataTable
            rows={users.data.rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/org/users/${r.id}`)}
            rowLabel={(r) => t('rbac.user.open', { name: r.name })}
            dense
            pageSize={100}
            columns={[
              { key: 'name', header: t('org.users.name'), cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
              { key: 'code', header: t('org.users.code'), cell: (r) => <span className="font-mono text-xs">{r.employeeCode}</span>, sortValue: (r) => r.employeeCode },
              { key: 'mobile', header: t('org.users.mobile'), cell: (r) => r.mobile, hideBelow: 'md' },
              {
                key: 'roles',
                header: t('org.users.roles'),
                cell: (r) =>
                  r.roleKeys.map((k) => (
                    <Badge key={k} tone="neutral" className="mr-1">
                      {codeLabel('role', k)}
                    </Badge>
                  )),
                sortable: false,
              },
              { key: 'level', header: t('org.users.level'), cell: (r) => (r.level ? `${codeLabel('p.tree', r.level.treeKey)} · ${r.level.levelOrder}` : '—'), sortable: false, hideBelow: 'lg' },
              { key: 'status', header: t('p.col.status'), cell: (r) => <StatusBadge status={r.status} /> },
              { key: 'login', header: t('org.users.lastLogin'), cell: (r) => fmtDateTime(r.lastLoginAt), hideBelow: 'lg' },
            ]}
          />
        )}
      </Panel>
      {creating && (
        <CreateUserDialog
          roles={choices}
          notOffered={notOffered}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setNonce((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

function CreateUserDialog({
  roles,
  notOffered = { scope: 0, right: 0 },
  onClose,
  onCreated,
}: {
  roles: RoleChoice[];
  notOffered?: { scope: number; right: number };
  onClose: () => void;
  onCreated: () => void;
}) {
  // Review L4: without back-dating a placement starts today at the earliest.
  const minFrom = useMinDate();
  const [f, setF] = useState({ employeeCode: '', name: '', mobile: '', email: '', roleKeys: [] as string[], node: null as HNode | null, from: todayIso() });
  // Phase 5 (§11): a new person is placed on a node of the reporting tree (optional; needs hierarchy.assignment.manage).
  const hperms = useHierarchyPerms();
  const levels = useLevels(hperms.assign ? REPORTING_TREE : null);
  const levelMap = useMemo(() => new Map(activeLevelsOf(levels.data).map((l) => [l.id, l])), [levels.data]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const body: AdminUserCreateRequest = {
    employeeCode: f.employeeCode.trim(),
    name: f.name.trim(),
    mobile: f.mobile.trim(),
    email: f.email.trim() || undefined,
    roleKeys: f.roleKeys,
    placement: f.node ? { nodeId: f.node.id, effectiveFrom: f.from && f.from !== todayIso() ? f.from : undefined } : undefined,
  };
  const parsed = adminUserCreateSchema.safeParse(body);
  const errs = parsed.success ? {} : zodFieldErrors(parsed.error);
  const show = (k: string) => (touched && errs[k] ? t(errs[k] as Parameters<typeof t>[0]) : null);
  const view = error ? platformErrorView(error) : null;

  const formRef = useRef<HTMLDivElement>(null);
  const submit = async () => {
    setTouched(true);
    if (!parsed.success) {
      // Focus the first invalid field once the errors render.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (busy) return;
    const payload = JSON.stringify(body);
    if (!attempt.current || attempt.current.payload !== payload) attempt.current = { payload, key: newIdempotencyKey() };
    setBusy(true);
    setError(null);
    try {
      const u = await orgAdminApi.createUser(parsed.data, attempt.current.key);
      toast.success(t('org.users.created', { name: u.name }));
      onCreated();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={t('org.users.add')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('org.users.create')}
          </Button>
        </>
      }
    >
      <div ref={formRef} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('org.users.name')} required error={show('name')}>
          <Input value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} />
        </Field>
        <Field label={t('org.users.code')} required error={show('employeeCode')}>
          <Input value={f.employeeCode} onChange={(e) => setF((x) => ({ ...x, employeeCode: e.target.value }))} />
        </Field>
        <Field label={t('org.users.mobile')} required hint={t('sa.wiz.mobileHint')} error={show('mobile')}>
          <Input value={f.mobile} inputMode="tel" onChange={(e) => setF((x) => ({ ...x, mobile: e.target.value }))} />
        </Field>
        <Field label={t('org.users.email')} hint={t('p.optional')} error={show('email')}>
          <Input type="email" value={f.email} onChange={(e) => setF((x) => ({ ...x, email: e.target.value }))} />
        </Field>
        <Field
          label={t('org.users.roles')}
          required
          error={show('roleKeys')}
          className="sm:col-span-2"
          hint={
            notOffered.scope + notOffered.right > 0 ? (
              <>
                {notOffered.scope > 0 && (
                  <span className="block" data-testid="roles-not-offered">
                    {tn('rbac.user.rolesNotOffered', notOffered.scope)}
                  </span>
                )}
                {notOffered.right > 0 && (
                  <span className="block" data-testid="roles-not-offered-right">
                    {tn('rbac.user.rolesNotOfferedRight', notOffered.right)}
                  </span>
                )}
              </>
            ) : undefined
          }
        >
          <MultiSelect value={f.roleKeys} onChange={(v) => setF((x) => ({ ...x, roleKeys: v }))} options={roles} placeholder={t('org.users.pickRoles')} />
        </Field>
        {hperms.assign && levels.data && (
          <div className="space-y-2 sm:col-span-2" data-testid="create-placement">
            <NodePicker
              treeKey={REPORTING_TREE}
              value={f.node}
              onChange={(n) => setF((x) => ({ ...x, node: n }))}
              label={t('h.create.placement')}
              hint={t('h.create.placementHint')}
              noneLabel={t('h.create.noPlacement')}
              onClear={() => setF((x) => ({ ...x, node: null }))}
              levels={levelMap}
            />
            {f.node && (
              <Field label={t('h.asg.from.label')} htmlFor="create-from" hint={t('h.asg.backdateHint')} className="max-w-xs">
                <Input id="create-from" type="date" value={f.from} min={minFrom} onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))} />
              </Field>
            )}
          </div>
        )}
      </div>
      {view && (
        <Callout tone="danger" className="mt-3" title={view.title}>
          <span data-testid="action-error" data-code={view.code}>
            {view.message}
          </span>
          {view.upgradeHint && <span className="mt-1 block text-xs">{t('org.users.upgradeHint')}</span>}
        </Callout>
      )}
    </Dialog>
  );
}
