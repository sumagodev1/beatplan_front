import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api';
import { t } from '@/i18n';
import { channelLabel, describeAgent, errorText, methodLabel } from './api';

const err = (code: string, retryAfterSeconds?: number) => new ApiError({ code, message: code, status: 429, details: retryAfterSeconds ? { retryAfterSeconds } : undefined });

describe('security api texts', () => {
  it('formats the wait into one-line error toasts, or drops it cleanly', () => {
    expect(errorText(err('RATE_LIMITED', 90))).toBe('Too many requests. Try again in 1 min 30 s.');
    expect(errorText(err('RATE_LIMITED'))).toBe(t('auth.err.RATE_LIMITED.now'));
    expect(errorText(err('RATE_LIMITED'))).not.toContain('{time}');
  });

  it('labels channels and methods, and unknown user agents', () => {
    expect(channelLabel('MOBILE')).toBe('Mobile app');
    expect(channelLabel('KIOSK')).toBe('KIOSK');
    expect(channelLabel(null)).toBe('—');
    expect(methodLabel('OTP')).toBe('One-time code');
    expect(describeAgent('curl/8.0')).toBe(t('sessions.unknownBrowser'));
  });
});
