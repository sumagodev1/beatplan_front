/**
 * Organization → Roles (J.2 #13, PHASE4_CONTRACT §3) on the API: status, data scope, calculated vs confirmed login
 * channel, permissions and users per role. New roles start blank or from one of the role templates (I.11); they stay
 * inactive until their login channel is confirmed in the role editor.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertTriangle, KeyRound, Layers3, Plus, ShieldCheck, Users } from 'lucide-react';
import { t, tn } from '@/i18n';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, DataTable, EmptyState, Field, Input, PageHeader, Panel, Radio, SearchInput, Select, StatCard, Textarea, type Column } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { pickLabel } from '@/features/platform/errors';
import { rbacApi } from '@/features/rbac/api';
import { DATA_SCOPES, ROLE_STATUSES, type DataScope, type RoleStatus } from '@/features/rbac/channel';
import { ROLE_KEY_RE, REASON_MIN, type RoleRow, type RoleTemplate } from '@/features/rbac/schemas';
import { ChannelBadge, DeniedState, RoleStatusBadge, ScopeBadge, roleStatusLabel, scopeHint, scopeLabel } from '@/features/rbac/ui';
import { refreshMyAuthorization } from '@/features/rbac/hooks';

const AWAITING: RoleStatus[] = ['PENDING_CHANNEL_CONFIRMATION', 'RECONFIRMATION_REQUIRED'];

/** `base`, or `base_2`, `base_3`… when an existing role already uses it. */
export function freeKey(base: string, existing: { key: string }[]): string {
  if (!base) return base;
  let k = base;
  for (let i = 2; existing.some((r) => r.key === k); i++) k = `${base.slice(0, 36)}_${i}`;
  return k;
}

export function suggestKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'R_$1')
    .slice(0, 40);
}

export default function RolesPage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const canManage = perms.has('role.record.manage');
  const roles = useAsync(() => rbacApi.roles(), []);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | RoleStatus>('');
  const [creating, setCreating] = useState(false);

  const rows = useMemo(
    () => (roles.data ?? []).filter((r) => (!status || r.status === status) && (!q || `${r.name} ${r.key} ${r.description ?? ''}`.toLowerCase().includes(q.toLowerCase()))),
    [roles.data, status, q],
  );
  const awaiting = (roles.data ?? []).filter((r) => AWAITING.includes(r.status));

  const cols: Column<RoleRow>[] = [
    {
      key: 'name',
      header: t('rbac.col.role'),
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{r.name}</span>
            {r.isSystem && <Badge tone="blue">{t('rbac.system')}</Badge>}
          </div>
          <div className="font-mono text-[11px] text-ink-3">{r.key}</div>
        </div>
      ),
    },
    { key: 'status', header: t('p.col.status'), sortValue: (r) => r.status, cell: (r) => <RoleStatusBadge status={r.status} /> },
    { key: 'scope', header: t('rbac.col.scope'), sortValue: (r) => r.dataScope, cell: (r) => <ScopeBadge scope={r.dataScope} depth={r.scopeMaxDepth} />, hideBelow: 'lg' },
    {
      key: 'channel',
      header: t('rbac.col.channel'),
      sortable: false,
      cell: (r) => (
        <div className="flex flex-col items-start gap-1" data-testid={`role-channel-${r.key}`}>
          <span className="flex items-center gap-1 text-[11px] text-ink-3">
            {t('rbac.confirmed')} <ChannelBadge channel={r.confirmedChannel} />
          </span>
          {r.calculatedChannel !== r.confirmedChannel && (
            <span className="flex items-center gap-1 text-[11px] text-amber-800">
              <AlertTriangle size={11} aria-hidden /> {t('rbac.calculated')} <ChannelBadge channel={r.calculatedChannel} />
            </span>
          )}
        </div>
      ),
    },
    { key: 'perms', header: t('rbac.col.permissions'), align: 'right', sortValue: (r) => r.permissionCount, cell: (r) => <span className="tabular">{r.permissionCount}</span>, hideBelow: 'lg' },
    { key: 'users', header: t('rbac.col.users'), align: 'right', sortValue: (r) => r.userCount, cell: (r) => <span className="tabular">{r.userCount}</span> },
  ];

  const body = () => {
    if (roles.error && !roles.data) {
      if (roles.error && (roles.error as { status?: number }).status === 403) return <DeniedState error={roles.error} />;
      return <ErrorState error={roles.error} onRetry={roles.reload} />;
    }
    if (!roles.data) return <LoadingState />;
    if (!roles.data.length) return <EmptyState icon={ShieldCheck} title={t('rbac.roles.none')} compact />;
    return (
      <DataTable
        rows={rows}
        columns={cols}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/org/roles/${r.id}`)}
        rowLabel={(r) => t('rbac.roles.open', { name: r.name })}
        rowClassName={(r) => (r.status === 'INACTIVE' ? 'opacity-70' : undefined)}
        emptyTitle={t('rbac.roles.noMatch')}
      />
    );
  };

  return (
    <>
      <PageHeader
        icon={ShieldCheck}
        title={t('rbac.roles.title')}
        description={t('rbac.roles.description')}
        actions={
          <>
            <Button icon={KeyRound} onClick={() => navigate('/org/permissions')}>
              {t('rbac.matrix.title')}
            </Button>
            {canManage && (
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="roles-new">
                {t('rbac.roles.new')}
              </Button>
            )}
          </>
        }
      />
      {awaiting.length > 0 && (
        <Callout tone="warning" className="mb-4" title={tn('rbac.roles.awaiting', awaiting.length)}>
          <span data-testid="roles-awaiting">{t('rbac.roles.awaitingBody', { names: awaiting.map((r) => r.name).join(', ') })}</span>
        </Callout>
      )}
      {roles.data && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label={t('rbac.stat.active')}
            hint={t('rbac.stat.activeHint')}
            value={`${roles.data.filter((r) => r.status === 'ACTIVE' || r.status === 'RECONFIRMATION_REQUIRED').length} / ${roles.data.length}`}
            icon={ShieldCheck}
          />
          <StatCard label={t('rbac.stat.awaiting')} value={awaiting.length} icon={AlertTriangle} />
          <StatCard label={t('rbac.stat.custom')} value={roles.data.filter((r) => !r.isSystem).length} icon={Layers3} />
          <StatCard label={t('rbac.stat.assigned')} value={roles.data.reduce((n, r) => n + r.userCount, 0)} icon={Users} hint={t('rbac.stat.assignedHint')} />
        </div>
      )}
      <Panel
        title={t('rbac.roles.all')}
        bodyClassName="p-0"
        actions={
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t('rbac.roles.search')} className="w-full sm:w-56" />
            <Select
              selectSize="sm"
              aria-label={t('p.col.status')}
              value={status}
              onChange={(v) => setStatus(v as RoleStatus | '')}
              placeholder={t('rbac.allStatuses')}
              options={ROLE_STATUSES.map((s) => ({ value: s, label: roleStatusLabel(s) }))}
              className="w-56"
            />
          </>
        }
      >
        {body()}
      </Panel>
      {creating && (
        <CreateRoleDialog
          existing={roles.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            refreshMyAuthorization();
            navigate(`/org/roles/${id}`);
          }}
        />
      )}
    </>
  );
}

/** New role: blank (key, name, scope) or from a template (I.11); the result is DRAFT or PENDING_CHANNEL_CONFIRMATION. */
export function CreateRoleDialog({ existing, onClose, onCreated }: { existing: RoleRow[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [mode, setMode] = useState<'blank' | 'template'>('template');
  const templates = useAsync(() => rbacApi.templates(), []);
  const [templateKey, setTemplateKey] = useState('');
  const [templateTouched, setTemplateTouched] = useState(false);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState<DataScope>('OWN');
  const tpl: RoleTemplate | undefined = templates.data?.find((x) => x.key === templateKey);
  // From a template the server's default key is the template key (409 DUPLICATE when taken): suggest a free one.
  const suggested = mode === 'template' && tpl && !name.trim() ? freeKey(tpl.key, existing) : freeKey(suggestKey(name), existing);
  const effectiveKey = keyTouched ? key : suggested;
  const keyTaken = existing.some((r) => r.key === effectiveKey);
  const keyOk = ROLE_KEY_RE.test(effectiveKey) && !keyTaken;
  const missing = [
    ...(mode === 'template' && !tpl ? [t('rbac.create.template')] : []),
    ...(mode === 'blank' && name.trim().length < 2 ? [t('rbac.create.name')] : []),
    ...((mode === 'blank' || tpl || keyTouched) && !keyOk ? [t('rbac.create.key')] : []),
  ];
  return (
    <ReasonDialog
      open
      title={t('rbac.create.title')}
      confirmLabel={t('rbac.create.submit')}
      minReason={REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const res =
          mode === 'template'
            ? await rbacApi.createFromTemplate({ templateKey, ...(name.trim() ? { name: name.trim() } : {}), key: effectiveKey, reason })
            : await rbacApi.createRole({ key: effectiveKey, name: name.trim(), description: description.trim() || undefined, dataScope: scope, permissionKeys: [], reason });
        toast.success(t('rbac.create.done', { name: res.name }), res.status === 'DRAFT' ? t('rbac.create.doneDraft') : t('rbac.create.donePending'));
        onCreated(res.id);
      }}
    >
      <fieldset className="mb-3" data-testid="role-create-start">
        <legend className="mb-1.5 text-[13px] font-medium">{t('rbac.create.start')}</legend>
        <div className="flex flex-col gap-2">
          <Radio name="role-start" checked={mode === 'template'} onChange={() => setMode('template')} label={t('rbac.create.fromTemplate')} description={t('rbac.create.fromTemplateHint')} />
          <Radio name="role-start" checked={mode === 'blank'} onChange={() => setMode('blank')} label={t('rbac.create.blank')} description={t('rbac.create.blankHint')} />
        </div>
      </fieldset>
      {mode === 'template' && (
        <Field label={t('rbac.create.template')} required htmlFor="role-template">
          {templates.error ? (
            <ErrorState error={templates.error} compact onRetry={templates.reload} />
          ) : (
            <Select
              id="role-template"
              value={templateKey}
              onChange={(v) => {
                setTemplateKey(v);
                setTemplateTouched(true);
              }}
              onBlur={() => setTemplateTouched(true)}
              placeholder={templates.data ? t('rbac.create.pickTemplate') : t('common.loading')}
              options={(templates.data ?? []).map((x) => ({ value: x.key, label: pickLabel(x.labels, undefined, x.key) }))}
              invalid={templateTouched && missing.includes(t('rbac.create.template'))}
            />
          )}
        </Field>
      )}
      {tpl && (
        <div className="mt-2 rounded-xl border border-line bg-slate-50 px-3 py-2 text-[13px]" data-testid="template-summary">
          <p className="text-ink-2">{pickLabel(tpl.descriptionLabels, undefined, '')}</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-ink-3">
            {t('rbac.create.templateHas', { n: tpl.permissionKeys.length })} · <ScopeBadge scope={tpl.dataScope as DataScope} depth={tpl.scopeMaxDepth} /> · {t('rbac.calculated')}{' '}
            <ChannelBadge channel={tpl.calculatedChannel} />
          </p>
        </div>
      )}
      <Field className="mt-3" label={mode === 'template' ? t('rbac.create.nameOptional') : t('rbac.create.name')} required={mode === 'blank'} htmlFor="role-name">
        <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      <Field
        className="mt-3"
        label={t('rbac.create.key')}
        htmlFor="role-key"
        hint={t('rbac.create.keyHint')}
        error={(mode === 'blank' || name || keyTouched) && effectiveKey && !keyOk ? (keyTaken ? t('rbac.create.keyTaken') : t('rbac.create.keyInvalid')) : null}
      >
        <Input
          id="role-key"
          className="font-mono"
          value={effectiveKey}
          onChange={(e) => {
            setKeyTouched(true);
            setKey(e.target.value.toUpperCase());
          }}
          maxLength={40}
        />
      </Field>
      {mode === 'blank' && (
        <>
          <Field className="mt-3" label={t('rbac.col.scope')} htmlFor="role-scope" hint={scopeHint(scope)}>
            <Select id="role-scope" value={scope} onChange={(v) => setScope(v as DataScope)} options={DATA_SCOPES.map((s) => ({ value: s, label: scopeLabel(s) }))} />
          </Field>
          <Field className="mt-3" label={t('rbac.create.description')} htmlFor="role-desc">
            <Textarea id="role-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={500} />
          </Field>
        </>
      )}
    </ReasonDialog>
  );
}
