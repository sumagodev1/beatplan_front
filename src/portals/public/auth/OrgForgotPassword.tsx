/** Organization password recovery: org code + mobile → OTP → new password (PHASE2_CONTRACT §3). */
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CheckCircle2, KeyRound, MessageSquareText } from 'lucide-react';
import { Button, Callout } from '@/components/ui';
import { fmtSeconds, t } from '@/i18n';
import { maskMobile } from '@/lib/format';
import { DEFAULT_PASSWORD_POLICY, discoverResponseSchema, fieldErrors, MOCK_DEV_HINTS, otpSentSchema, passwordFieldError, passwordPolicyHint, tenantAuth, tenantForgotForm, tenantResetFormFor, type PasswordPolicy } from '@/auth';
import { useCountdown, useFocusFirstInvalid } from '@/auth/hooks';
import { AuthErrorCallout, AuthLayout, BackTo, DevCredentials, FooterLink, TextField } from './AuthUi';

export default function OrgForgotPassword() {
  const [search] = useSearchParams();
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [orgCode, setOrgCode] = useState((search.get('org') ?? '').toUpperCase());
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusFirstInvalid(errors);
  const [apiError, setApiError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [policy, setPolicy] = useState<PasswordPolicy>(DEFAULT_PASSWORD_POLICY);
  const resend = useCountdown();

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrors({});
    setApiError(null);
    const parsed = tenantForgotForm.safeParse({ orgCode, mobile });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await tenantAuth.anon.post('/auth/password/forgot', parsed.data, { schema: otpSentSchema, idempotencyKey: false });
      setOrgCode(parsed.data.orgCode);
      resend.start(res.data.resendAfterSeconds);
      // The password rules are tenant data: read the organization's effective policy (default until known).
      tenantAuth.anon
        .post('/auth/discover', { orgCode: parsed.data.orgCode }, { schema: discoverResponseSchema, idempotencyKey: false })
        .then((d) => setPolicy(d.data.passwordPolicy ?? DEFAULT_PASSWORD_POLICY))
        .catch(() => undefined);
      setStep('reset');
    } catch (err) {
      setApiError(err);
    }
    setBusy(false);
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setApiError(null);
    const parsed = tenantResetFormFor(policy).safeParse({ otp, newPassword, confirmPassword });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      await tenantAuth.anon.post('/auth/password/reset', { orgCode, mobile, otp: parsed.data.otp, newPassword: parsed.data.newPassword }, { idempotencyKey: false });
      setStep('done');
    } catch (err) {
      setApiError(err);
    }
    setBusy(false);
  };

  return (
    <AuthLayout title={t('auth.forgot.title')} subtitle={step === 'request' ? t('auth.forgot.orgIntro') : undefined} footer={<FooterLink to={orgCode ? `/login/${encodeURIComponent(orgCode)}` : '/login'}>{t('auth.forgot.backToLogin')}</FooterLink>}>
      {step === 'request' && (
        <form className="space-y-3" onSubmit={send} noValidate>
          <TextField label={t('auth.org.codeLabel')} value={orgCode} onChange={(v) => setOrgCode(v.toUpperCase())} error={errors.orgCode} className="font-mono uppercase" autoComplete="organization" maxLength={32} autoFocus={!orgCode} />
          <TextField label={t('auth.org.mobileLabel')} type="tel" inputMode="numeric" value={mobile} onChange={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))} error={errors.mobile} placeholder={t('auth.org.mobilePlaceholder')} autoComplete="tel-national" autoFocus={Boolean(orgCode)} />
          <AuthErrorCallout error={apiError} onCountdown={setBlocked} notFound="auth.err.NOT_FOUND.mobile" />
          <Button type="submit" variant="primary" block icon={MessageSquareText} loading={busy} disabled={blocked}>
            {t('auth.forgot.sendCode')}
          </Button>
        </form>
      )}
      {step === 'reset' && (
        <form className="space-y-3" onSubmit={submitReset} noValidate>
          <div>
            <BackTo label={maskMobile(mobile)} onClick={() => setStep('request')} />
          </div>
          <Callout tone="info">{t('auth.forgot.codeSent', { org: orgCode })}</Callout>
          <TextField label={t('auth.forgot.otpLabel')} inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))} error={errors.otp} className="tabular tracking-[0.4em]" autoFocus />
          <TextField label={t('auth.forgot.newPassword')} type="password" autoComplete="new-password" value={newPassword} onChange={setNewPassword} error={passwordFieldError(errors.newPassword, policy)} hint={passwordPolicyHint(policy)} />
          <TextField label={t('auth.forgot.confirmPassword')} type="password" autoComplete="new-password" value={confirmPassword} onChange={setConfirmPassword} error={errors.confirmPassword} />
          <AuthErrorCallout error={apiError} onCountdown={setBlocked} />
          {/* Locked / rate limited: the reset stays disabled until the countdown ends. */}
          <Button type="submit" variant="primary" block icon={KeyRound} loading={busy} disabled={blocked}>
            {t('auth.forgot.reset')}
          </Button>
          <div className="flex justify-center">
            <Button variant="link" size="sm" disabled={resend.active || busy || blocked} onClick={() => void send()}>
              {resend.active ? t('auth.org.resendIn', { time: fmtSeconds(resend.remaining) }) : t('auth.org.resend')}
            </Button>
          </div>
        </form>
      )}
      {step === 'done' && (
        <div className="space-y-3">
          <Callout tone="success" icon={CheckCircle2}>
            <span data-testid="reset-done">{t('auth.forgot.done')}</span>
          </Callout>
          <Link
            to={orgCode ? `/login/${encodeURIComponent(orgCode)}` : '/login'}
            className="flex h-9 w-full items-center justify-center rounded-lg bg-brand-600 px-3 text-sm font-medium text-brand-contrast hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          >
            {t('auth.forgot.signInNow')}
          </Link>
        </div>
      )}
      {step !== 'done' && <DevCredentials items={MOCK_DEV_HINTS.tenant.filter(([k]) => k === 'Org code' || k === 'OTP' || k === 'Manager')} />}
    </AuthLayout>
  );
}
