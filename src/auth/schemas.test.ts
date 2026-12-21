import { describe, expect, it } from 'vitest';
import { passwordFieldError, passwordPolicyHint } from './passwordPolicy';
import {
  discoverByCodeForm,
  discoverByEmailForm,
  discoverResponseSchema,
  fieldErrors,
  newPasswordSchema,
  newPasswordSchemaFor,
  otpRequestForm,
  otpVerifyForm,
  passwordLoginForm,
  platformLoginForm,
  platformResetForm,
  revokeDeviceForm,
  tenantMeSchema,
  tenantResetForm,
  tokenResponseSchema,
} from './schemas';

describe('auth form schemas', () => {
  it('normalises the organization code and rejects bad ones', () => {
    expect(discoverByCodeForm.parse({ orgCode: ' demo ' })).toEqual({ orgCode: 'DEMO' });
    for (const bad of ['', 'x', 'has space', 'a'.repeat(33), 'bad!']) {
      const r = discoverByCodeForm.safeParse({ orgCode: bad });
      expect(r.success).toBe(false);
      if (!r.success) expect(fieldErrors(r.error).orgCode).toBe('auth.v.orgCode');
    }
  });

  it('validates the work e-mail used for discovery', () => {
    expect(discoverByEmailForm.parse({ email: ' Admin@Demo.Local ' })).toEqual({ email: 'admin@demo.local' });
    expect(discoverByEmailForm.safeParse({ email: 'nope' }).success).toBe(false);
  });

  it('requires identifier + password, a 10-digit mobile and a 6-digit OTP', () => {
    const r = passwordLoginForm.safeParse({ identifier: '', password: '' });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toEqual({ identifier: 'auth.v.identifier', password: 'auth.v.password' });
    expect(otpRequestForm.safeParse({ mobile: '9876543210' }).success).toBe(true);
    expect(otpRequestForm.safeParse({ mobile: '1234567890' }).success).toBe(false);
    expect(otpRequestForm.safeParse({ mobile: '98765' }).success).toBe(false);
    expect(otpVerifyForm.safeParse({ otp: '123456' }).success).toBe(true);
    expect(otpVerifyForm.safeParse({ otp: '12345' }).success).toBe(false);
    expect(platformLoginForm.safeParse({ email: 'superadmin@beatplan.local', password: 'x' }).success).toBe(true);
  });

  it('enforces the default password policy rule by rule', () => {
    const msgs = (pw: string) => {
      const r = newPasswordSchema.safeParse(pw);
      return r.success ? [] : r.error.issues.map((i) => i.message);
    };
    expect(msgs('Demo@1234')).toEqual([]);
    expect(msgs('short1A')).toContain('auth.v.pwMin');
    expect(msgs('alllowercase1')).toContain('auth.v.pwUpper');
    expect(msgs('ALLUPPERCASE1')).toContain('auth.v.pwLower');
    expect(msgs('NoDigitsHere')).toContain('auth.v.pwDigit');
  });

  it('builds the new-password rules from the effective policy', () => {
    const policy = { minLength: 10, upper: false, lower: true, digit: true, special: true };
    const msgs = (pw: string) => {
      const r = newPasswordSchemaFor(policy).safeParse(pw);
      return r.success ? [] : r.error.issues.map((i) => i.message);
    };
    expect(msgs('lower1#case')).toEqual([]);
    expect(msgs('short1#')).toEqual(['auth.v.pwMin']);
    expect(msgs('nospecial12')).toEqual(['auth.v.pwSpecial']);
    expect(passwordPolicyHint(policy)).toBe('Use at least 10 characters, a lower-case letter, a digit, and a special character.');
    expect(passwordFieldError('auth.v.pwMin', policy)).toBe('Use at least 10 characters.');
    expect(passwordPolicyHint()).toBe('Use at least 8 characters, an upper-case letter, a lower-case letter, and a digit.');
    expect(discoverResponseSchema.parse({ tenantName: 'X', orgCode: 'X', loginMethods: [], passwordPolicy: policy }).passwordPolicy).toEqual(policy);
  });

  it('checks that the confirmation matches on both reset forms', () => {
    const r = tenantResetForm.safeParse({ otp: '123456', newPassword: 'Secret123', confirmPassword: 'Secret124' });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toEqual({ confirmPassword: 'auth.v.pwMatch' });
    expect(platformResetForm.safeParse({ newPassword: 'Secret#2027', confirmPassword: 'Secret#2027' }).success).toBe(true);
    // Platform policy defaults: min 10 and a special character (beatplan_back security-policy.ts).
    const weak = platformResetForm.safeParse({ newPassword: 'Secret1234', confirmPassword: 'Secret1234' });
    expect(weak.success).toBe(false);
    if (!weak.success) expect(fieldErrors(weak.error).newPassword).toBe('auth.v.pwSpecial');
  });

  it('requires a revoke reason', () => {
    expect(revokeDeviceForm.safeParse({ reason: ' ', wipe: true }).success).toBe(false);
    expect(revokeDeviceForm.parse({ reason: 'Phone lost', wipe: true })).toEqual({ reason: 'Phone lost', wipe: true });
  });

  it('parses contract responses', () => {
    expect(tokenResponseSchema.safeParse({ accessToken: 'a', refreshToken: 'r', expiresIn: 900 }).success).toBe(true);
    expect(tokenResponseSchema.safeParse({ accessToken: 'a', expiresIn: 900 }).success).toBe(false);
    const me = { user: { id: 'u', name: 'N', mobile: '9876543211', email: null, employeeCode: 'E1', profileConfirmedAt: null }, tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE', formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 1 } }, channels: ['WEB'], roles: [{ key: 'MANAGER', name: 'Manager' }] };
    expect(tenantMeSchema.parse(me).channels).toEqual(['WEB']);
  });
});
