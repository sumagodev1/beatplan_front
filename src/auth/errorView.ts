/** Turns an auth API error into what the sign-in pages show (title, message, countdown). */
import { ApiError, isServerBusy } from '@/api';
import { t, type MessageKey } from '@/i18n';

export interface AuthErrorView {
  code: string;
  title: string;
  /** Message; `{time}` is replaced by the live countdown when `retryAfterSeconds` is set. */
  message: string;
  /** Message once the countdown reaches zero. */
  doneMessage?: string;
  retryAfterSeconds?: number;
  tone: 'danger' | 'warning';
  /** Field-level errors from the server (VALIDATION_FAILED / PASSWORD_POLICY_FAILED). */
  rules?: string[];
}

/** `notFound` overrides the NOT_FOUND message (e.g. an unregistered mobile on OTP request). */
export function authErrorView(e: unknown, realm: 'platform' | 'tenant' = 'tenant', notFound?: MessageKey): AuthErrorView {
  const err = e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) });
  const retry = err.retryAfterSeconds;
  // beatplan_back P11-K13: 503 INTERNAL_ERROR + SERVER_BUSY — nothing was done; the same action can be tried again soon.
  if (isServerBusy(err)) return { code: 'SERVER_BUSY', tone: 'warning', title: t('auth.err.SERVER_BUSY.title'), message: t('auth.err.SERVER_BUSY') };
  switch (err.code) {
    case 'INVALID_CREDENTIALS':
      return { code: err.code, tone: 'danger', title: t('auth.err.INVALID_CREDENTIALS.title'), message: t('auth.err.INVALID_CREDENTIALS') };
    case 'ACCOUNT_LOCKED':
      return { code: err.code, tone: 'danger', title: t('auth.err.ACCOUNT_LOCKED.title'), message: t('auth.err.ACCOUNT_LOCKED', { time: '{time}' }), doneMessage: t('auth.err.ACCOUNT_LOCKED.done'), retryAfterSeconds: retry ?? 15 * 60 };
    case 'ACCOUNT_INACTIVE':
      return { code: err.code, tone: 'danger', title: t('auth.err.ACCOUNT_INACTIVE.title'), message: t('auth.err.ACCOUNT_INACTIVE') };
    case 'TENANT_SUSPENDED': {
      const status = String((err.details as { status?: string } | undefined)?.status ?? 'SUSPENDED').toUpperCase();
      const key = (['SUSPENDED', 'EXPIRED', 'ARCHIVED'].includes(status) ? `auth.err.TENANT_SUSPENDED.${status}` : 'auth.err.TENANT_SUSPENDED.SUSPENDED') as MessageKey;
      return { code: err.code, tone: 'danger', title: t('auth.err.TENANT_SUSPENDED.title'), message: t(key) };
    }
    case 'CHANNEL_NOT_ALLOWED':
      return { code: err.code, tone: 'warning', title: t('auth.err.CHANNEL_NOT_ALLOWED.title'), message: realm === 'platform' ? t('auth.err.CHANNEL_NOT_ALLOWED.platform') : t('auth.err.CHANNEL_NOT_ALLOWED') };
    case 'RATE_LIMITED':
      return retry
        ? { code: err.code, tone: 'warning', title: t('auth.err.RATE_LIMITED.title'), message: t('auth.err.RATE_LIMITED', { time: '{time}' }), doneMessage: t('auth.err.RATE_LIMITED.now'), retryAfterSeconds: retry }
        : { code: err.code, tone: 'warning', title: t('auth.err.RATE_LIMITED.title'), message: t('auth.err.RATE_LIMITED.now') };
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
      return { code: err.code, tone: 'warning', title: t('auth.err.NETWORK.title'), message: t('auth.err.NETWORK') };
    case 'NOT_FOUND':
      return { code: err.code, tone: 'danger', title: t('auth.err.INVALID_CREDENTIALS.title'), message: t(notFound ?? 'auth.err.NOT_FOUND') };
    case 'PASSWORD_POLICY_FAILED': {
      const rules = (err.details as { rules?: unknown } | undefined)?.rules;
      return { code: err.code, tone: 'danger', title: t('auth.err.generic.title'), message: t('auth.err.PASSWORD_POLICY_FAILED'), rules: Array.isArray(rules) ? rules.map((r) => translateRule(String(r), (err.details as { minLength?: unknown } | undefined)?.minLength)) : undefined };
    }
    case 'DEVICE_LIMIT_REACHED':
      return { code: err.code, tone: 'danger', title: t('auth.err.generic.title'), message: t('auth.err.DEVICE_LIMIT_REACHED') };
    case 'MAINTENANCE_BLOCKED':
      return { code: err.code, tone: 'warning', title: t('auth.err.generic.title'), message: t('auth.err.MAINTENANCE_BLOCKED') };
    case 'VALIDATION_FAILED':
      return { code: err.code, tone: 'danger', title: t('auth.err.generic.title'), message: t('auth.err.VALIDATION_FAILED') };
    default:
      return { code: err.code, tone: 'danger', title: t('auth.err.generic.title'), message: t('auth.err.generic', { ref: err.requestId ?? err.code }) };
  }
}

/** Server rules are rule keys (minLength, upper…), i18n keys or plain text. */
const RULE_KEYS: Record<string, MessageKey> = { upper: 'auth.v.pwUpper', lower: 'auth.v.pwLower', digit: 'auth.v.pwDigit', special: 'auth.v.pwSpecial' };

function translateRule(rule: string, minLength?: unknown): string {
  if (rule === 'minLength' || rule === 'auth.v.pwMin') return typeof minLength === 'number' ? t('auth.v.pwMin', { n: minLength }) : t('auth.v.pwShort');
  if (RULE_KEYS[rule]) return t(RULE_KEYS[rule]);
  return rule.startsWith('auth.') ? t(rule as MessageKey) : rule;
}
