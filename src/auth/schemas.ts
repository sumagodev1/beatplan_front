/**
 * Zod schemas for Phase 2 auth (PHASE2_CONTRACT.md): form validation (messages are i18n keys,
 * translated at render time) and response shapes the client relies on.
 */
import { z } from 'zod';
import type { MessageKey } from '@/i18n';

const msg = (k: MessageKey) => k;

/* ---------------- form inputs ---------------- */
export const orgCodeSchema = z
  .string()
  .trim()
  .min(2, msg('auth.v.orgCode'))
  .max(32, msg('auth.v.orgCode'))
  .regex(/^[A-Za-z0-9_-]+$/, msg('auth.v.orgCode'))
  .transform((s) => s.toUpperCase());

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email(msg('auth.v.email')));
export const mobileSchema = z.string().trim().regex(/^[6-9]\d{9}$/, msg('auth.v.mobile'));
export const otpSchema = z.string().trim().regex(/^\d{6}$/, msg('auth.v.otp'));

/** Effective password policy (tenant / platform data; DiscoverResponse.passwordPolicy). */
export const passwordPolicySchema = z.object({
  minLength: z.number().int().positive(),
  upper: z.boolean(),
  lower: z.boolean(),
  digit: z.boolean(),
  special: z.boolean(),
});
export type PasswordPolicy = z.infer<typeof passwordPolicySchema>;

/** Used only until the server tells us the effective policy: min 8, upper, lower, digit. */
export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = { minLength: 8, upper: true, lower: true, digit: true, special: false };

/**
 * Platform (Super Admin) password policy defaults — mirrors DEFAULT_PLATFORM_PASSWORD_POLICY in
 * beatplan_back/src/security/security-policy.ts (min 10, upper, lower, digit, special). There is no endpoint that
 * publishes the platform policy, so the server's PASSWORD_POLICY_FAILED rules stay authoritative.
 */
export const PLATFORM_PASSWORD_POLICY: PasswordPolicy = { minLength: 10, upper: true, lower: true, digit: true, special: true };

/** New-password rules built from the policy (same character classes as the backend check). */
export function newPasswordSchemaFor(policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY) {
  let s = z.string().min(policy.minLength, msg('auth.v.pwMin')).max(128, msg('auth.v.pwMin'));
  if (policy.upper) s = s.regex(/\p{Lu}/u, msg('auth.v.pwUpper'));
  if (policy.lower) s = s.regex(/\p{Ll}/u, msg('auth.v.pwLower'));
  if (policy.digit) s = s.regex(/\d/, msg('auth.v.pwDigit'));
  if (policy.special) s = s.regex(/[^\p{L}\d]/u, msg('auth.v.pwSpecial'));
  return s;
}

export const newPasswordSchema = newPasswordSchemaFor();

export const discoverByCodeForm = z.object({ orgCode: orgCodeSchema });
export const discoverByEmailForm = z.object({ email: emailSchema });

export const passwordLoginForm = z.object({
  identifier: z.string().trim().min(3, msg('auth.v.identifier')).max(128, msg('auth.v.identifier')),
  password: z.string().min(1, msg('auth.v.password')).max(128, msg('auth.v.password')),
});

export const otpRequestForm = z.object({ mobile: mobileSchema });
export const otpVerifyForm = z.object({ otp: otpSchema });

export const platformLoginForm = z.object({
  email: emailSchema,
  password: z.string().min(1, msg('auth.v.password')).max(128, msg('auth.v.password')),
});

const passwordsMatch = (v: { newPassword: string; confirmPassword: string }) => v.newPassword === v.confirmPassword;
const mismatch = { path: ['confirmPassword'], message: msg('auth.v.pwMatch') };

export const tenantForgotForm = z.object({ orgCode: orgCodeSchema, mobile: mobileSchema });
export const tenantResetFormFor = (policy?: PasswordPolicy) => z.object({ otp: otpSchema, newPassword: newPasswordSchemaFor(policy), confirmPassword: z.string() }).refine(passwordsMatch, mismatch);
export const tenantResetForm = tenantResetFormFor();
export const platformForgotForm = z.object({ email: emailSchema });
export const platformResetFormFor = (policy?: PasswordPolicy) => z.object({ newPassword: newPasswordSchemaFor(policy), confirmPassword: z.string() }).refine(passwordsMatch, mismatch);
export const platformResetForm = platformResetFormFor(PLATFORM_PASSWORD_POLICY);
/** Profile → change password (POST /auth/password/change {currentPassword, newPassword}). */
export const changePasswordFormFor = (policy?: PasswordPolicy) =>
  z
    .object({ currentPassword: z.string().min(1, msg('auth.v.currentPassword')).max(128, msg('auth.v.currentPassword')), newPassword: newPasswordSchemaFor(policy), confirmPassword: z.string() })
    .refine(passwordsMatch, mismatch)
    .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: msg('auth.v.pwSame') });

export const revokeDeviceForm = z.object({ reason: z.string().trim().min(3, msg('auth.v.reason')).max(500, msg('auth.v.reason')), wipe: z.boolean() });

/** Flatten zod issues into `{ field: i18nKey }` (first issue per field wins). */
export function fieldErrors(error: z.ZodError): Record<string, MessageKey> {
  const out: Record<string, MessageKey> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!(key in out)) out[key] = issue.message as MessageKey;
  }
  return out;
}

/* ---------------- responses ---------------- */
export const tokenResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const discoverResponseSchema = z.object({
  tenantName: z.string(),
  orgCode: z.string(),
  loginMethods: z.array(z.string()),
  passwordPolicy: passwordPolicySchema.optional(),
  /** Phase 3: tenant branding for the credentials step (logo, colour) and country. */
  branding: z.object({ primaryColor: z.string(), secondaryColor: z.string().nullable(), logoUrl: z.string().nullable(), appName: z.string().nullable() }).optional(),
  country: z.string().optional(),
});
export type DiscoverResponse = z.infer<typeof discoverResponseSchema>;

export const otpSentSchema = z.object({ resendAfterSeconds: z.number().int().nonnegative(), expiresInSeconds: z.number().int().nonnegative() });
export type OtpSent = z.infer<typeof otpSentSchema>;

export const platformUserSchema = z.object({ id: z.string(), name: z.string(), email: z.string(), roles: z.array(z.string()) });
export type PlatformUser = z.infer<typeof platformUserSchema>;
export const platformLoginResponseSchema = tokenResponseSchema.extend({ user: platformUserSchema });

const posLabels = z.object({ en: z.string().nullish(), hi: z.string().nullish(), mr: z.string().nullish() });
/** A primary position in a hierarchy tree with its path from the top (`/auth/me` → hierarchy). */
export const hierarchyPositionSchema = z.object({
  nodeId: z.string(),
  nodeName: z.string(),
  nodeCode: z.string(),
  levelLabel: posLabels,
  breadcrumb: z.array(z.object({ id: z.string(), name: z.string(), levelLabel: posLabels })),
});
/** Organization display formats on `/auth/me` (§11.9: every signed-in user, web and mobile — the primary path). */
export const orgDisplayFormatsSchema = z
  .object({
    timezone: z.string(),
    dateFormat: z.string(),
    timeFormat: z.string(),
    currency: z.string(),
    locale: z.string(),
    language: z.string(),
    distanceUnit: z.string(),
    weekStart: z.number(),
  })
  .loose();
export type OrgDisplayFormats = z.infer<typeof orgDisplayFormatsSchema>;
export const tenantMeSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    mobile: z.string().nullish(),
    email: z.string().nullish(),
    employeeCode: z.string().nullish(),
    profileConfirmedAt: z.string().nullish(),
  }),
  /** §11.10.2: `timezone` (IANA) — the organization day for the form engine (optional for an older server). */
  tenant: z.object({
    id: z.string(),
    name: z.string(),
    orgCode: z.string(),
    status: z.string(),
    timezone: z.string().optional(),
    /** §11.9: the organization's display formats, readable by every user. */
    formats: orgDisplayFormatsSchema,
  }),
  channels: z.array(z.string()),
  roles: z.array(z.object({ key: z.string(), name: z.string(), dataScope: z.string().optional(), scopeMaxDepth: z.number().nullish() })),
  /** Phase 4 (§8): effective permissions, data scope and authorization version; absent on a Phase 3 backend. */
  permissions: z.array(z.string()).optional(),
  dataScope: z.string().optional(),
  authzVersion: z.number().optional(),
  /** Audit close-out (CR-006): the scope of each effective permission. */
  scopesByPermission: z.record(z.string(), z.object({ dataScope: z.string(), maxDepth: z.number().nullable() })).optional(),
  /** Phase 5 (PHASE5_CONTRACT §8): the caller's primary positions (read by the mobile header; optional on the web). */
  hierarchy: z.object({ reporting: hierarchyPositionSchema.nullable(), territory: hierarchyPositionSchema.nullable() }).nullish(),
  /** Phase 7 (PHASE7_CONTRACT §11.2): the caller's employee profile (codes → labels via masters; read by the mobile app). */
  employeeProfile: z.record(z.string(), z.unknown()).nullish(),
});
export type TenantMe = z.infer<typeof tenantMeSchema>;
/** Phase 6 review H1 / §11.10.2: the organization's IANA time zone from `/auth/me` (null from an older server). */
export function tenantTimeZoneOf(me: TenantMe): string | null {
  return me.tenant.timezone || null;
}

export const sessionSchema = z.object({
  id: z.string(),
  channel: z.string().nullish(),
  deviceId: z.string().nullish(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullish(),
  ip: z.string().nullish(),
  userAgent: z.string().nullish(),
  current: z.boolean().optional(),
  // Admin session rows (C2): the signed-in user.
  userId: z.string().optional(),
  method: z.string().nullish(),
  user: z.object({ id: z.string(), name: z.string(), employeeCode: z.string().nullish() }).optional(),
});
export type SessionInfo = z.infer<typeof sessionSchema>;
export const sessionListSchema = z.array(sessionSchema);

/** §13.B7a-3 `DeviceLimit`: the smaller of the person's policy value and the plan's limit (null = none in the plan). */
export const DEVICE_LIMIT_SOURCES = ['DEFAULT', 'ORG', 'ROLE', 'USER'] as const;
export const deviceLimitSchema = z.object({
  maxDevices: z.number(),
  policyLimit: z.number(),
  entitlementLimit: z.number().nullable(),
  policySource: z.enum(DEVICE_LIMIT_SOURCES).or(z.string()),
});
export type DeviceLimit = z.infer<typeof deviceLimitSchema>;

export const deviceSchema = z.object({
  id: z.string(),
  user: z.object({ id: z.string(), name: z.string(), employeeCode: z.string().nullish() }),
  platform: z.string(),
  model: z.string().nullish(),
  osVersion: z.string().nullish(),
  appVersion: z.string().nullish(),
  appBuild: z.number().nullish(),
  status: z.string(),
  lastSeenAt: z.string().nullish(),
  createdAt: z.string(),
  revokedAt: z.string().nullish(),
  revokeReason: z.string().nullish(),
  /** A wipe order is pending for this (revoked) device (C1); shown as a badge, not a status. */
  wipeRequested: z.boolean().default(false),
  /** §13.B7a-3: the person's effective device limit (an older server sends none). */
  deviceLimit: deviceLimitSchema.nullish(),
  // Optional extras (mock / later phases): integrity flags.
  rooted: z.boolean().optional(),
  mockLocationDetected: z.boolean().optional(),
});
export type DeviceInfo = z.infer<typeof deviceSchema>;
export const deviceListSchema = z.array(deviceSchema);

/** Device statuses (C1): wipe is a flag (`wipeRequested`), never a status. */
export const DEVICE_STATUSES = ['ACTIVE', 'REVOKED', 'BLOCKED'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** Login history row (C3): `createdAt`, `failureReason`, masked `identifier`. */
export const loginHistorySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  identifier: z.string().nullish(),
  success: z.boolean(),
  method: z.string().nullish(),
  channel: z.string().nullish(),
  ip: z.string().nullish(),
  userAgent: z.string().nullish(),
  deviceId: z.string().nullish(),
  failureReason: z.string().nullish(),
});
export type LoginHistoryEntry = z.infer<typeof loginHistorySchema>;
export const loginHistoryListSchema = z.array(loginHistorySchema);
