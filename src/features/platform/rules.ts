/**
 * Pure rules of the Phase 3 close-out screens (unit-tested; kept out of the page modules so Fast Refresh works).
 */
import { t, type MessageKey } from '@/i18n';
import { SETTING_LIST_LEN, SETTING_RANGES, parseIntList, settingFormSchemas, type PlatformUserRow, type SettingKey, type SettingValues, type UsageReportRow } from './schemas';

const SUPER_ADMIN = 'SUPER_ADMIN';

/**
 * What the server would refuse for this change (E1 rules), so the dialog can say it before sending.
 * Returns the reason code (`SELF` / `LAST_SUPER_ADMIN`) or null.
 */
export function platformUserChangeBlock(
  target: Pick<PlatformUserRow, 'id' | 'roles' | 'status'>,
  next: { roles?: string[]; status?: 'ACTIVE' | 'DISABLED' },
  ctx: { meId: string | null; activeSuperAdmins: number },
): 'SELF' | 'LAST_SUPER_ADMIN' | null {
  const status = next.status ?? target.status;
  const roles = next.roles ?? target.roles;
  const losesSa = target.roles.includes(SUPER_ADMIN) && (status === 'DISABLED' || !roles.includes(SUPER_ADMIN));
  // Same order as the server: LAST_SUPER_ADMIN is checked before SELF.
  if (losesSa && target.status === 'ACTIVE' && ctx.activeSuperAdmins <= 1) return 'LAST_SUPER_ADMIN';
  if (ctx.meId && ctx.meId === target.id && (status === 'DISABLED' || losesSa)) return 'SELF';
  return null;
}


/** Licence utilization in percent (server value, else active ÷ max); null when unlimited. */
export function utilizationOf(r: Pick<UsageReportRow, 'utilizationPct' | 'activeUsers' | 'maxUsers'>): number | null {
  if (r.utilizationPct !== null && r.utilizationPct !== undefined) return r.utilizationPct;
  return r.maxUsers ? (r.activeUsers / r.maxUsers) * 100 : null;
}


type Kind = 'int' | 'list';
export interface FieldDef {
  name: string;
  kind: Kind;
  unit?: MessageKey;
}
/** The fields of each setting (labels and hints are i18n keys `sa.set.<key>.<field>`). */
export const FIELDS: Record<SettingKey, FieldDef[]> = {
  'billing.policy': [
    { name: 'reminderDays', kind: 'list', unit: 'sa.set.unit.daysBefore' },
    { name: 'graceDays', kind: 'int', unit: 'sa.set.unit.days' },
    { name: 'trialDays', kind: 'int', unit: 'sa.set.unit.days' },
  ],
  'platform.security': [
    { name: 'passwordMinLength', kind: 'int', unit: 'sa.set.unit.chars' },
    { name: 'lockoutThreshold', kind: 'int', unit: 'sa.set.unit.attempts' },
    { name: 'lockoutMinutes', kind: 'int', unit: 'sa.set.unit.minutes' },
    { name: 'sessionIdleMinutes', kind: 'int', unit: 'sa.set.unit.minutes' },
  ],
  'quota.alerts': [{ name: 'thresholdsPct', kind: 'list', unit: 'sa.set.unit.pct' }],
};

export type Draft = Record<string, string>;
export const toDraft = (key: SettingKey, v: SettingValues[SettingKey]): Draft =>
  Object.fromEntries(FIELDS[key].map((f) => [f.name, f.kind === 'list' ? ((v as Record<string, number[]>)[f.name] ?? []).join(', ') : String((v as Record<string, number>)[f.name] ?? '')]));
export const fromDraft = (key: SettingKey, d: Draft) => Object.fromEntries(FIELDS[key].map((f) => [f.name, f.kind === 'list' ? parseIntList(d[f.name] ?? '') : /^-?\d+$/.test((d[f.name] ?? '').trim()) ? Number(d[f.name]) : Number.NaN]));

/** Field → message for a draft (empty when valid). Exported for the unit tests. */
export function settingErrors(key: SettingKey, d: Draft): Record<string, string> {
  const r = settingFormSchemas[key].safeParse(fromDraft(key, d));
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) {
    const field = String(i.path[0]);
    if (out[field]) continue;
    const [min, max] = i.message === 'v.listLen' ? (SETTING_LIST_LEN as Record<string, readonly [number, number]>)[field] : ((SETTING_RANGES[key] as Record<string, readonly [number, number]>)[field] ?? [0, 0]);
    out[field] = t(i.message as MessageKey, { min, max });
  }
  return out;
}

