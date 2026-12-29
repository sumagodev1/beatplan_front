/**
 * My profile — reachable from every tenant portal (`/org/profile`, `/mgr/profile`, `/me/profile`).
 * Change password calls POST /auth/password/change {currentPassword, newPassword} through the signed-in tenant
 * session, checked against the organization's password policy (from /auth/discover for the signed-in org).
 * Live mode shows only what the server sends (review of eeab479): the person from /auth/me (`employeeProfile`, codes
 * named by the master lists), the position from /auth/me `hierarchy`, the language from /me/preferences and the
 * notification choices from /me/notification-preferences. The sample-data parts (ProfileSample.tsx) load in mock mode
 * only.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { AlertTriangle, Check, ChevronDown, KeyRound, LogOut, MapPinned, Network, Save, ShieldCheck, UserRound } from 'lucide-react';
import { ApiError, apiConfig } from '@/api';
import { SEED_GROUPS, SEED_PERMISSIONS } from '@/features/rbac/seed';
import { pickLabel } from '@/features/platform/errors';
import { scopeMeta } from '@/lib/rbac';
import { sampleOnly } from '@/lib/sampleOnly';
import { positionPath } from '@/features/hierarchy/engine';
import { changePasswordFormFor, DEFAULT_PASSWORD_POLICY, discoverResponseSchema, fieldErrors, passwordFieldError, passwordPolicyHint, signOutTenant, tenantAuth, type PasswordPolicy } from '@/auth';
import { authErrorView } from '@/auth/errorView';
import { useAsync } from '@/auth/hooks';
import { MySessionsPanel } from '@/features/security/SessionsPanels';
import { errorText } from '@/features/security/api';
import { mePreferencesApi } from '@/features/fieldwork/api';
import { PreferencesPanel } from '@/features/fieldwork/Notifications';
import { useMaster, useOrgFormat } from '@/features/orgcore/ui';
import { ActionError, ErrorState, FormErrors } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { usePerms, useTerm } from '@/hooks';
import { Avatar, Badge, Button, Callout, Dialog, EmptyState, Field, Input, KeyValue, PageHeader, Panel, SavingFieldset, Select } from '@/components/ui';

/** The sample-data parts of the page (mock mode only; never loaded in live mode). */
const SampleProfilePart = sampleOnly(() => import('./ProfileSample'));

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

/** `/auth/me` employeeProfile (PHASE7_CONTRACT §11.2): codes, dates and names as the server sends them. */
const meProfileSchema = z
  .object({
    departmentCode: z.string().nullish(),
    designationCode: z.string().nullish(),
    gradeCode: z.string().nullish(),
    employmentTypeCode: z.string().nullish(),
    joiningDate: z.string().nullish(),
    team: z.object({ id: z.string(), name: z.string() }).nullish(),
    manager: z.object({ id: z.string(), name: z.string() }).nullish(),
  })
  .loose();

/** The signed-in person as the server knows them; a value the server does not send is not shown. */
function LivePersonPanel() {
  const me = tenantAuth.use((s) => s.user);
  const fmt = useOrgFormat();
  const dept = useMaster('department');
  const desig = useMaster('designation');
  const grade = useMaster('grade');
  const emp = useMaster('employment_type');
  const parsed = meProfileSchema.safeParse(me?.employeeProfile ?? {});
  const p = parsed.success ? parsed.data : {};
  if (!me) return null;
  const rows: ({ label: string; value: ReactNode } | null)[] = [
    { label: t('profile.field.mobile'), value: me.user.mobile || '—' },
    { label: t('profile.field.email'), value: <span className="break-all">{me.user.email || '—'}</span> },
    p.departmentCode ? { label: t('profile.field.department'), value: dept.label(p.departmentCode) } : null,
    p.designationCode ? { label: t('profile.field.designation'), value: desig.label(p.designationCode) } : null,
    p.gradeCode ? { label: t('profile.field.grade'), value: grade.label(p.gradeCode) } : null,
    p.employmentTypeCode ? { label: t('profile.field.employmentType'), value: emp.label(p.employmentTypeCode) } : null,
    p.team ? { label: t('profile.field.team'), value: p.team.name } : null,
    p.manager ? { label: t('profile.field.manager'), value: p.manager.name } : null,
    p.joiningDate ? { label: t('profile.field.joined'), value: <span data-testid="profile-joined">{fmt.date(p.joiningDate)}</span> } : null,
  ];
  const items = rows.filter((x): x is { label: string; value: ReactNode } => x !== null);
  return (
    <Panel bodyClassName="p-4" data-testid="profile-person">
      <div className="mb-4 flex items-center gap-3">
        <Avatar name={me.user.name} size="lg" />
        <div className="min-w-0">
          <div className="text-lg font-semibold">{me.user.name}</div>
          {me.user.employeeCode && <div className="text-[13px] text-ink-3">{me.user.employeeCode}</div>}
          {me.roles.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {me.roles.map((r) => (
                <Badge key={r.key} tone="neutral">
                  {r.name}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </div>
      <KeyValue cols={3} items={items} />
      <p className="mt-3 text-xs text-ink-3">{t('profile.managedByAdmin')}</p>
    </Panel>
  );
}

/**
 * My language (GET / PATCH /me/preferences, §13.B7a-3); "organization default" is null. The choices are the languages
 * the organization offers (from the answer); a saved language it no longer offers stays shown, marked, and may be kept.
 */
function LiveLanguagePanel() {
  const res = useAsync(() => mePreferencesApi.get(), []);
  // review of 83b947a S8: after a save the PATCH answer is the truth (no second read)
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof mePreferencesApi.get>> | null>(null);
  const prefs = answer ?? res.data;
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const id = useId();
  const saved = prefs?.language ?? null;
  const value = draft === undefined ? saved : draft;
  // A language without a name in this build (a newer server) shows its code.
  const langLabel = (l: string) => (hasMessage(`p7.lang.${l}`) ? t(`p7.lang.${l}` as MessageKey) : l);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await mePreferencesApi.set(value));
      toast.success(t('profile.prefs.saved'));
      setDraft(undefined);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={t('profile.prefs.languageTitle')}
      actions={
        prefs ? (
          <Button size="sm" variant="primary" icon={Save} disabled={value === saved} loading={busy} onClick={() => void save()} data-testid="profile-language-save">
            {t('profile.prefs.save')}
          </Button>
        ) : undefined
      }
      bodyClassName="space-y-3 p-4"
    >
      <FormErrors error={error}>
        {res.error && !prefs ? (
          <ErrorState error={res.error} onRetry={res.reload} compact />
        ) : !prefs ? (
          <p className="text-[13px] text-ink-3">{t('common.loading')}</p>
        ) : (
          <SavingFieldset busy={busy}>
            <Field label={t('profile.prefs.language')} htmlFor={id} hint={t('profile.prefs.languageHint')} path="language">
              <Select
                id={id}
                value={value ?? ''}
                onChange={(v) => setDraft(v || null)}
                options={[
                  { value: '', label: t('profile.prefs.orgDefaultOf', { language: langLabel(prefs.defaultLanguage) }) },
                  ...prefs.languages.map((l) => ({ value: l, label: langLabel(l) })),
                  ...(saved && !prefs.languages.includes(saved) ? [{ value: saved, label: t('p11.lang.notOffered', { language: langLabel(saved) }) }] : []),
                ]}
                data-testid="profile-language"
              />
            </Field>
          </SavingFieldset>
        )}
        {error ? (
          <ActionError
            error={error}
            onAlreadySaved={() => {
              setDraft(undefined);
              setError(null);
              res.reload();
            }}
          />
        ) : null}
      </FormErrors>
    </Panel>
  );
}

export default function ProfilePage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const live = apiConfig.mode === 'live';
  const [pwOpen, setPwOpen] = useState(false);
  const [sessionsKey, setSessionsKey] = useState(0);
  const signedIn = tenantAuth.use((s) => s.status === 'authenticated');
  // The positions from /auth/me win whenever the server (or the hierarchy mock) sends them.
  const liveHierarchy = tenantAuth.use((s) => s.user?.hierarchy);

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
          {live ? <LivePersonPanel /> : <SampleProfilePart part="person" />}

          <Panel title={t('profile.access.title')} description={t('profile.access.description')} bodyClassName="space-y-4 p-4">
            <div className="flex flex-wrap items-start gap-3 rounded-lg bg-slate-50 p-3">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand-600" aria-hidden />
              <div className="min-w-0 flex-1 text-[13px]">
                <div>
                  {t('profile.access.scope')} <span className="font-semibold">{scopeMeta(perms.scope).label}</span>
                </div>
                <div className="text-xs text-ink-3">{t('profile.access.scopeHint', { description: scopeMeta(perms.scope).description })}</div>
              </div>
              {perms.isOrgAdmin && <Badge tone="blue">{t('profile.access.fullAccess')}</Badge>}
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-ink-2">{t('profile.access.summary', { n: totalAllowed, areas: can.length })}</div>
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
          <SampleProfilePart part="devices" />

          <MySessionsPanel key={sessionsKey} />
        </div>

        <div className="min-w-0 space-y-4">
          {/* UI review H1: live mode reads the caller's positions from /auth/me (PHASE5_CONTRACT §7); sample data only in mock mode. */}
          {!live && !liveHierarchy ? <SampleProfilePart part="hierarchy" /> : <LivePositionPanel />}

          {live ? (
            <>
              <LiveLanguagePanel />
              <Panel title={t('profile.prefs.title')} bodyClassName="p-4">
                <PreferencesPanel />
              </Panel>
            </>
          ) : (
            <SampleProfilePart part="preferences" />
          )}

          {/* Leave balances: the web has no own-balance endpoint yet (GAPS); sample data in mock mode only. */}
          <SampleProfilePart part="leave" />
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

type PwField = 'currentPassword' | 'newPassword' | 'confirmPassword';

/** The organization's password policy: /auth/discover for the signed-in organization (default until known). */
function useTenantPasswordPolicy(enabled: boolean): PasswordPolicy {
  const orgCode = tenantAuth.use((s) => s.user?.tenant.orgCode);
  const res = useAsync(
    enabled && orgCode
      ? () => tenantAuth.anon.post('/auth/discover', { orgCode }, { schema: discoverResponseSchema, idempotencyKey: false }).then((r) => r.data.passwordPolicy ?? DEFAULT_PASSWORD_POLICY)
      : null,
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
