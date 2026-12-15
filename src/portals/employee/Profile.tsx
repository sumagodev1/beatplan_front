/**
 * My profile — reachable from every tenant portal (`/org/profile`, `/mgr/profile`, `/me/profile`).
 * Change password calls POST /auth/password/change {currentPassword, newPassword} through the signed-in tenant
 * session, checked against the organization's password policy (from /auth/discover for the signed-in org).
 * Sample-data panels ("My devices", app versions) are shown in mock mode only.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertTriangle, BellOff, Check, ChevronDown, KeyRound, LogOut, MapPinned, Network, Save, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { ApiError } from '@/api';
import { SEED_GROUPS, SEED_PERMISSIONS } from '@/features/rbac/seed';
import { pickLabel } from '@/features/platform/errors';
import { SCOPE_META } from '@/lib/rbac';
import { managerChain, pathOf, primaryNodeOf } from '@/lib/hierarchy';
import { positionPath } from '@/features/hierarchy/engine';
import { fmtDate, relativeTime } from '@/lib/time';
import { humanize } from '@/lib/format';
import { mutateWs } from '@/store/workspaces';
import { changePasswordFormFor, DEFAULT_PASSWORD_POLICY, discoverResponseSchema, fieldErrors, isMockMode, passwordFieldError, passwordPolicyHint, signOutTenant, tenantAuth, type PasswordPolicy } from '@/auth';
import { authErrorView } from '@/auth/errorView';
import { useAsync } from '@/auth/hooks';
import { MySessionsPanel } from '@/features/security/SessionsPanels';
import { errorText } from '@/features/security/api';
import { usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { t, type MessageKey } from '@/i18n';
import { useMe, usePerms, useTerm, useWorkspace } from '@/hooks';
import { Avatar, Badge, Button, Callout, DataTable, Dialog, EmptyState, Field, Input, KeyValue, PageHeader, Panel, Select, StatusBadge, Switch } from '@/components/ui';
import { NodePath, RoleChips } from '@/components/domain/Common';
import { LANGUAGES } from '@/features/org-admin/EmployeeFormDialog';
import { versionState } from '@/features/org-admin/deviceActions';
import type { ChannelKey } from '@/types';

/** The caller's primary positions from /auth/me (`hierarchy`); hidden when the server does not send them. */
export function LivePositionPanel() {
  const h = tenantAuth.use((s) => s.user?.hierarchy);
  const term = useTerm();
  if (!h) return null;
  const path = (p: NonNullable<typeof h.reporting>) => positionPath(p).join(' › ');
  return (
    <Panel title={t('profile.hierarchy.title')} bodyClassName="space-y-3 p-4" data-testid="profile-position">
      <div className="flex items-start gap-2">
        <Network size={15} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
        {h.reporting ? (
          <span className="min-w-0 text-[13px]">
            <span className="block font-medium" data-testid="profile-reporting">
              {path(h.reporting)}
            </span>
            <span className="block text-xs text-ink-3">{pickLabel(h.reporting.levelLabel as Record<string, string>, undefined, h.reporting.nodeCode)}</span>
          </span>
        ) : (
          <span className="text-[13px] text-ink-3">{t('profile.hierarchy.notPlaced')}</span>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-xs font-medium text-ink-2">{t('profile.hierarchy.territories', { territory: term.territory })}</div>
        {h.territory ? (
          <p className="flex items-start gap-2 text-xs text-ink-2" data-testid="profile-territory">
            <MapPinned size={13} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
            {path(h.territory)}
          </p>
        ) : (
          <p className="text-xs text-ink-3">{t('profile.hierarchy.noTerritory', { territory: term.territory })}</p>
        )}
      </div>
    </Panel>
  );
}

const CHANNEL_KEYS: Record<ChannelKey, MessageKey> = { inApp: 'profile.notify.inApp', push: 'profile.notify.push', email: 'profile.notify.email', sms: 'profile.notify.sms', whatsapp: 'profile.notify.whatsapp' };

export default function ProfilePage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const term = useTerm();
  const navigate = useNavigate();
  const versions = usePlatform((s) => s.appVersions);
  const [pwOpen, setPwOpen] = useState(false);
  const [sessionsKey, setSessionsKey] = useState(0);
  const signedIn = tenantAuth.use((s) => s.status === 'authenticated');
  // The positions from /auth/me win whenever the server (or the hierarchy mock) sends them.
  const liveHierarchy = tenantAuth.use((s) => s.user?.hierarchy);

  const shift = ws.shifts.find((s) => s.id === me.shiftId);
  const node = primaryNodeOf(ws, me.id);
  const chain = useMemo(() => managerChain(ws, me.id), [ws, me.id]);
  const devices = ws.devices.filter((d) => d.employeeId === me.id);

  const can = useMemo(
    () =>
      // Groups and names from the backend's generated catalogue (code review M8), in the person's language.
      [...SEED_GROUPS]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((g) => ({
          key: g.key,
          label: pickLabel(g.labels, undefined, g.key),
          total: SEED_PERMISSIONS.filter((p) => p.groupKey === g.key && p.channel !== 'PLATFORM').length,
          allowed: SEED_PERMISSIONS.filter((p) => p.groupKey === g.key && perms.has(p.key)).map((p) => ({ key: p.key, label: pickLabel(p.labels, undefined, p.key), sensitive: p.sensitive })),
        }))
        .filter((g) => g.allowed.length > 0),
    [perms],
  );
  const totalAllowed = can.reduce((s, g) => s + g.allowed.length, 0);

  const signOut = async () => {
    await signOutTenant();
    navigate('/login');
  };

  return (
    <>
      <PageHeader
        title={t('profile.title')}
        icon={UserRound}
        actions={
          <>
            <Button icon={KeyRound} disabled={!signedIn} title={signedIn ? undefined : t('profile.password.needSession')} onClick={() => setPwOpen(true)}>
              {t('profile.password.open')}
            </Button>
            <Button variant="ghost" icon={LogOut} onClick={signOut}>
              {t('profile.signOut')}
            </Button>
          </>
        }
      />
      {!signedIn && <p className="-mt-2 mb-3 text-xs text-ink-3">{t('profile.password.needSession')}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Panel bodyClassName="p-4">
            <div className="mb-4 flex items-center gap-3">
              <Avatar name={me.fullName} size="lg" />
              <div className="min-w-0">
                <div className="text-lg font-semibold">{me.fullName}</div>
                <div className="text-[13px] text-ink-3">
                  {me.designation} · {me.employeeCode}
                </div>
                <div className="mt-1">
                  <RoleChips ws={ws} employee={me} max={4} />
                </div>
              </div>
            </div>
            <KeyValue
              cols={3}
              items={[
                { label: t('profile.field.mobile'), value: me.mobile },
                { label: t('profile.field.email'), value: <span className="break-all">{me.email}</span> },
                { label: t('profile.field.department'), value: me.department },
                { label: t('profile.field.grade'), value: me.grade },
                { label: t('profile.field.workMode'), value: humanize(me.workMode) },
                { label: t('profile.field.city'), value: me.city },
                { label: t('profile.field.shift'), value: shift ? `${shift.name} (${shift.start}–${shift.end})` : '—' },
                { label: t('profile.field.joined'), value: fmtDate(me.joinedOn) },
                { label: t('profile.field.status'), value: <StatusBadge status={me.status} /> },
              ]}
            />
            <p className="mt-3 text-xs text-ink-3">{t('profile.managedByAdmin')}</p>
          </Panel>

          <Panel title={t('profile.access.title')} description={t('profile.access.description')} bodyClassName="space-y-4 p-4">
            <div className="flex flex-wrap items-start gap-3 rounded-lg bg-slate-50 p-3">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand-600" aria-hidden />
              <div className="min-w-0 flex-1 text-[13px]">
                <div>
                  {t('profile.access.scope')} <span className="font-semibold">{SCOPE_META[perms.scope].label}</span>
                </div>
                <div className="text-xs text-ink-3">{t('profile.access.scopeHint', { description: SCOPE_META[perms.scope].description })}</div>
              </div>
              {perms.isOrgAdmin && <Badge tone="blue">{t('profile.access.fullAccess')}</Badge>}
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-ink-2">
                {t('profile.access.summary', { n: totalAllowed, areas: can.length })}
              </div>
              {can.length ? (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {can.map((g) => (
                    <li key={g.key}>
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] hover:bg-slate-50">
                          <span className="min-w-0 flex-1 font-medium">{g.label}</span>
                          <span className="tabular text-xs text-ink-3">
                            {g.allowed.length}/{g.total}
                          </span>
                          <ChevronDown size={14} className="text-ink-4 transition-transform group-open:rotate-180" />
                        </summary>
                        <ul className="grid grid-cols-1 gap-x-4 gap-y-1 px-3 pb-2.5 sm:grid-cols-2">
                          {g.allowed.map((p) => (
                            <li key={p.key} className="flex items-start gap-1.5 text-xs text-ink-2">
                              <Check size={12} className="mt-0.5 shrink-0 text-emerald-600" />
                              {p.label}
                              {p.sensitive && <Badge tone="amber">{t('profile.access.audited')}</Badge>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t('profile.access.none')} compact />
              )}
            </div>
          </Panel>

          {/* Sample data (devices and app versions of the local workspace): mock mode only. */}
          {isMockMode && (
          <Panel title={t('profile.devices.title')} description={t('profile.devices.description')} bodyClassName="p-0">
            <DataTable
              rows={devices}
              rowKey={(d) => d.id}
              dense
              emptyTitle={t('profile.devices.empty')}
              emptyDescription={t('profile.devices.emptyHint')}
              columns={[
                {
                  key: 'name',
                  header: t('profile.devices.col.device'),
                  sortValue: (d) => d.deviceName,
                  cell: (d) => (
                    <span className="flex items-center gap-2">
                      <Smartphone size={15} className="shrink-0 text-ink-4" aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {d.deviceName}
                          {d.isPrimary && <span className="ml-1.5 text-[11px] font-normal text-brand-700">{t('profile.devices.primary')}</span>}
                        </span>
                        <span className="block truncate text-[11px] text-ink-3">
                          {d.model} · {d.os === 'IOS' ? 'iOS' : 'Android'} {d.osVersion}
                        </span>
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'app',
                  header: t('profile.devices.col.app'),
                  sortValue: (d) => d.appVersion,
                  cell: (d) => {
                    const v = versionState(d, versions);
                    return (
                      <span className="text-[13px]">
                        <span className="tabular">{d.appVersion}</span>
                        {v === 'BELOW_MIN' && <Badge tone="red" className="ml-1.5">{t('profile.devices.updateRequired')}</Badge>}
                        {v === 'UPDATE_AVAILABLE' && <span className="ml-1.5 text-[11px] text-ink-3">{t('profile.devices.updateAvailable')}</span>}
                      </span>
                    );
                  },
                },
                { key: 'seen', header: t('profile.devices.col.lastSeen'), hideBelow: 'sm', sortValue: (d) => d.lastSeenAt, cell: (d) => relativeTime(d.lastSeenAt) },
                { key: 'bio', header: t('profile.devices.col.biometric'), hideBelow: 'md', cell: (d) => (d.biometricEnabled ? t('profile.on') : t('profile.off')) },
                { key: 'status', header: t('profile.field.status'), cell: (d) => <StatusBadge status={d.status} /> },
              ]}
            />
          </Panel>
          )}

          <MySessionsPanel key={sessionsKey} />
        </div>

        <div className="min-w-0 space-y-4">
          {/* UI review H1: live mode reads the caller's positions from /auth/me (PHASE5_CONTRACT §7); sample data only in mock mode. */}
          {isMockMode && !liveHierarchy ? (
          <Panel title={t('profile.hierarchy.title')} bodyClassName="space-y-3 p-4">
            <div className="flex items-start gap-2">
              <Network size={15} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
              {node ? <NodePath ws={ws} nodeId={node.id} /> : <span className="text-[13px] text-ink-3">{t('profile.hierarchy.notPlaced')}</span>}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-2">{t('profile.hierarchy.chain')}</div>
              {chain.length ? (
                <ol className="space-y-1.5">
                  {chain.map((c) => (
                    <li key={c.node.id} className="flex items-start gap-2 text-[13px]">
                      <span className="tabular mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-slate-100 text-[11px] text-ink-3">{c.distance}</span>
                      <span className="min-w-0">
                        <span className="block font-medium">{c.users.map((u) => u.fullName).join(', ')}</span>
                        <span className="block text-xs text-ink-3">{c.node.name}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-[13px] text-ink-3">{t('profile.hierarchy.noManager')}</p>
              )}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-2">{t('profile.hierarchy.territories', { territory: term.territory })}</div>
              {me.territoryNodeIds.length ? (
                <ul className="space-y-1">
                  {me.territoryNodeIds.map((id) => (
                    <li key={id} className="flex items-start gap-2 text-xs text-ink-2">
                      <MapPinned size={13} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
                      {pathOf(ws, id)
                        .map((n) => n.name)
                        .join(' › ') || id}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-3">{t('profile.hierarchy.noTerritory', { territory: term.territory })}</p>
              )}
            </div>
          </Panel>
          ) : (
            <LivePositionPanel />
          )}

          <Preferences />

          <Panel title={t('profile.leave.title')} description={t('profile.leave.description')} bodyClassName="p-0">
            {Object.keys(me.leaveBalances).length ? (
              <ul className="divide-y divide-line">
                {Object.entries(me.leaveBalances).map(([code, bal]) => {
                  const lt = ws.leaveTypes.find((t) => t.code === code);
                  return (
                    <li key={code} className="flex items-center justify-between px-4 py-2 text-[13px]">
                      <span>{lt?.name ?? code}</span>
                      <span className="tabular font-medium">
                        {bal}
                        {lt?.annualQuota ? <span className="font-normal text-ink-3"> / {lt.annualQuota}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title={t('profile.leave.none')} compact />
            )}
          </Panel>
        </div>
      </div>

      <PasswordDialog
        open={pwOpen}
        onClose={() => setPwOpen(false)}
        onChanged={() => {
          setPwOpen(false);
          setSessionsKey((k) => k + 1);
        }}
      />
    </>
  );
}

function Preferences() {
  const ws = useWorkspace();
  const me = useMe();
  const [language, setLanguage] = useState(me.language);
  const [qh, setQh] = useState(me.quietHours);
  const languageId = useId();
  useEffect(() => {
    setLanguage(me.language);
    setQh(me.quietHours);
  }, [me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const languages = ws.localization.languagesEnabled.length ? ws.localization.languagesEnabled : ['en'];
  const dirty = language !== me.language || qh.enabled !== me.quietHours.enabled || qh.start !== me.quietHours.start || qh.end !== me.quietHours.end;
  const invalid = qh.enabled && qh.start === qh.end;
  const events = ws.notificationEvents;

  const save = () => {
    const before = { language: me.language, quietHours: me.quietHours };
    const ok = mutateWs(
      (d) => {
        const e = d.employees.find((x) => x.id === me.id);
        if (!e) return;
        e.language = language;
        e.quietHours = { ...qh };
      },
      { audit: { module: 'Employees', action: 'employee.preferences_updated', target: me.fullName, before, after: { language, quietHours: qh } } },
    );
    if (ok) toast.success(t('profile.prefs.saved'), qh.enabled ? t('profile.prefs.savedQuiet', { start: qh.start, end: qh.end }) : undefined);
  };

  return (
    <Panel
      title={t('profile.prefs.title')}
      actions={
        <Button size="sm" variant="primary" icon={Save} disabled={!dirty || invalid} onClick={save}>
          {t('profile.prefs.save')}
        </Button>
      }
      bodyClassName="space-y-4 p-4"
    >
      <Field label={t('profile.prefs.language')} htmlFor={languageId} hint={t('profile.prefs.languageHint')}>
        <Select id={languageId} value={language} onChange={setLanguage} options={languages.map((l) => ({ value: l, label: LANGUAGES[l] ?? l }))} />
      </Field>
      <div className="space-y-2">
        <Switch checked={qh.enabled} onChange={(v) => setQh({ ...qh, enabled: v })} label={t('profile.prefs.quiet')} description={t('profile.prefs.quietHint')} />
        {qh.enabled && (
          <div className="flex items-center gap-2 pl-11">
            <Input type="time" inputSize="sm" value={qh.start} onChange={(e) => setQh({ ...qh, start: e.target.value })} aria-label={t('profile.prefs.quietStart')} className="w-28" />
            <span className="text-xs text-ink-3">{t('profile.prefs.to')}</span>
            <Input type="time" inputSize="sm" value={qh.end} onChange={(e) => setQh({ ...qh, end: e.target.value })} aria-label={t('profile.prefs.quietEnd')} className="w-28" invalid={invalid} />
          </div>
        )}
        {invalid && <p className="pl-11 text-xs text-red-600">{t('profile.prefs.quietInvalid')}</p>}
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-2">
          <BellOff size={13} aria-hidden /> {t('profile.prefs.types')}
        </div>
        <p className="mb-2 text-xs text-ink-3">{t('profile.prefs.typesHint')}</p>
        <ul tabIndex={0} aria-label={t('profile.prefs.types')} className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {events.map((ev) => (
            <li key={ev.key} className="px-3 py-1.5">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{ev.name}</span>
                {ev.mandatory && <Badge tone="amber">{t('profile.prefs.always')}</Badge>}
              </div>
              <div className="text-[11px] text-ink-3">
                {(Object.keys(CHANNEL_KEYS) as ChannelKey[])
                  .filter((c) => ev.channels[c])
                  .map((c) => t(CHANNEL_KEYS[c]))
                  .join(' · ') || t('profile.off')}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

type PwField = 'currentPassword' | 'newPassword' | 'confirmPassword';

/** The organization's password policy: /auth/discover for the signed-in organization (default until known). */
function useTenantPasswordPolicy(enabled: boolean): PasswordPolicy {
  const orgCode = tenantAuth.use((s) => s.user?.tenant.orgCode);
  const res = useAsync(
    enabled && orgCode ? () => tenantAuth.anon.post('/auth/discover', { orgCode }, { schema: discoverResponseSchema, idempotencyKey: false }).then((r) => r.data.passwordPolicy ?? DEFAULT_PASSWORD_POLICY) : null,
    [enabled, orgCode],
  );
  return res.data ?? DEFAULT_PASSWORD_POLICY;
}

function PasswordDialog({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const policy = useTenantPasswordPolicy(open);
  const ids = { currentPassword: useId(), newPassword: useId(), confirmPassword: useId() };
  const [values, setValues] = useState<Record<PwField, string>>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [errors, setErrors] = useState<Partial<Record<PwField, string>>>({});
  const [serverRules, setServerRules] = useState<string[]>([]);
  const [apiError, setApiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValues({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setErrors({});
    setServerRules([]);
    setApiError(null);
  }, [open]);

  // Focus the first invalid field after a failed submit.
  useEffect(() => {
    const first = (['currentPassword', 'newPassword', 'confirmPassword'] as const).find((k) => errors[k] || (k === 'newPassword' && serverRules.length));
    if (first) document.getElementById(ids[first])?.focus();
  }, [errors, serverRules]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: PwField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
    if (k === 'newPassword') setServerRules([]);
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setApiError(null);
    setServerRules([]);
    const parsed = changePasswordFormFor(policy).safeParse(values);
    if (!parsed.success) {
      const fe = fieldErrors(parsed.error);
      setErrors({
        currentPassword: fe.currentPassword ? t(fe.currentPassword) : undefined,
        newPassword: fe.newPassword ? passwordFieldError(fe.newPassword, policy)! : undefined,
        confirmPassword: fe.confirmPassword ? t(fe.confirmPassword) : undefined,
      });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await tenantAuth.client.post('/auth/password/change', { currentPassword: parsed.data.currentPassword, newPassword: parsed.data.newPassword });
      toast.success(t('profile.password.changed'), t('profile.password.changedBody'));
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') setErrors({ currentPassword: t('profile.password.wrongCurrent') });
      else if (err instanceof ApiError && err.code === 'PASSWORD_POLICY_FAILED') setServerRules(authErrorView(err).rules ?? [t('auth.err.PASSWORD_POLICY_FAILED')]);
      else setApiError(errorText(err));
    }
    setBusy(false);
  };

  const newError = errors.newPassword ?? (serverRules.length ? serverRules.join(' ') : undefined);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('profile.password.title')}
      description={t('profile.password.description')}
      icon={KeyRound}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="change-password-form" loading={busy}>
            {t('profile.password.submit')}
          </Button>
        </>
      }
    >
      <form id="change-password-form" className="space-y-3" onSubmit={submit} noValidate>
        <Field label={t('profile.password.current')} required htmlFor={ids.currentPassword} error={errors.currentPassword}>
          <Input id={ids.currentPassword} type="password" autoComplete="current-password" value={values.currentPassword} onChange={set('currentPassword')} invalid={Boolean(errors.currentPassword)} />
        </Field>
        <Field label={t('profile.password.new')} required htmlFor={ids.newPassword} error={newError} hint={passwordPolicyHint(policy)}>
          <Input id={ids.newPassword} type="password" autoComplete="new-password" value={values.newPassword} onChange={set('newPassword')} invalid={Boolean(newError)} />
        </Field>
        <Field label={t('profile.password.confirm')} required htmlFor={ids.confirmPassword} error={errors.confirmPassword}>
          <Input id={ids.confirmPassword} type="password" autoComplete="new-password" value={values.confirmPassword} onChange={set('confirmPassword')} invalid={Boolean(errors.confirmPassword)} />
        </Field>
        <Callout tone="warning" icon={AlertTriangle}>
          {t('profile.password.othersSignedOut')}
        </Callout>
        {apiError && (
          <Callout tone="danger" title={t('profile.password.failed')}>
            {apiError}
          </Callout>
        )}
      </form>
    </Dialog>
  );
}
