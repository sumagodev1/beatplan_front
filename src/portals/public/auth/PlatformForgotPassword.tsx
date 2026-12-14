/** Platform password recovery: e-mail → reset link (always "sent", no enumeration). */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Mail, MailCheck } from 'lucide-react';
import { Button, Callout } from '@/components/ui';
import { t } from '@/i18n';
import { fieldErrors, mockAuth, platformAuth, platformForgotForm } from '@/auth';
import { useFocusFirstInvalid } from '@/auth/hooks';
import { AuthErrorCallout, AuthLayout, FooterLink, TextField } from './AuthUi';

export default function PlatformForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [validMinutes, setValidMinutes] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusFirstInvalid(errors);
  const [apiError, setApiError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setApiError(null);
    const parsed = platformForgotForm.safeParse({ email });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await platformAuth.anon.post<{ expiresInMinutes?: unknown }>('/platform/auth/password/forgot', parsed.data, { idempotencyKey: false });
      // Link lifetime is server policy: show it only when the response states it.
      const minutes = res.data?.expiresInMinutes;
      setValidMinutes(typeof minutes === 'number' && minutes > 0 ? minutes : null);
      setSentTo(parsed.data.email);
    } catch (err) {
      setApiError(err);
    }
    setBusy(false);
  };

  const devLink = sentTo ? mockAuth?.lastResetLink() : null;

  return (
    <AuthLayout title={t('auth.forgot.title')} subtitle={sentTo ? undefined : t('auth.forgot.platformIntro')} footer={<FooterLink to="/sa/login">{t('auth.forgot.backToLogin')}</FooterLink>}>
      {sentTo ? (
        <div className="space-y-3">
          <Callout tone="success" icon={MailCheck}>
            <span data-testid="reset-link-sent">{validMinutes ? t('auth.forgot.linkSentMinutes', { email: sentTo, minutes: validMinutes }) : t('auth.forgot.linkSent', { email: sentTo })}</span>
          </Callout>
          {devLink && (
            <Link to={devLink} className="block text-xs font-medium text-brand-700 hover:underline">
              {t('auth.forgot.mockMail')}
            </Link>
          )}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit} noValidate>
          <TextField label={t('auth.platform.emailLabel')} type="email" autoComplete="email" value={email} onChange={setEmail} error={errors.email} autoFocus />
          <AuthErrorCallout error={apiError} realm="platform" />
          <Button type="submit" variant="primary" block icon={Mail} loading={busy}>
            {t('auth.forgot.sendLink')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
