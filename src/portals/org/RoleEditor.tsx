/**
 * Organization → Role editor (J.2 #14, BUILD_GUIDE F.6, PHASE4_CONTRACT §3): permission matrix grouped by the
 * server catalogue (permissions of modules the plan does not include cannot be selected, and say why), data scope,
 * the *live* calculated login channel while editing, save with a reason, the "Confirm channel" step (with what it
 * changes, including the sessions that will be signed out), the RECONFIRMATION_REQUIRED banner, history, clone,
 * deactivate with reassignment, activate, delete rules and the role's policy overrides.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { AlertTriangle, ArrowRight, CheckCircle2, Copy, History, KeyRound, Power, RotateCcw, Save, ShieldCheck, SlidersHorizontal, Trash2, UserCog } from 'lucide-react';
import { hasMessage, t, tn } from '@/i18n';
import { humanize } from '@/lib/format';
import { fmtDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, EmptyState, Field, Input, NumberInput, PageHeader, Panel, Radio, SearchInput, Select, Tabs, Textarea } from '@/components/ui';
import { ErrorState, LoadingState, Pager, ReasonDialog } from '@/features/platform/ui';
import { isApiError, isNotFound, pickLabel } from '@/features/platform/errors';
import { rbacApi } from '@/features/rbac/api';
import { channelDelta, channelOf, DATA_SCOPES, needsConfirmation, roleGrants, type DataScope, type RoleChannel } from '@/features/rbac/channel';
import { useCatalogue, useCatalogueMap, refreshMyAuthorization } from '@/features/rbac/hooks';
import { REASON_MIN, type Catalogue, type RoleDetail, type RoleRow } from '@/features/rbac/schemas';
import { ChannelBadge, DeniedState, ReadOnlyHint, RoleStatusBadge, ScopeBadge, channelLabel, permissionName, roleStatusLabel, scopeHint, scopeLabel } from '@/features/rbac/ui';
import { PolicyEditor } from '@/features/rbac/PolicyEditor';
import { flattenPolicy } from '@/features/rbac/policy';
import { suggestKey } from './Roles';

const TABS = ['permissions', 'details', 'policy', 'history'] as const;
type Tab = (typeof TABS)[number];

export default function RoleEditorPage() {
  const { roleId = '' } = useParams();
  const perms = usePerms();
  const canManage = perms.has('role.record.manage');
  const canPolicy = perms.has('org.policy.manage');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'permissions';
  const role = useAsync(() => rbacApi.role(roleId), [roleId]);
  const catalogue = useCatalogue();
  const [dialog, setDialog] = useState<null | 'confirm' | 'clone' | 'deactivate' | 'activate' | 'delete'>(null);
  const r = role.data;

  if (role.error && !r) {
    if (isNotFound(role.error)) return <EmptyState heading="h1" icon={ShieldCheck} title={t('rbac.editor.notFound')} action={<Button onClick={() => navigate('/org/roles')}>{t('rbac.backToRoles')}</Button>} />;
    if ((role.error as { status?: number }).status === 403) return <DeniedState error={role.error} />;
    return <ErrorState error={role.error} onRetry={role.reload} />;
  }
  if (!r) return <LoadingState />;

  const setTab = (k: Tab) => {
    const next = new URLSearchParams(params);
    next.set('tab', k);
    setParams(next, { replace: true });
  };
  const after = (fresh: RoleDetail) => {
    role.reload();
    refreshMyAuthorization();
    void fresh;
  };
  const canDelete = !r.isSystem && r.userCount === 0 && r.confirmedChannel === null;

  return (
    <>
      <PageHeader
        icon={ShieldCheck}
        breadcrumbs={[{ label: t('rbac.roles.title'), to: '/org/roles' }, { label: r.name }]}
        title={r.name}
        badge={
          <span className="flex flex-wrap items-center gap-1.5">
            <RoleStatusBadge status={r.status} />
            {r.isSystem && <Badge tone="blue">{t('rbac.system')}</Badge>}
          </span>
        }
        description={
          <span>
            <span className="font-mono text-xs">{r.key}</span>
            {r.description ? ` · ${r.description}` : ''}
          </span>
        }
        actions={
          canManage && (
            <>
              <Button icon={Copy} onClick={() => setDialog('clone')}>
                {t('rbac.clone')}
              </Button>
              {r.status === 'INACTIVE' ? (
                <Button icon={RotateCcw} onClick={() => setDialog('activate')}>
                  {t('rbac.activate')}
                </Button>
              ) : (
                !r.isSystem && (
                  <Button icon={Power} variant="danger" onClick={() => setDialog('deactivate')}>
                    {t('rbac.deactivate')}
                  </Button>
                )
              )}
              {canDelete && (
                <Button icon={Trash2} variant="ghost" onClick={() => setDialog('delete')}>
                  {t('rbac.delete')}
                </Button>
              )}
            </>
          )
        }
      />
      <StatusBanner role={r} canManage={canManage} onConfirm={() => setDialog('confirm')} />
      <ChannelSummary role={r} />
      <Tabs<Tab>
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'permissions', label: t('rbac.tab.permissions'), icon: KeyRound, count: r.permissionKeys.length },
          { key: 'details', label: t('rbac.tab.details'), icon: UserCog },
          { key: 'policy', label: t('rbac.tab.policy'), icon: SlidersHorizontal },
          { key: 'history', label: t('rbac.tab.history'), icon: History },
        ]}
      />
      {tab === 'permissions' &&
        (catalogue.error && !catalogue.data ? (
          <ErrorState error={catalogue.error} onRetry={catalogue.reload} />
        ) : !catalogue.data ? (
          <LoadingState />
        ) : (
          <PermissionMatrix key={`${r.id}:${r.version}`} role={r} catalogue={catalogue.data} canManage={canManage} onSaved={after} />
        ))}
      {tab === 'details' && <DetailsForm key={`${r.id}:${r.version}`} role={r} canManage={canManage} onSaved={after} />}
      {tab === 'policy' && <RolePolicy role={r} canEdit={canPolicy} />}
      {tab === 'history' && <RoleHistory roleId={r.id} version={r.version} />}

      {dialog === 'confirm' && <ConfirmChannelDialog role={r} onClose={() => setDialog(null)} onDone={after} onStale={() => role.reload()} />}
      {dialog === 'clone' && (
        <CloneDialog
          role={r}
          onClose={() => setDialog(null)}
          onDone={(id) => {
            setDialog(null);
            navigate(`/org/roles/${id}`);
          }}
        />
      )}
      {dialog === 'deactivate' && <DeactivateDialog role={r} onClose={() => setDialog(null)} onDone={after} />}
      {dialog === 'activate' && (
        <ReasonDialog
          open
          title={t('rbac.activate.title', { name: r.name })}
          description={r.confirmedChannel === r.calculatedChannel ? t('rbac.activate.body') : t('rbac.activate.bodyPending')}
          confirmLabel={t('rbac.activate')}
          minReason={REASON_MIN}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const res = await rbacApi.activateRole(r.id, { reason, version: r.version });
            setDialog(null);
            toast.success(t('rbac.activate.done', { name: r.name }), roleStatusLabel(res.status));
            after(res);
          }}
        />
      )}
      {dialog === 'delete' && (
        <ReasonDialog
          open
          tone="danger"
          title={t('rbac.delete.title', { name: r.name })}
          description={t('rbac.delete.body')}
          confirmLabel={t('rbac.delete')}
          minReason={REASON_MIN}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await rbacApi.deleteRole(r.id, { reason, version: r.version });
            toast.success(t('rbac.delete.done', { name: r.name }));
            navigate('/org/roles');
          }}
        />
      )}
    </>
  );
}

/* ---------------- banners ---------------- */
function StatusBanner({ role: r, canManage, onConfirm }: { role: RoleDetail; canManage: boolean; onConfirm: () => void }) {
  const action =
    canManage && needsConfirmation(r) ? (
      <Button size="sm" variant="primary" icon={CheckCircle2} onClick={onConfirm}>
        {t('rbac.confirm.button')}
      </Button>
    ) : undefined;
  switch (r.status) {
    case 'RECONFIRMATION_REQUIRED':
      return (
        <Callout tone="warning" className="mb-4" title={t('rbac.banner.reconfirm.title')} action={action}>
          <span data-testid="banner-reconfirm">{t('rbac.banner.reconfirm.body', { from: channelLabel(r.confirmedChannel), to: channelLabel(r.calculatedChannel) })}</span>
        </Callout>
      );
    case 'PENDING_CHANNEL_CONFIRMATION':
      return (
        <Callout tone="info" className="mb-4" title={t('rbac.banner.pending.title')} action={action}>
          <span data-testid="banner-pending">{t('rbac.banner.pending.body', { channel: channelLabel(r.calculatedChannel) })}</span>
        </Callout>
      );
    case 'DRAFT':
      return (
        <Callout tone="neutral" className="mb-4" title={t('rbac.banner.draft.title')}>
          <span data-testid="banner-draft">{t('rbac.banner.draft.body')}</span>
        </Callout>
      );
    case 'INACTIVE':
      return (
        <Callout tone="neutral" className="mb-4" title={t('rbac.banner.inactive.title')}>
          {t('rbac.banner.inactive.body')}
        </Callout>
      );
    default:
      return null;
  }
}

function ChannelSummary({ role: r }: { role: RoleDetail }) {
  // confirmedBy is a user id (null for the seeded system roles); resolve the name when the viewer may see the user.
  const who = useAsync(r.confirmedBy ? () => rbacApi.user(r.confirmedBy!).then((u) => u.name).catch(() => null) : null, [r.confirmedBy]);
  const confirmer = who.data ?? null;
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      <Panel>
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{t('rbac.calculatedChannel')}</div>
          <div className="mt-1">
            <ChannelBadge channel={r.calculatedChannel} testId="calculated-channel" />
          </div>
          <p className="mt-1 text-xs text-ink-3">{t('rbac.calculatedHint')}</p>
        </div>
      </Panel>
      <Panel>
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{t('rbac.confirmedChannel')}</div>
          <div className="mt-1">
            <ChannelBadge channel={r.confirmedChannel} testId="confirmed-channel" />
          </div>
          <p className="mt-1 text-xs text-ink-3" data-testid="confirmed-at">
            {r.confirmedAt ? (confirmer ? t('rbac.confirmedBy', { at: fmtDateTime(r.confirmedAt), by: confirmer }) : t('rbac.confirmedAt', { at: fmtDateTime(r.confirmedAt) })) : t('rbac.neverConfirmed')}
          </p>
        </div>
      </Panel>
      <Panel>
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{t('rbac.col.scope')}</div>
          <div className="mt-1">
            <ScopeBadge scope={r.dataScope} />
          </div>
          <p className="mt-1 text-xs text-ink-3">{tn('rbac.heldBy', r.userCount)}</p>
        </div>
      </Panel>
    </div>
  );
}

/* ---------------- permission matrix ---------------- */
function PermissionMatrix({ role: r, catalogue, canManage, onSaved }: { role: RoleDetail; catalogue: Catalogue; canManage: boolean; onSaved: (r: RoleDetail) => void }) {
  const byKey = useCatalogueMap(catalogue);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(r.permissionKeys));
  const [q, setQ] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [saving, setSaving] = useState(false);
  const original = useMemo(() => new Set(r.permissionKeys), [r.permissionKeys]);
  const added = [...selected].filter((k) => !original.has(k));
  const removed = [...original].filter((k) => !selected.has(k));
  const dirty = added.length + removed.length > 0;
  const live: RoleChannel = channelOf([...selected].map((k) => byKey.get(k)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  const willReconfirm = dirty && r.confirmedChannel !== null && live !== r.confirmedChannel && roleGrants(r.status);
  // An ACTIVE (or reconfirm-pending) role needs at least one permission: the server answers 400 — deactivate instead.
  const emptiesActive = dirty && selected.size === 0 && roleGrants(r.status);
  const toggle = (k: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });
  const ql = q.trim().toLowerCase();
  const groups = catalogue.groups
    .map((g) => ({ ...g, permissions: g.permissions.filter((p) => (!ql || `${pickLabel(p.labels)} ${p.key}`.toLowerCase().includes(ql)) && (!onlySelected || selected.has(p.key))) }))
    .filter((g) => g.permissions.length);

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Panel
        title={t('rbac.matrix.permissions')}
        description={t('rbac.matrix.permissionsHint')}
        actions={
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t('rbac.matrix.search')} className="w-full sm:w-56" />
            <Checkbox checked={onlySelected} onChange={setOnlySelected} label={t('rbac.matrix.onlySelected')} />
          </>
        }
      >
        <div className="px-5 py-3">
          {!canManage && <ReadOnlyHint permission="role.record.manage" />}
          {groups.length === 0 && <EmptyState title={t('rbac.matrix.noMatch')} compact />}
          {groups.map((g) => {
            const selectable = g.permissions.filter((p) => p.selectable);
            const all = selectable.length > 0 && selectable.every((p) => selected.has(p.key));
            const some = selectable.some((p) => selected.has(p.key));
            const groupLabel = pickLabel(g.labels, undefined, g.key);
            return (
              <fieldset key={g.key} className="mb-4 rounded-xl border border-line" data-testid={`perm-group-${g.key}`}>
                <legend className="sr-only">{groupLabel}</legend>
                <div className="flex items-center justify-between gap-2 border-b border-line bg-slate-50 px-3 py-2">
                  <Checkbox
                    checked={all}
                    indeterminate={some && !all}
                    disabled={!canManage || selectable.length === 0}
                    onChange={(on) => setSelected((s) => {
                      const n = new Set(s);
                      for (const p of selectable) {
                        if (on) n.add(p.key);
                        else n.delete(p.key);
                      }
                      return n;
                    })}
                    label={<span className="font-semibold">{groupLabel}</span>}
                  />
                  <span className="text-xs text-ink-3 tabular">{g.permissions.filter((p) => selected.has(p.key)).length} / {g.permissions.length}</span>
                </div>
                <ul className="divide-y divide-line/70">
                  {g.permissions.map((p) => {
                    const label = pickLabel(p.labels, undefined, p.key);
                    const on = selected.has(p.key);
                    return (
                      <li key={p.key} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2', !p.selectable && 'bg-slate-50/60')} data-testid={`perm-${p.key}`}>
                        <Checkbox
                          className="min-w-0 flex-1"
                          checked={on}
                          disabled={!canManage || (!p.selectable && !on)}
                          onChange={(v) => toggle(p.key, v)}
                          label={
                            <span className="flex flex-wrap items-center gap-1.5">
                              {label}
                              {p.sensitive && <Badge tone="red">{t('rbac.sensitive')}</Badge>}
                            </span>
                          }
                          description={
                            <span>
                              <span className="font-mono">{p.key}</span>
                              {!p.selectable && <span className="ml-1.5 text-amber-800" data-testid="perm-unavailable">· {t('rbac.matrix.moduleOff')}</span>}
                            </span>
                          }
                        />
                        <ChannelBadge channel={p.channel === 'PLATFORM' ? 'WEB' : p.channel} />
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
        </div>
      </Panel>
      <aside className="xl:sticky xl:top-4 xl:self-start">
        <Panel title={t('rbac.matrix.summary')}>
          <div className="space-y-3 px-4 py-3 text-[13px]">
            <div>
              <div className="text-ink-3">{t('rbac.matrix.liveChannel')}</div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5" aria-live="polite">
                <ChannelBadge channel={live} testId="live-channel" />
                {r.confirmedChannel !== null && live !== r.confirmedChannel && (
                  <span className="text-xs text-amber-800">{t('rbac.matrix.differs', { channel: channelLabel(r.confirmedChannel) })}</span>
                )}
              </div>
              <p className="mt-1 text-xs text-ink-3">{t('rbac.matrix.liveHint')}</p>
            </div>
            <div className="tabular text-ink-2" data-testid="perm-diff">
              {t('rbac.matrix.diff', { n: selected.size, added: added.length, removed: removed.length })}
            </div>
            {willReconfirm && (
              <Callout tone="warning" title={t('rbac.matrix.willReconfirm.title')}>
                {t('rbac.matrix.willReconfirm.body', { from: channelLabel(r.confirmedChannel), to: channelLabel(live) })}
              </Callout>
            )}
            {emptiesActive && (
              <Callout tone="warning" title={t('rbac.matrix.empty.title')}>
                <span data-testid="perm-empty-active">{t('rbac.matrix.empty.body')}</span>
              </Callout>
            )}
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" icon={Save} disabled={!dirty || emptiesActive} onClick={() => setSaving(true)}>
                  {t('rbac.matrix.save')}
                </Button>
                {dirty && (
                  <Button variant="ghost" onClick={() => setSelected(new Set(r.permissionKeys))}>
                    {t('rbac.discard')}
                  </Button>
                )}
              </div>
            )}
          </div>
        </Panel>
      </aside>
      <ReasonDialog
        open={saving}
        title={t('rbac.matrix.saveTitle', { name: r.name })}
        description={willReconfirm ? t('rbac.matrix.willReconfirm.body', { from: channelLabel(r.confirmedChannel), to: channelLabel(live) }) : t('rbac.matrix.saveBody')}
        confirmLabel={t('rbac.matrix.save')}
        minReason={REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          const res = await rbacApi.updateRole(r.id, { permissionKeys: [...selected], reason, version: r.version });
          setSaving(false);
          toast.success(t('rbac.matrix.saved'), res.status === 'RECONFIRMATION_REQUIRED' ? t('rbac.matrix.savedReconfirm') : roleStatusLabel(res.status));
          onSaved(res);
        }}
      >
        <DiffList title={t('rbac.matrix.added')} keys={added} />
        <DiffList title={t('rbac.matrix.removed')} keys={removed} />
      </ReasonDialog>
    </div>
  );
}

function DiffList({ title, keys }: { title: string; keys: string[] }) {
  if (!keys.length) return null;
  return (
    <div className="mb-2 text-[13px]">
      <div className="font-medium">{title}</div>
      <ul className="list-disc pl-5 text-ink-2">
        {keys.map((k) => (
          <li key={k}>{permissionName(k)}</li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- details ---------------- */
function DetailsForm({ role: r, canManage, onSaved }: { role: RoleDetail; canManage: boolean; onSaved: (r: RoleDetail) => void }) {
  const [name, setName] = useState(r.name);
  const [description, setDescription] = useState(r.description ?? '');
  const [scope, setScope] = useState<DataScope>(r.dataScope);
  const [priority, setPriority] = useState<number | null>(r.policyPriority);
  const [saving, setSaving] = useState(false);
  const priorityOk = priority !== null && Number.isInteger(priority) && priority >= -1000 && priority <= 1000;
  const dirty = name.trim() !== r.name || description.trim() !== (r.description ?? '') || scope !== r.dataScope || priority !== r.policyPriority;
  return (
    <Panel title={t('rbac.tab.details')}>
      <div className="max-w-2xl px-5 py-4">
        {!canManage && <ReadOnlyHint permission="role.record.manage" />}
        <Field label={t('rbac.create.name')} htmlFor="role-edit-name" required error={name.trim().length < 2 ? t('rbac.create.nameMin') : null}>
          <Input id="role-edit-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} maxLength={80} />
        </Field>
        <Field className="mt-3" label={t('rbac.create.description')} htmlFor="role-edit-desc">
          <Textarea id="role-edit-desc" value={description} onChange={(e) => setDescription(e.target.value)} disabled={!canManage} rows={2} maxLength={500} />
        </Field>
        <fieldset className="mt-4">
          <legend className="mb-1.5 text-[13px] font-medium">{t('rbac.col.scope')}</legend>
          <p className="mb-2 text-xs text-ink-3">{t('rbac.scopeIntro')}</p>
          <div className="flex flex-col gap-2">
            {DATA_SCOPES.map((s) => (
              <Radio key={s} name="role-scope" checked={scope === s} onChange={() => setScope(s)} disabled={!canManage} label={scopeLabel(s)} description={scopeHint(s)} />
            ))}
          </div>
        </fieldset>
        <Field className="mt-4 max-w-xs" label={t('rbac.details.priority')} hint={t('rbac.details.priorityHint')} error={priorityOk ? null : t('rbac.details.priorityRange')}>
          <NumberInput aria-label={t('rbac.details.priority')} value={priority} onChange={setPriority} min={-1000} max={1000} disabled={!canManage} />
        </Field>
        {canManage && (
          <div className="mt-4 flex gap-2">
            <Button variant="primary" icon={Save} disabled={!dirty || name.trim().length < 2 || !priorityOk} onClick={() => setSaving(true)}>
              {t('rbac.details.save')}
            </Button>
          </div>
        )}
      </div>
      <ReasonDialog
        open={saving}
        title={t('rbac.details.saveTitle')}
        description={scope !== r.dataScope ? t('rbac.details.scopeChange', { from: scopeLabel(r.dataScope), to: scopeLabel(scope) }) : undefined}
        confirmLabel={t('rbac.details.save')}
        minReason={REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          const res = await rbacApi.updateRole(r.id, { name: name.trim(), description: description.trim(), dataScope: scope, ...(priority !== r.policyPriority && priority !== null ? { policyPriority: priority } : {}), reason, version: r.version });
          setSaving(false);
          toast.success(t('rbac.details.saved'));
          onSaved(res);
        }}
      />
    </Panel>
  );
}

/* ---------------- confirm channel ---------------- */
export function ConfirmChannelDialog({ role: r, onClose, onDone, onStale }: { role: RoleDetail | RoleRow; onClose: () => void; onDone: (r: RoleDetail) => void; onStale: () => void }) {
  const delta = channelDelta(r.confirmedChannel, r.calculatedChannel);
  return (
    <ReasonDialog
      open
      title={t('rbac.confirm.title', { name: r.name })}
      description={t('rbac.confirm.intro')}
      confirmLabel={t('rbac.confirm.submit', { channel: channelLabel(r.calculatedChannel) })}
      minReason={REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        try {
          const res = await rbacApi.confirmChannel(r.id, { channel: r.calculatedChannel, reason, version: r.version });
          onClose();
          toast.success(t('rbac.confirm.done', { name: r.name, channel: channelLabel(res.confirmedChannel) }), tn('rbac.confirm.revoked', res.revokedSessions ?? 0));
          onDone(res);
        } catch (e) {
          // The permissions (and so the channel) changed in the meantime: show the new state, confirm again.
          if (isApiError(e, 'CONFLICT')) onStale();
          throw e;
        }
      }}
    >
      <div className="rounded-xl border border-line px-3 py-2.5 text-[13px]" data-testid="confirm-consequences">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-3">{t('rbac.confirm.now')}</span>
          <ChannelBadge channel={r.confirmedChannel} />
          <ArrowRight size={14} aria-hidden className="text-ink-4" />
          <span className="text-ink-3">{t('rbac.confirm.after')}</span>
          <ChannelBadge channel={r.calculatedChannel} />
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
          {r.status === 'PENDING_CHANNEL_CONFIRMATION' && <li>{t('rbac.confirm.activates')}</li>}
          {delta.added.map((c) => (
            <li key={`a${c}`}>{tn('rbac.confirm.adds', r.userCount, { channel: channelLabel(c) })}</li>
          ))}
          {delta.removed.map((c) => (
            <li key={`r${c}`} className="text-red-800" data-testid="confirm-signout">
              <AlertTriangle size={12} className="mr-1 inline" aria-hidden />
              {tn('rbac.confirm.removes', r.userCount, { channel: channelLabel(c) })}
            </li>
          ))}
          {delta.added.length === 0 && delta.removed.length === 0 && <li>{t('rbac.confirm.same')}</li>}
          <li>{t('rbac.confirm.cannotEdit')}</li>
        </ul>
      </div>
    </ReasonDialog>
  );
}

/* ---------------- clone / deactivate ---------------- */
function CloneDialog({ role: r, onClose, onDone }: { role: RoleDetail; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState(t('rbac.clone.defaultName', { name: r.name }));
  const [key, setKey] = useState(suggestKey(`${r.key}_COPY`));
  return (
    <ReasonDialog
      open
      title={t('rbac.clone.title', { name: r.name })}
      description={t('rbac.clone.body')}
      confirmLabel={t('rbac.clone')}
      minReason={REASON_MIN}
      missing={[...(name.trim().length < 2 ? [t('rbac.create.name')] : []), ...(!/^[A-Z][A-Z0-9_]{1,39}$/.test(key) ? [t('rbac.create.key')] : [])]}
      onClose={onClose}
      onConfirm={async (reason) => {
        const res = await rbacApi.cloneRole(r.id, { key, name: name.trim(), reason });
        toast.success(t('rbac.clone.done', { name: res.name }), t('rbac.create.donePending'));
        onDone(res.id);
      }}
    >
      <Field label={t('rbac.create.name')} required htmlFor="clone-name">
        <Input id="clone-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      <Field className="mt-3" label={t('rbac.create.key')} required htmlFor="clone-key" hint={t('rbac.create.keyHint')}>
        <Input id="clone-key" className="font-mono" value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} maxLength={40} />
      </Field>
    </ReasonDialog>
  );
}

function DeactivateDialog({ role: r, onClose, onDone }: { role: RoleDetail; onClose: () => void; onDone: (r: RoleDetail) => void }) {
  const roles = useAsync(() => rbacApi.roles(), []);
  const targets = (roles.data ?? []).filter((x) => x.id !== r.id && roleGrants(x.status));
  const [target, setTarget] = useState('');
  const inUse = r.userCount > 0;
  useEffect(() => {
    if (!inUse) setTarget('');
  }, [inUse]);
  return (
    <ReasonDialog
      open
      tone="danger"
      title={t('rbac.deactivate.title', { name: r.name })}
      description={inUse ? tn('rbac.deactivate.inUse', r.userCount) : t('rbac.deactivate.body')}
      confirmLabel={t('rbac.deactivate')}
      minReason={REASON_MIN}
      missing={inUse && !target ? [t('rbac.deactivate.reassign')] : []}
      onClose={onClose}
      onConfirm={async (reason) => {
        const res = await rbacApi.deactivateRole(r.id, { reason, version: r.version, ...(target ? { reassignToRoleId: target } : {}) });
        onClose();
        toast.success(t('rbac.deactivate.done', { name: r.name }), tn('rbac.confirm.revoked', res.revokedSessions ?? 0));
        onDone(res);
      }}
    >
      {inUse && (
        <Field label={t('rbac.deactivate.reassign')} required htmlFor="reassign-to" hint={t('rbac.deactivate.reassignHint')}>
          <Select
            id="reassign-to"
            value={target}
            onChange={setTarget}
            placeholder={roles.data ? t('rbac.deactivate.pick') : t('common.loading')}
            options={targets.map((x) => ({ value: x.id, label: `${x.name} · ${channelLabel(x.confirmedChannel)}` }))}
            invalid={!target}
          />
        </Field>
      )}
    </ReasonDialog>
  );
}

/* ---------------- policy overrides ---------------- */
function RolePolicy({ role: r, canEdit }: { role: RoleDetail; canEdit: boolean }) {
  const org = useAsync(() => rbacApi.orgPolicy(), []);
  const orgFlat = useMemo(() => flattenPolicy(org.data?.effective), [org.data]);
  return (
    <Panel title={t('rbac.tab.policy')} description={t('rbac.policy.roleIntro', { priority: r.policyPriority ?? 0 })}>
      <div className="px-5 py-2">
        {!canEdit && <ReadOnlyHint permission="org.policy.manage" />}
        <PolicyEditor
          mode="override"
          testId="role-policy"
          deps={[r.id]}
          canEdit={canEdit}
          load={() => rbacApi.rolePolicy(r.id)}
          save={(b) => rbacApi.putRolePolicy(r.id, b)}
          inherited={(path) => (org.data ? { value: orgFlat[path], source: org.data.sources[path] ?? 'DEFAULT' } : undefined)}
        />
      </div>
    </Panel>
  );
}

/* ---------------- history ---------------- */
function RoleHistory({ roleId, version }: { roleId: string; version: number }) {
  const [page, setPage] = useState(1);
  const h = useAsync(() => rbacApi.roleHistory(roleId, page), [roleId, page, version]);
  if (h.error && !h.data) return <ErrorState error={h.error} onRetry={h.reload} />;
  if (!h.data) return <LoadingState />;
  if (!h.data.rows.length) return <EmptyState icon={History} title={t('rbac.history.none')} compact />;
  return (
    <Panel title={t('rbac.tab.history')} footer={<Pager page={h.data.page} pageSize={h.data.pageSize} total={h.data.total} hasMore={h.data.hasMore} onPage={setPage} className="p-0" />}>
      <ol className="divide-y divide-line" data-testid="role-history">
        {h.data.rows.map((row) => (
          <li key={row.id} className="px-5 py-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{historyAction(row.action)}</span>
              <Badge tone="neutral">v{row.version}</Badge>
              {row.snapshot?.status && <Badge tone="neutral">{roleStatusLabel(row.snapshot.status)}</Badge>}
              {row.snapshot?.confirmedChannel !== undefined && (
                <span className="flex items-center gap-1 text-xs text-ink-3">
                  {t('rbac.confirmed')} <ChannelBadge channel={row.snapshot.confirmedChannel ?? null} />
                </span>
              )}
              <span className="ml-auto text-xs text-ink-3">{fmtDateTime(row.createdAt)}</span>
            </div>
            <div className="mt-0.5 text-ink-3">
              {row.actorName ?? (row.actorUserId ? t('rbac.history.unknownActor') : t('rbac.history.system'))}
              {row.reason ? ` · “${row.reason}”` : ''}
              {row.snapshot?.permissionKeys ? ` · ${tn('rbac.history.perms', row.snapshot.permissionKeys.length)}` : ''}
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** Server actions are `created`, `updated`, `channel_confirmed`… (the audit log uses `role.<action>`). */
function historyAction(action: string): string {
  const k = `rbac.action.${action.replace(/^role\./, '')}`;
  return hasMessage(k) ? t(k) : humanize(action);
}
