/**
 * Organization → users & licences (Org Admin; GET/POST /admin/users). Creating a user is checked server-side against
 * the plan: USER_LIMIT_EXCEEDED, HIERARCHY_LIMIT_EXCEEDED and QUOTA_EXCEEDED are shown with an upgrade hint.
 * Role choices come from the role keys the organization already uses (no client-side role list).
 */
import { useMemo, useRef, useState } from 'react';
import { UserPlus, Users as UsersIcon } from 'lucide-react';
import { newIdempotencyKey } from '@/api/http';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, Dialog, EmptyState, Field, FilterBar, Input, MultiSelect, NumberInput, PageHeader, Panel, SearchInput, Select, StatusBadge } from '@/components/ui';
import { usePerms } from '@/hooks';
import { orgAdminApi } from '@/features/platform/api';
import { codeLabel, platformErrorView } from '@/features/platform/errors';
import { TREE_KEYS, adminUserCreateSchema, zodFieldErrors, type AdminUserCreateRequest } from '@/features/platform/schemas';
import { ErrorState, LoadingState, Pager, limitText, useDebounced, usePaged } from '@/features/platform/ui';

export default function OrgUsersPage() {
  const perms = usePerms();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [nonce, setNonce] = useState(0);
  const users = usePaged((page) => orgAdminApi.users({ search: q || undefined, page }), [q, nonce]);
  const ent = useAsync(() => orgAdminApi.entitlements(), [nonce]);
  const [creating, setCreating] = useState(false);
  const maxUsers = ent.data?.items.find((i) => i.key === 'max_users');
  const roleKeys = useMemo(() => [...new Set((users.data?.rows ?? []).flatMap((u) => u.roleKeys))].sort(), [users.data]);
  const canCreate = perms.has('employee.record.create') || perms.has('employee.record.view');

  return (
    <>
      <PageHeader
        title={t('org.users.title')}
        icon={UsersIcon}
        description={t('org.users.description')}
        actions={
          canCreate ? (
            <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>
              {t('org.users.add')}
            </Button>
          ) : undefined
        }
      />
      {maxUsers && (
        <Callout tone={maxUsers.limit !== null && (maxUsers.used ?? 0) >= maxUsers.limit ? 'warning' : 'info'} className="mb-4">
          <span data-testid="licence-usage">{t('org.users.licences', { used: maxUsers.used ?? 0, limit: limitText(maxUsers.limit) })}</span>
        </Callout>
      )}
      <Panel bodyClassName="p-0" footer={users.data ? <Pager page={users.page} pageSize={users.data.pageSize} total={users.data.total} hasMore={users.data.hasMore} onPage={users.setPage} className="p-0" /> : undefined}>
        <FilterBar className="border-b border-line px-4 py-3">
          <SearchInput value={search} onChange={setSearch} placeholder={t('org.users.search')} className="w-72" />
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
            dense
            pageSize={100}
            columns={[
              { key: 'name', header: t('org.users.name'), cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
              { key: 'code', header: t('org.users.code'), cell: (r) => <span className="font-mono text-xs">{r.employeeCode}</span>, sortValue: (r) => r.employeeCode },
              { key: 'mobile', header: t('org.users.mobile'), cell: (r) => r.mobile, hideBelow: 'md' },
              { key: 'roles', header: t('org.users.roles'), cell: (r) => r.roleKeys.map((k) => <Badge key={k} tone="neutral" className="mr-1">{codeLabel('role', k)}</Badge>), sortable: false },
              { key: 'level', header: t('org.users.level'), cell: (r) => (r.level ? `${codeLabel('p.tree', r.level.treeKey)} · ${r.level.levelOrder}` : '—'), sortable: false, hideBelow: 'lg' },
              { key: 'status', header: t('p.col.status'), cell: (r) => <StatusBadge status={r.status} /> },
              { key: 'login', header: t('org.users.lastLogin'), cell: (r) => fmtDateTime(r.lastLoginAt), hideBelow: 'lg' },
            ]}
          />
        )}
      </Panel>
      {creating && (
        <CreateUserDialog
          roleKeys={roleKeys}
          maxLevels={ent.data?.items.find((i) => i.key === 'max_hierarchy_levels')?.limit ?? null}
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

function CreateUserDialog({ roleKeys, maxLevels, onClose, onCreated }: { roleKeys: string[]; maxLevels: number | null; onClose: () => void; onCreated: () => void }) {
  const [f, setF] = useState({ employeeCode: '', name: '', mobile: '', email: '', roleKeys: [] as string[], treeKey: '' as '' | (typeof TREE_KEYS)[number], levelOrder: null as number | null });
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
    level: f.treeKey && f.levelOrder ? { treeKey: f.treeKey, levelOrder: f.levelOrder } : undefined,
  };
  const parsed = adminUserCreateSchema.safeParse(body);
  const errs = parsed.success ? {} : zodFieldErrors(parsed.error);
  const show = (k: string) => (touched && errs[k] ? t(errs[k] as Parameters<typeof t>[0]) : null);
  const view = error ? platformErrorView(error) : null;

  const submit = async () => {
    setTouched(true);
    if (!parsed.success || busy) return;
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
        <Field label={t('org.users.roles')} required error={show('roleKeys')} className="sm:col-span-2">
          <MultiSelect value={f.roleKeys} onChange={(v) => setF((x) => ({ ...x, roleKeys: v }))} options={roleKeys.map((k) => ({ value: k, label: codeLabel('role', k) }))} placeholder={t('org.users.pickRoles')} />
        </Field>
        <Field label={t('org.users.tree')} hint={t('p.optional')}>
          <Select value={f.treeKey} onChange={(v) => setF((x) => ({ ...x, treeKey: v as typeof f.treeKey }))} placeholder={t('org.users.noLevel')} options={TREE_KEYS.map((k) => ({ value: k, label: codeLabel('p.tree', k) }))} />
        </Field>
        <Field label={t('org.users.level')} hint={maxLevels !== null ? t('org.users.levelHint', { max: maxLevels }) : undefined}>
          <NumberInput value={f.levelOrder} min={1} max={50} disabled={!f.treeKey} onChange={(v) => setF((x) => ({ ...x, levelOrder: v }))} />
        </Field>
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
