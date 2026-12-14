/** Password-policy texts built from the effective policy (never hard-coded numbers). */
import { getLocale, t } from '@/i18n';
import { DEFAULT_PASSWORD_POLICY, type PasswordPolicy } from './schemas';

/** "Use at least 10 characters, an upper-case letter and a digit." */
export function passwordPolicyHint(policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): string {
  const parts = [t('auth.policy.min', { n: policy.minLength })];
  if (policy.upper) parts.push(t('auth.policy.upper'));
  if (policy.lower) parts.push(t('auth.policy.lower'));
  if (policy.digit) parts.push(t('auth.policy.digit'));
  if (policy.special) parts.push(t('auth.policy.special'));
  return t('auth.policy', { rules: new Intl.ListFormat(getLocale(), { style: 'long', type: 'conjunction' }).format(parts) });
}

/** Field error for the new-password input: fills the policy's minimum into `auth.v.pwMin`. */
export function passwordFieldError(error: string | undefined, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): string | undefined {
  return error === 'auth.v.pwMin' ? t('auth.v.pwMin', { n: policy.minLength }) : error;
}
