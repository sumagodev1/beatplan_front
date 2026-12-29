/**
 * Phase 3 contract drift guard: every platform / org-admin response schema of the web must
 *  1. declare exactly the properties the backend declares (docs/openapi.json, generated from beatplan_back), and
 *  2. accept samples generated from the backend schema — once with every nullable field filled and once with every
 *     nullable field null.
 * Samples are generated from openapi.json, so a backend change (new field, new enum value, nullability) fails here.
 * Skipped (with a message) when the backend checkout is not next to this repo.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as M from '@/features/maps/schemas';
import * as S from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 3 contract');

interface OA {
  $ref?: string;
  type?: string;
  format?: string;
  pattern?: string;
  enum?: unknown[];
  nullable?: boolean;
  allOf?: OA[];
  anyOf?: OA[];
  oneOf?: OA[];
  items?: OA;
  properties?: Record<string, OA>;
  additionalProperties?: OA | boolean;
}
const doc = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> } }) : { components: { schemas: {} } };
const all = doc.components.schemas;

function deref(s: OA): OA {
  if (s.$ref) return deref(all[s.$ref.split('/').pop()!]);
  if (s.allOf?.length === 1) return { ...deref(s.allOf[0]), nullable: s.nullable ?? deref(s.allOf[0]).nullable };
  return s;
}

const UUID = '7f1c2c50-6f0b-4d3e-9a39-2f0b6f0a1c11';
/** A value valid for the schema; `nulls` = put null in every nullable slot. */
function sample(raw: OA, nulls: boolean, depth = 0): unknown {
  const s = deref(raw);
  if (nulls && s.nullable) return null;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) {
    const nonNull = variants.map(deref).filter((v) => v.type !== 'null');
    return sample(nonNull[0] ?? {}, nulls, depth + 1);
  }
  if (s.enum) return s.enum[0];
  switch (s.type) {
    case 'string':
      if (s.format === 'uuid') return UUID;
      if (s.format === 'date-time') return '2026-12-14T10:00:00.000Z';
      if (s.pattern === '^\\d{4}-\\d{2}-\\d{2}$') return '2026-12-14';
      if (s.pattern?.includes('#')) return '#0F766E';
      if (s.pattern?.startsWith('^\\d')) return '10.00';
      return '2026-12-14T10:00:00.000Z';
    case 'integer':
      return 1;
    case 'number':
      return 1.5;
    case 'boolean':
      return true;
    case 'array':
      return depth > 8 ? [] : [sample(s.items ?? {}, nulls, depth + 1)];
    case 'object':
    default: {
      if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v, nulls, depth + 1)]));
      if (s.additionalProperties && typeof s.additionalProperties === 'object') return { k: sample(s.additionalProperties, nulls, depth + 1) };
      return {};
    }
  }
}

/** Web schema → backend component it must match. */
const PAIRS: [string, z.ZodType][] = [
  // the map settings land with Phase 11: compared as soon as the backend document has them
  ...((all.MapSettings
    ? [
        ['MapKeyState', M.mapKeyStateSchema],
        ['MapSettings', M.mapSettingsSchema],
        ['TenantMapSettings', M.tenantMapSettingsSchema],
        ['MapConfig', M.mapConfigSchema],
        ['RoadPathAnswer', M.roadPathSchema],
      ]
    : []) as [string, z.ZodType][]),
  ['PlatformDashboard', S.platformDashboardSchema],
  ['SubscriptionSummary', S.subscriptionSummarySchema],
  ['TenantListRow', S.tenantListRowSchema],
  ['Branding', S.brandingSchema],
  ['TransitionOption', S.transitionOptionSchema],
  ['TransitionRow', S.transitionRowSchema],
  ['TenantDetail', S.tenantDetailSchema],
  ['OnboardTenantResponse', S.onboardTenantResponseSchema],
  ['TenantStatusChangeResponse', S.statusChangeResponseSchema],
  ['StatusHistoryRow', S.statusHistoryRowSchema],
  ['ResendInviteResponse', S.resendInviteResponseSchema],
  ['TemplateRow', S.templateRowSchema],
  ['FeatureRow', S.featureRowSchema],
  ['PlanRow', S.planRowSchema],
  ['AddonRow', S.addonRowSchema],
  ['TenantAddonRow', S.tenantAddonRowSchema],
  ['TenantSubscriptionView', S.tenantSubscriptionViewSchema],
  ['PreflightViolation', S.preflightViolationSchema],
  ['PlanPreflight', S.planPreflightSchema],
  ['PlanChangeResponse', S.planChangeResponseSchema],
  ['SubscriptionHistoryRow', S.subscriptionHistoryRowSchema],
  ['PaymentRow', S.paymentRowSchema],
  ['ReminderRow', S.reminderRowSchema],
  ['JobRow', S.jobRowSchema],
  ['JobRunResponse', S.jobRunResponseSchema],
  ['LevelQuotaRow', S.levelQuotaRowSchema],
  ['UsageNow', S.usageNowSchema],
  ['EntitlementItem', S.entitlementItemSchema],
  ['OverrideRow', S.overrideRowSchema],
  ['TenantEntitlements', S.tenantEntitlementsSchema],
  ['OverridesUpdateResponse', S.overridesUpdateResponseSchema],
  ['EntitlementHistoryRow', S.entitlementHistoryRowSchema],
  ['UsageDailyRow', S.usageDailyRowSchema],
  ['TenantUsage', S.tenantUsageSchema],
  ['AdminUserRow', S.adminUserRowSchema],
  ['ContrastWarning', S.contrastWarningSchema],
  ['BrandingResponse', S.brandingResponseSchema],
  ['DomainRow', S.domainRowSchema],
  ['DomainRemoveResponse', S.domainRemoveResponseSchema],
  ['SnapshotRow', S.snapshotRowSchema],
  ['SnapshotDetail', S.snapshotDetailSchema],
  ['RollbackResponse', S.rollbackResponseSchema],
  ['SupportGrantRow', S.supportGrantRowSchema],
  ['SupportOverview', S.supportOverviewSchema],
  ['PlatformAuditRow', S.platformAuditRowSchema],
  ['SecurityEventRow', S.securityEventRowSchema],
  ['AppVersionRow', S.appVersionRowSchema],
  ['MaintenanceWindowRow', S.maintenanceWindowRowSchema],
];

/**
 * Close-out components (PHASE3_CLOSEOUT_CONTRACT E1–E8): checked exactly like PAIRS as soon as the backend's
 * openapi.json declares them (the backend implements the close-out in parallel); skipped while absent.
 */
const CLOSEOUT_PAIRS: [string, z.ZodType][] = [
  ['PlatformRoleRow', S.platformRoleRowSchema],
  ['PlatformUserRow', S.platformUserRowSchema],
  ['PlatformUserCreateResponse', S.platformUserCreateResponseSchema],
  ['UsageReportRow', S.usageReportRowSchema],
  ['UsageReport', S.usageReportSchema],
  ['BillingPolicySetting', S.billingPolicySchema],
  ['PlatformSecuritySetting', S.platformSecuritySchema],
  ['QuotaAlertsSetting', S.quotaAlertsSettingSchema],
  ['SystemSettings', S.platformSettingsSchema],
  ['SystemSettingHistoryRow', S.settingsHistoryRowSchema],
  ['TenantUserViewRow', S.tenantUserRowSchema],
  ['TenantDeviceViewRow', S.tenantDeviceRowSchema],
  ['TenantAuditViewRow', S.tenantAuditRowSchema],
  ['HierarchySummaryRow', S.hierarchySummaryRowSchema],
  ['QuotaAlertRow', S.quotaAlertRowSchema],
  ['EntitlementAlert', S.entitlementAlertSchema],
];
const closeoutPresent = CLOSEOUT_PAIRS.filter(([n]) => Boolean(all[n]));
if (available && closeoutPresent.length < CLOSEOUT_PAIRS.length)
  console.warn(`[contract] close-out components not in openapi.json yet: ${CLOSEOUT_PAIRS.filter(([n]) => !all[n]).map(([n]) => n).join(', ')}`);

/**
 * Fields the web already reads for agreed contract changes the backend has not shipped yet (Phase 3 review
 * decisions). Tolerated while missing from openapi.json; once the server declares them the exact match applies again.
 * Remove an entry when the backend lands it.
 */
const PENDING: Record<string, string[]> = {};

const shapeKeys = (schema: z.ZodType): string[] => Object.keys((schema as unknown as { shape?: Record<string, unknown> }).shape ?? {}).sort();

describe.skipIf(!available || closeoutPresent.length === 0)('Phase 3 close-out web ↔ backend contract (docs/openapi.json)', () => {
  it.each(closeoutPresent)('%s: the web schema declares exactly the server fields', (name, schema) => {
    expect(shapeKeys(schema)).toEqual(Object.keys(deref(all[name]).properties ?? {}).sort());
  });
  it.each(closeoutPresent)('%s: a server sample (all nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(closeoutPresent)('%s: a server sample (all nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it('close-out request bodies the web builds carry only server fields', () => {
    const req = (n: string) => Object.keys(deref(all[n] ?? {}).properties ?? {});
    if (all.PlatformUserCreateRequest) for (const k of [...Object.keys(S.platformUserInviteSchema.shape), 'reason']) expect(req('PlatformUserCreateRequest')).toContain(k);
    if (all.SystemSettingUpdateRequest) for (const k of ['key', 'value', 'reason', 'version']) expect(req('SystemSettingUpdateRequest')).toContain(k);
    if (all.PlatformUserUpdateRequest) for (const k of ['roles', 'status', 'reason']) expect(req('PlatformUserUpdateRequest')).toContain(k);
  });
});

describe.skipIf(!available)('Phase 3 web ↔ backend contract (docs/openapi.json)', () => {
  it.each(PAIRS.map(([n]) => n))('%s exists in the backend contract', (name) => {
    expect(all[name], `${name} missing from openapi.json`).toBeTruthy();
  });

  it.each(PAIRS)('%s: the web schema declares exactly the server fields', (name, schema) => {
    const server = Object.keys(deref(all[name]).properties ?? {}).sort();
    const pending = (PENDING[name] ?? []).filter((k) => !server.includes(k));
    expect(shapeKeys(schema).filter((k) => !pending.includes(k))).toEqual(server);
  });

  it.each(PAIRS)('%s: a server sample (all nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it.each(PAIRS)('%s: a server sample (all nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it('every enum the web relies on matches the server', () => {
    const enumOf = (schema: string, prop: string) => deref(deref(all[schema]).properties![prop]).enum as string[] | undefined;
    expect(enumOf('TenantDetail', 'status')?.sort()).toEqual([...S.TENANT_STATUSES].sort());
    expect(enumOf('SubscriptionSummary', 'billingCycle')?.sort()).toEqual([...S.BILLING_CYCLES].sort());
    expect(enumOf('SubscriptionSummary', 'paymentStatus')?.sort()).toEqual([...S.PAYMENT_STATUSES].sort());
    expect(enumOf('SubscriptionSummary', 'status')?.sort()).toEqual([...S.SUBSCRIPTION_STATUSES].sort());
    expect(enumOf('FeatureRow', 'kind')?.sort()).toEqual([...S.FEATURE_KINDS].sort());
    expect(enumOf('PaymentRecordRequest', 'method')?.sort()).toEqual([...S.PAYMENT_METHODS].sort());
    expect(enumOf('AppVersionRow', 'platform')?.sort()).toEqual([...S.APP_PLATFORMS].sort());
  });

  it('request bodies the web builds carry only server fields', () => {
    const req = (n: string) => Object.keys(deref(all[n]).properties ?? {});
    for (const k of Object.keys(S.onboardTenantRequestSchema.shape)) expect(req('OnboardTenantRequest')).toContain(k);
    for (const k of Object.keys(S.adminUserCreateSchema.shape)) expect(req('AdminUserCreateRequest')).toContain(k);
    for (const k of Object.keys(S.supportGrantRequestSchema.shape)) expect(req('SupportGrantRequest')).toContain(k);
    for (const k of Object.keys(S.paymentRecordSchema.shape)) expect(req('PaymentRecordRequest')).toContain(k);
    for (const k of Object.keys(S.levelQuotaInputSchema.shape)) expect(req('LevelQuotaInput')).toContain(k);
  });
});
