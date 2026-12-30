/**
 * Organization sign-in (PHASE2_CONTRACT §3/§5): organization code (or work e-mail) → password or
 * OTP per `loginMethods` → OTP with resend timer. `/login/:orgCode` skips straight to credentials.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { Building2, KeyRound, Lock, Mail, MessageSquareText } from 'lucide-react';
import { Button, Segmented, Spinner } from '@/components/ui';
import { fmtSeconds, t } from '@/i18n';
import { maskMobile } from '@/lib/format';
import { brandVars, DEFAULT_BRAND } from '@/lib/theme';
import {
  discoverByCodeForm,
  discoverByEmailForm,
  discoverResponseSchema,
  fieldErrors,
  isMockMode,
  MOCK_DEV_HINTS,
  otpRequestForm,
  otpSentSchema,
  otpVerifyForm,
  passwordLoginForm,
  safeNext,
  tenantAuth,
  tenantHome,
  tokenResponseSchema,
  type DiscoverResponse,
} from '@/auth';
import { useCountdown, useFocusFirstInvalid } from '@/auth/hooks';
import { AuthErrorCallout, AuthLayout, BackTo, DevCredentials, FooterLink, SignedOutNotice, TextField } from './AuthUi';

type Step = 'org' | 'creds' | 'otp';
type Method = 'PASSWORD' | 'OTP';

export default function OrgLogin() {
  const navigate = useNavigate();
  const params = useParams<{ orgCode?: string }>();
  const [search] = useSearchParams();
  const status = tenantAuth.use((s) => s.status);
  const user = tenantAuth.use((s) => s.user);
  const reason = tenantAuth.use((s) => s.signedOutReason);
  const next = safeNext(search.get('next'), 'tenant');

  const [step, setStep] = useState<Step>('org');
  const [byEmail, setByEmail] = useState(false);
  const [orgCode, setOrgCode] = useState(params.orgCode?.toUpperCase() ?? '');
  const [workEmail, setWorkEmail] = useState('');
  const [org, setOrg] = useState<DiscoverResponse | null>(null);
  const [method, setMethod] = useState<Method>('PASSWORD');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [otpTtl, setOtpTtl] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusFirstInvalid(errors);
  const [apiError, setApiError] = useState<unknown>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const resend = useCountdown();
  const autoDiscovered = useRef(false);

  const fail = (e: unknown) => {
    setApiError(e);
    setBusy(false);
  };
  const reset = () => {
    setErrors({});
    setApiError(null);
    setNotice(null);
  };

  const discover = useCallback(async (body: { orgCode: string } | { email: string }) => {
    setBusy(true);
    setApiError(null);
    try {
      const res = await tenantAuth.anon.post('/auth/discover', body, { schema: discoverResponseSchema, idempotencyKey: false });
      const d = res.data;
      setOrg(d);
      setOrgCode(d.orgCode);
      setMethod(d.loginMethods.includes('PASSWORD') ? 'PASSWORD' : 'OTP');
      setStep('creds');
      setBusy(false);
    } catch (e) {
      setStep('org');
      fail(e);
    }
  }, []);

  // Tenant login link: /login/:orgCode pre-fills the code and skips to the credentials step.
  useEffect(() => {
    if (!params.orgCode || autoDiscovered.current) return;
    autoDiscovered.current = true;
    const parsed = discoverByCodeForm.safeParse({ orgCode: params.orgCode });
    if (parsed.success) void discover(parsed.data);
    else setErrors(fieldErrors(parsed.error));
  }, [params.orgCode, discover]);

  // White-label: the organization's colour, logo and app name once it is known (discover `branding`).
  const branding = step !== 'org' ? org?.branding : undefined;
  useEffect(() => {
    if (!branding?.primaryColor) return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(brandVars(branding.primaryColor))) root.style.setProperty(k, v);
    return () => {
      for (const [k, v] of Object.entries(brandVars(DEFAULT_BRAND))) root.style.setProperty(k, v);
    };
  }, [branding?.primaryColor]);
  const brandName = branding?.appName ?? undefined;

  if (status === 'authenticated' && user) return <Navigate to={next ?? tenantHome(user)} replace />;

  const finish = async (tokens: unknown) => {
    const parsed = tokenResponseSchema.parse(tokens);
    const me = await tenantAuth.establish(parsed);
    navigate(next ?? tenantHome(me), { replace: true });
  };

  const submitOrg = (e: FormEvent) => {
    e.preventDefault();
    reset();
    const parsed = byEmail ? discoverByEmailForm.safeParse({ email: workEmail }) : discoverByCodeForm.safeParse({ orgCode });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    void discover(parsed.data);
  };

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    const parsed = passwordLoginForm.safeParse({ identifier, password });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await tenantAuth.anon.post('/auth/password/login', { orgCode, ...parsed.data }, { idempotencyKey: false });
      await finish(res.data);
    } catch (err) {
      setPassword('');
      fail(err);
    }
  };

  const requestOtp = async (e?: FormEvent, isResend = false) => {
    e?.preventDefault();
    reset();
    const parsed = otpRequestForm.safeParse({ mobile });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await tenantAuth.anon.post(isResend ? '/auth/otp/resend' : '/auth/otp/request', { orgCode, mobile: parsed.data.mobile }, { schema: otpSentSchema, idempotencyKey: false });
      resend.start(res.data.resendAfterSeconds);
      setOtpTtl(res.data.expiresInSeconds);
      setStep('otp');
      if (isResend) setNotice(t('auth.org.codeResent'));
      setBusy(false);
    } catch (err) {
      fail(err);
    }
  };

  const verifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    const parsed = otpVerifyForm.safeParse({ otp });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await tenantAuth.anon.post('/auth/otp/verify', { orgCode, mobile, otp: parsed.data.otp }, { idempotencyKey: false });
      await finish(res.data);
    } catch (err) {
      setOtp('');
      fail(err);
    }
  };

  const methods = (org?.loginMethods ?? []).filter((m): m is Method => m === 'PASSWORD' || m === 'OTP');
  const restoring = status === 'loading';

  return (
    <AuthLayout
      brand={brandName}
      logo={brandName ? brandName.slice(0, 2).toUpperCase() : undefined}
      logoUrl={branding?.logoUrl}
      title={org ? org.tenantName : t('auth.org.title')}
      subtitle={org ? `${t('auth.org.codeLabel')}: ${org.orgCode}` : t('auth.tagline')}
      footer={
        <>
          <FooterLink to="/sa/login">{t('auth.org.platformLink')}</FooterLink>
          {isMockMode && <FooterLink to="/">{t('common.portalHome')}</FooterLink>}
        </>
      }
    >
      <SignedOutNotice reason={reason} />
      {restoring || (busy && step === 'org' && params.orgCode && !org) ? (
        <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-ink-3" role="status">
          <Spinner /> {restoring ? t('auth.restoring') : t('common.loading')}
        </div>
      ) : step === 'org' ? (
        <form className="space-y-3" onSubmit={submitOrg} noValidate>
          {byEmail ? (
            <TextField label={t('auth.org.emailLabel')} hint={t('auth.org.emailHint')} type="email" autoComplete="email" value={workEmail} onChange={setWorkEmail} error={errors.email} placeholder={t('auth.org.emailPlaceholder')} autoFocus />
          ) : (
            <TextField label={t('auth.org.codeLabel')} hint={t('auth.org.codeHint')} value={orgCode} onChange={(v) => setOrgCode(v.toUpperCase())} error={errors.orgCode} placeholder={t('auth.org.codePlaceholder')} className="font-mono uppercase" autoComplete="organization" autoFocus maxLength={32} />
          )}
          <AuthErrorCallout error={apiError} rateLimited="auth.err.RATE_LIMITED.orgLookup" />
          <Button type="submit" variant="primary" block icon={Building2} loading={busy}>
            {t('auth.org.continue')}
          </Button>
          <button
            type="button"
            className="inline-flex min-h-6 items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline"
            onClick={() => {
              setByEmail((b) => !b);
              reset();
            }}
          >
            <Mail size={13} aria-hidden /> {byEmail ? t('auth.org.useCode') : t('auth.org.useEmail')}
          </button>
        </form>
      ) : step === 'creds' ? (
        <div className="space-y-3">
          <div>
            <BackTo
              label={t('auth.org.change')}
              onClick={() => {
                reset();
                setOrg(null);
                setStep('org');
                if (params.orgCode) navigate('/login', { replace: true });
              }}
            />
          </div>
          {methods.length === 0 && <p className="text-[13px] text-ink-2">{t('auth.org.noOtherMethods')}</p>}
          {/* The method switch sits on its own row, under "Change organization". */}
          {methods.length > 1 && (
            <div>
            <Segmented ariaLabel={t('auth.org.method')}
              size="sm"
              value={method}
              onChange={(m) => {
                setMethod(m);
                reset();
              }}
              options={[
                { key: 'PASSWORD', label: t('auth.org.methodPassword'), icon: KeyRound },
                { key: 'OTP', label: t('auth.org.methodOtp'), icon: MessageSquareText },
              ]}
            />
            </div>
          )}
          {method === 'PASSWORD' && methods.includes('PASSWORD') && (
            <form className="space-y-3" onSubmit={submitPassword} noValidate>
              <TextField label={t('auth.org.identifierLabel')} value={identifier} onChange={setIdentifier} error={errors.identifier} placeholder={t('auth.org.identifierPlaceholder')} autoComplete="username" autoFocus />
              <TextField label={t('auth.org.passwordLabel')} type="password" value={password} onChange={setPassword} error={errors.password} autoComplete="current-password" />
              <AuthErrorCallout error={apiError} onCountdown={setBlocked} busy="auth.err.SERVER_BUSY.password" />
              <Button type="submit" variant="primary" block icon={Lock} loading={busy} disabled={blocked}>
                {t('auth.org.signIn')}
              </Button>
              <p className="text-right text-xs">
                <Link to={`/login/forgot?org=${encodeURIComponent(orgCode)}`} className="inline-flex min-h-6 items-center font-medium text-brand-700 hover:underline">
                  {t('auth.org.forgot')}
                </Link>
              </p>
            </form>
          )}
          {method === 'OTP' && methods.includes('OTP') && (
            <form className="space-y-3" onSubmit={(e) => void requestOtp(e)} noValidate>
              <TextField label={t('auth.org.mobileLabel')} type="tel" inputMode="numeric" value={mobile} onChange={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))} error={errors.mobile} placeholder={t('auth.org.mobilePlaceholder')} autoComplete="tel-national" autoFocus />
              <AuthErrorCallout error={apiError} onCountdown={setBlocked} notFound="auth.err.NOT_FOUND.mobile" />
              <Button type="submit" variant="primary" block icon={MessageSquareText} loading={busy} disabled={blocked}>
                {t('auth.org.sendCode')}
              </Button>
            </form>
          )}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={verifyOtp} noValidate>
          <div>
            <BackTo
              label={maskMobile(mobile)}
              onClick={() => {
                reset();
                setOtp('');
                setStep('creds');
              }}
            />
          </div>
          <TextField
            label={t('auth.org.otpLabel', { mobile: maskMobile(mobile) })}
            hint={otpTtl ? t('auth.org.otpHint', { time: fmtSeconds(otpTtl) }) : undefined}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={otp}
            onChange={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))}
            error={errors.otp}
            className="tabular tracking-[0.4em]"
            autoFocus
          />
          {notice && !apiError && (
            <p className="text-xs text-emerald-700" role="status">
              {notice}
            </p>
          )}
          <AuthErrorCallout error={apiError} onCountdown={setBlocked} notFound="auth.err.NOT_FOUND.mobile" busy="auth.err.SERVER_BUSY.otp" />
          <Button type="submit" variant="primary" block icon={Lock} loading={busy} disabled={blocked}>
            {t('auth.org.verify')}
          </Button>
          <div className="flex justify-center">
            <Button variant="link" size="sm" disabled={resend.active || busy} onClick={() => void requestOtp(undefined, true)} data-testid="otp-resend">
              {resend.active ? t('auth.org.resendIn', { time: fmtSeconds(resend.remaining) }) : t('auth.org.resend')}
            </Button>
          </div>
        </form>
      )}
      <DevCredentials items={MOCK_DEV_HINTS.tenant} />
    </AuthLayout>
  );
}
