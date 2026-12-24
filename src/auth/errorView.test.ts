import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api';
import { authErrorView } from './errorView';
import { fmtSeconds, interpolate, t } from '@/i18n';

const err = (code: string, details?: unknown, status = 400) => new ApiError({ code, message: code, details, status });

describe('auth error view', () => {
  it('shows a lockout countdown from retryAfterSeconds', () => {
    const v = authErrorView(err('ACCOUNT_LOCKED', { retryAfterSeconds: 900 }, 423));
    expect(v.retryAfterSeconds).toBe(900);
    expect(v.message).toContain('{time}');
    expect(v.doneMessage).toBe(t('auth.err.ACCOUNT_LOCKED.done'));
  });

  it('explains a suspended organization by status', () => {
    expect(authErrorView(err('TENANT_SUSPENDED', { status: 'EXPIRED' })).message).toBe(t('auth.err.TENANT_SUSPENDED.EXPIRED'));
    expect(authErrorView(err('TENANT_SUSPENDED', { status: 'ARCHIVED' })).message).toBe(t('auth.err.TENANT_SUSPENDED.ARCHIVED'));
    expect(authErrorView(err('TENANT_SUSPENDED')).message).toBe(t('auth.err.TENANT_SUSPENDED.SUSPENDED'));
  });

  it('tells a mobile-only user to use the app, and a platform user to use the web', () => {
    expect(authErrorView(err('CHANNEL_NOT_ALLOWED')).message).toMatch(/mobile app/);
    expect(authErrorView(err('CHANNEL_NOT_ALLOWED'), 'platform').message).toMatch(/web console/);
  });

  it('covers credentials, inactive, rate limit, network and unknown errors', () => {
    expect(authErrorView(err('INVALID_CREDENTIALS')).message).toBe(t('auth.err.INVALID_CREDENTIALS'));
    expect(authErrorView(err('ACCOUNT_INACTIVE')).message).toBe(t('auth.err.ACCOUNT_INACTIVE'));
    expect(authErrorView(err('RATE_LIMITED', { retryAfterSeconds: 20 })).retryAfterSeconds).toBe(20);
    expect(authErrorView(err('RATE_LIMITED')).retryAfterSeconds).toBeUndefined();
    expect(authErrorView(err('NETWORK_ERROR')).title).toBe(t('auth.err.NETWORK.title'));
    expect(authErrorView(err('PASSWORD_POLICY_FAILED', { rules: ['auth.v.pwDigit', 'Custom rule'] })).rules).toEqual([t('auth.v.pwDigit'), 'Custom rule']);
    expect(authErrorView(new Error('boom')).title).toBe(t('auth.err.generic.title'));
  });

  it('never shows server English for VALIDATION_FAILED and fills the minimum length when known', () => {
    expect(authErrorView(err('VALIDATION_FAILED')).message).toBe(t('auth.err.VALIDATION_FAILED'));
    expect(authErrorView(err('PASSWORD_POLICY_FAILED', { rules: ['minLength', 'upper'] })).rules).toEqual([t('auth.v.pwShort'), t('auth.v.pwUpper')]);
    expect(authErrorView(err('PASSWORD_POLICY_FAILED', { rules: ['minLength'], minLength: 10 })).rules).toEqual(['Use at least 10 characters.']);
  });

  it('formats countdowns and interpolates messages', () => {
    expect(fmtSeconds(45)).toBe('45 s');
    expect(fmtSeconds(900)).toBe('15 min');
    expect(fmtSeconds(65)).toBe('1 min 05 s');
    expect(interpolate('Hi {name} {x}', { name: 'A' })).toBe('Hi A {x}');
  });

  it('says a busy server in plain words (503 INTERNAL_ERROR + SERVER_BUSY), also through the platform view', async () => {
    const busy = err('INTERNAL_ERROR', { reason: 'SERVER_BUSY', retryAfterSeconds: 2 }, 503);
    expect(authErrorView(busy)).toMatchObject({ code: 'SERVER_BUSY', tone: 'warning', message: 'The server is busy, try again in a moment.' });
    const { platformErrorView } = await import('@/features/platform/errors');
    expect(platformErrorView(busy).message).toBe('The server is busy, try again in a moment.');
    // another 503 or a 500 is not "busy"
    expect(authErrorView(err('INTERNAL_ERROR', undefined, 500)).code).toBe('INTERNAL_ERROR');
  });
});
