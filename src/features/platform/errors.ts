/**
 * Stable error code → message mapping for the Phase 3 screens (PHASE3_CONTRACT §1). Screens switch on `code` and
 * `details.reason`, never on the server's message text. Codes not listed here fall back to the auth mapping.
 */
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import { ApiError, isAlreadySaved, isResultUnknown, isServerBusy, isStillSaving } from '@/api';
import { authErrorView } from '@/auth';
import { fmtDate, orgDayOf } from '@/lib/time';
import { knownLeaveStartMonth, leaveYearLabel } from '@/lib/leaveYear';
import { getLocale, hasMessage, t, type MessageKey } from '@/i18n';
import { EXPORT_MAX_ROWS, planPreflightSchema, overridePreflightSchema, type LanguageLabels, type OverridePreflight, type PlanPreflight } from './schemas';

export interface PlatformErrorView {
  code: string;
  title: string;
  message: string;
  /** Plan / override preflight returned with 409 QUOTA_EXCEEDED. */
  preflight?: PlanPreflight | OverridePreflight;
  /** VALIDATION_FAILED field errors (`path` → message). */
  fields?: Record<string, string>;
  /** The organization should upgrade (MODULE_NOT_ENABLED, limits). */
  upgradeHint?: boolean;
  /** How the callout looks: an answer about an earlier attempt is no failure (default danger). */
  tone?: 'danger' | 'warning' | 'success';
  /**
   * What a write's answer says about the action (beatplan_back P11-K25 / K27): ALREADY_SAVED — a success, close the
   * form and load again, never offer to send it again; STILL_SAVING — wait a moment; RESULT_UNKNOWN — check the list
   * before sending again (offer to load it).
   */
  outcome?: 'ALREADY_SAVED' | 'STILL_SAVING' | 'RESULT_UNKNOWN';
}

/** Level id → the organization's label in the current language (registered by the hierarchy feature, review M13). */
let levelNameOf: (levelId: string) => string | undefined = () => undefined;
/** §13.L1 (server 82ebd02): the refusal's own `yearStartMonth`, else what the organization is known to use. */
const startMonthOf = (m: unknown) => (typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 12 ? m : knownLeaveStartMonth());

export function setLevelNameResolver(fn: (levelId: string) => string | undefined) {
  levelNameOf = fn;
}
/**
 * The level of a message: the organization's label when the level is known (by `levelId`), else the key as a word
 * (`AREA_HEAD` → "Area head").
 */
function levelWord(v: unknown, levelId?: unknown): string {
  const named = typeof levelId === 'string' && levelId ? levelNameOf(levelId) : undefined;
  if (named) return named;
  if (typeof v !== 'string' || !v) return '—';
  const w = v.replace(/_/g, ' ').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Codes this module maps itself (the rest go through `authErrorView`). */
export const PHASE3_ERROR_CODES = [
  'MODULE_NOT_ENABLED',
  'FEATURE_NOT_INCLUDED',
  'SUBSCRIPTION_EXPIRED',
  'ENTITLEMENT_NOT_AVAILABLE',
  'USER_LIMIT_EXCEEDED',
  'HIERARCHY_LIMIT_EXCEEDED',
  'QUOTA_EXCEEDED',
  'STORAGE_LIMIT_EXCEEDED',
  'INVALID_TRANSITION',
  'CONFLICT',
  'DUPLICATE',
  'NOT_FOUND',
  'FORBIDDEN',
] as const;

type Details = Record<string, unknown>;
/** Today as YYYY-MM-DD in the organization's time zone (review M3). */
const localToday = () => orgDayOf();
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : undefined);
/** A count with digit groups (export rows), or the plain label. */
const grouped = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-IN') : label(v));
const label = (v: unknown) => (v === null ? t('p.unlimited') : v === undefined ? '—' : String(v));

/**
 * A plan period of an answer in words: "January 2027" for a whole calendar month, else "1 Jan 2027 – 15 Jan 2027"; null
 * when the dates are missing or not dates.
 */
export function periodName(start: unknown, end: unknown): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof start !== 'string' || typeof end !== 'string' || !iso.test(start) || !iso.test(end)) return null;
  const last = new Date(Date.UTC(+start.slice(0, 4), +start.slice(5, 7), 0)).toISOString().slice(0, 10);
  if (start.endsWith('-01') && end === last)
    try {
      return new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`));
    } catch {
      /* an unknown locale: the dates below */
    }
  return `${fmtDate(start)} – ${fmtDate(end)}`;
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (!code || e.code === code);
}

/** 403 codes that are entitlement states with their own screens, not "permission denied". */
const ENTITLEMENT_403 = new Set(['MODULE_NOT_ENABLED', 'FEATURE_NOT_INCLUDED', 'SUBSCRIPTION_EXPIRED', 'ENTITLEMENT_NOT_AVAILABLE']);

export function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'FORBIDDEN' || e.status === 403) && !ENTITLEMENT_403.has(e.code);
}

/** D7: 403 SUBSCRIPTION_EXPIRED — the organization's subscription is not active (its own state, not "forbidden"). */
export function isSubscriptionExpired(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'SUBSCRIPTION_EXPIRED';
}

/** A 404 from an endpoint the connected backend does not have yet (degrade gracefully, e.g. D1 / D6). */
export function isMissingEndpoint(e: unknown): boolean {
  return e instanceof ApiError && e.status === 404;
}

export function isNotFound(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'NOT_FOUND' || e.status === 404);
}

/** Preflight attached to a 409 QUOTA_EXCEEDED (plan change, override, add-on removal). */
export function preflightOf(e: unknown): PlanPreflight | OverridePreflight | undefined {
  if (!(e instanceof ApiError) || e.code !== 'QUOTA_EXCEEDED') return undefined;
  const raw = (e.details as Details | undefined)?.preflight;
  const full = planPreflightSchema.safeParse(raw);
  if (full.success) return full.data;
  const partial = overridePreflightSchema.safeParse(raw);
  return partial.success ? partial.data : undefined;
}

/**
 * Server field messages that are stable codes (not prose) → i18n key. Matched on the message text the server uses as
 * a code: `'unknown user'`, `'inactive user'` (reportsToUserId), `'CYCLE'`, `'MODULE_NOT_ENABLED: <key>'`,
 * `'unknown or not assignable: <key>'` (permissionKeys.N), `'empty'` (permissionKeys of an active role).
 */
const FIELD_CODES: { test: (m: string) => boolean; key: string }[] = [
  { test: (m) => m === 'unknown user', key: 'err.field.unknownUser' },
  { test: (m) => m === 'inactive user', key: 'err.field.inactiveUser' },
  { test: (m) => m === 'CYCLE', key: 'err.VALIDATION_FAILED.CYCLE' },
  { test: (m) => m.startsWith('MODULE_NOT_ENABLED'), key: 'err.VALIDATION_FAILED.MODULE_NOT_ENABLED' },
  { test: (m) => m.startsWith('unknown or not assignable'), key: 'err.VALIDATION_FAILED.UNKNOWN_PERMISSION' },
  { test: (m) => m === 'empty', key: 'err.VALIDATION_FAILED.EMPTY_ACTIVE_ROLE' },
];
/**
 * Phase 11 §13.B0: the server's year-range texts carry its configured range — "Expected a year from 1900 to 2199" on a
 * request field, "Use a year from 1900 to 2199" on an import row (DATE_OUT_OF_RANGE). The range is the server's
 * configuration (DATE_MIN_YEAR / DATE_MAX_YEAR), so it is read from the answer, never assumed here.
 */
export function yearRangeOf(message: string | null | undefined): { min: number; max: number } | null {
  const m = /^(?:Expected|Use) a year from (\d{1,4}) to (\d{1,4})\.?$/.exec((message ?? '').trim());
  return m ? { min: Number(m[1]), max: Number(m[2]) } : null;
}
/** Issue params as message values: arrays joined; `group` (transfer / exit dependent groups) in words. */
function paramValues(params: Record<string, unknown> | undefined): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (k === 'group' && typeof v === 'string' && hasMessage(`p7.dep.${v}`)) out[k] = t(`p7.dep.${v}` as MessageKey);
    else out[k] = typeof v === 'number' ? v : Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return out;
}
/**
 * A field issue in words. `params` (§11.8 `[{path, code, params}]`) fill the message's placeholders; `path` lets a code
 * have a path-specific wording under `err.field.<CODE>.<first path segment>` (e.g. REASSIGNMENT_REQUIRED on
 * `reassignments` of the transfer wizard vs. the hierarchy restructure).
 */
export function fieldMessage(message: string, params?: Record<string, unknown>, path?: string): string {
  // §13.B0: a date whose year is outside the server's range, worded with the range the server sent.
  const years = yearRangeOf(message);
  if (years) return t('err.field.yearRange', years);
  const hit = FIELD_CODES.find((c) => c.test(message));
  if (hit && hasMessage(hit.key)) return t(hit.key);
  // Phase 5: coded field messages (`CODE` or `CODE: detail`) with a translation under err.field.<CODE>.
  const m = /^([A-Z][A-Z_]+)(?::\s*(.*)|$)/.exec(message);
  const segs = path ? path.split('.') : [];
  const head = segs[0] ?? '';
  // Phase 8: plan item issues (`items.N.<field>`) are worded per field: err.field.<CODE>.items.<field>.
  const last = segs.length > 2 ? segs[segs.length - 1] : '';
  // P11-C50: a plan's own load refused — the day in the org's format, the customer by name (null: not visible to the caller)
  if (m && head === 'items' && segs.length === 1 && (m[1] === 'DUPLICATE_VISIT' || m[1] === 'CAPACITY_EXCEEDED') && params) {
    const day = typeof params.date === 'string' ? fmtDate(params.date) : '';
    if (m[1] === 'CAPACITY_EXCEEDED') return t('err.field.CAPACITY_EXCEEDED.items', { ...paramValues(params), date: day });
    return typeof params.customerName === 'string' && params.customerName ? t('err.field.DUPLICATE_VISIT.items', { ...paramValues(params), date: day }) : t('err.field.DUPLICATE_VISIT.items.noName', { date: day });
  }
  // Phase 11 §13.B5: too many steps of figures that are not stored — the longest period that fits, or (no `maxDays`) none fits
  if (m && m[1] === 'CALCULATED_RANGE_TOO_LONG')
    return typeof params?.maxDays === 'number' ? t('err.field.CALCULATED_RANGE_TOO_LONG', { maxDays: params.maxDays }) : t('err.field.CALCULATED_RANGE_TOO_LONG.none');
  // P11-K82: a target figure on a dashboard card while the organization has no active target type
  if (m && m[1] === 'NOT_ALLOWED' && params?.reason === 'NO_TARGET_TYPE') return t('err.field.NOT_ALLOWED.NO_TARGET_TYPE');
  if (m && head && last && hasMessage(`err.field.${m[1]}.${head}.${last}`)) return t(`err.field.${m[1]}.${head}.${last}` as MessageKey, { detail: m[2] ?? '', ...paramValues(params) });
  if (m && head && hasMessage(`err.field.${m[1]}.${head}`)) return t(`err.field.${m[1]}.${head}` as MessageKey, { detail: m[2] ?? '', ...paramValues(params) });
  if (m && hasMessage(`err.field.${m[1]}`)) return t(`err.field.${m[1]}` as MessageKey, { detail: m[2] ?? '', ...paramValues(params) });
  // §11.8.5: coded details `[{ path, code, params? }]` without a message use the form-engine wording.
  if (m && !m[2] && hasMessage(`form.error.${m[1]}`)) return t(`form.error.${m[1]}` as MessageKey);
  return message;
}

/** Raw field issues `[{ path, message | code, params? }]` of a VALIDATION_FAILED (first issue per path). */
function rawIssues(details: unknown): Record<string, { text: string; params?: Record<string, unknown> }> | undefined {
  if (!Array.isArray(details)) return undefined;
  const out: Record<string, { text: string; params?: Record<string, unknown> }> = {};
  for (const d of details) {
    if (d && typeof d === 'object' && 'path' in d) {
      const path = Array.isArray((d as Details).path) ? ((d as Details).path as unknown[]).join('.') : String((d as Details).path);
      const params = (d as Details).params;
      if (!out[path]) out[path] = { text: String((d as Details).message ?? (d as Details).code ?? ''), params: params && typeof params === 'object' ? (params as Record<string, unknown>) : undefined };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function validationFields(details: unknown): Record<string, string> | undefined {
  const raw = rawIssues(details);
  return raw ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, fieldMessage(v.text, v.params, k)])) : undefined;
}

/** `details.reason` of an error, whether details is an object or a list of field issues. */
export function detailReason(details: unknown): string | undefined {
  if (Array.isArray(details)) return details.map((x) => (x && typeof x === 'object' ? (x as Details).reason : undefined)).find((r) => typeof r === 'string') as string | undefined;
  if (details && typeof details === 'object') {
    const r = (details as Details).reason;
    return typeof r === 'string' ? r : undefined;
  }
  return undefined;
}

/**
 * Phase 4: display name of a permission key (the RBAC module registers one that reads the loaded catalogue);
 * FORBIDDEN / CHANNEL_NOT_ALLOWED with `details.permission` name the missing permission.
 */
const SEED_LABELS = new Map(SEED_PERMISSIONS.map((p) => [p.key, p.labels]));
/** Name of a permission from the backend's generated catalogue (code review M8: no local permission list). */
export function seedPermissionName(key: string): string {
  return pickLabel(SEED_LABELS.get(key), undefined, key);
}
let permissionNamer: (key: string) => string = (k) => seedPermissionName(k);
export function setPermissionNamer(fn: (key: string) => string) {
  permissionNamer = fn;
}

export function platformErrorView(e: unknown): PlatformErrorView {
  if (!(e instanceof ApiError)) {
    const v = authErrorView(e);
    return { code: v.code, title: v.title, message: v.message };
  }
  const d = (e.details ?? {}) as Details;
  const key = (k: string) => k as MessageKey;
  const title = (code: string) => (hasMessage(`err.${code}.title`) ? t(key(`err.${code}.title`)) : t('err.generic.title'));
  if (isAlreadySaved(e)) return { code: e.code, outcome: 'ALREADY_SAVED', tone: 'success', title: t('err.CONFLICT.ALREADY_SAVED.title'), message: t('err.CONFLICT.ALREADY_SAVED') };
  if (isStillSaving(e)) return { code: e.code, outcome: 'STILL_SAVING', tone: 'warning', title: t('err.CONFLICT.STILL_SAVING.title'), message: t('err.CONFLICT.STILL_SAVING') };
  if (isResultUnknown(e)) return { code: e.code, outcome: 'RESULT_UNKNOWN', tone: 'warning', title: t('err.RESULT_UNKNOWN.title'), message: t('err.RESULT_UNKNOWN') };
  if (isServerBusy(e)) {
    const v = authErrorView(e);
    return { code: v.code, tone: 'warning', title: v.title, message: v.message };
  }
  switch (e.code) {
    case 'MODULE_NOT_ENABLED':
    case 'FEATURE_NOT_INCLUDED':
    case 'ENTITLEMENT_NOT_AVAILABLE':
      return { code: e.code, title: title(e.code), message: t(key(`err.${e.code}`), { key: featureName(String(d.key ?? '')) }), upgradeHint: Boolean(d.upgradeHint) };
    case 'SUBSCRIPTION_EXPIRED':
      return { code: e.code, title: title(e.code), message: t('err.SUBSCRIPTION_EXPIRED'), upgradeHint: true };
    case 'USER_LIMIT_EXCEEDED':
      return { code: e.code, title: title(e.code), message: t('err.USER_LIMIT_EXCEEDED', { limit: label(d.limit), used: label(d.used) }), upgradeHint: true };
    case 'HIERARCHY_LIMIT_EXCEEDED':
      if (d.current !== undefined && d.levelOrder === undefined)
        return { code: e.code, title: title(e.code), message: t('err.HIERARCHY_LIMIT_EXCEEDED.levels', { limit: label(d.limit), current: label(d.current) }), upgradeHint: true };
      return { code: e.code, title: title(e.code), message: t('err.HIERARCHY_LIMIT_EXCEEDED', { level: label(d.levelOrder), limit: label(d.limit) }), upgradeHint: true };
    case 'QUOTA_EXCEEDED': {
      const preflight = preflightOf(e);
      if (preflight) return { code: e.code, title: title(e.code), message: t('err.QUOTA_EXCEEDED.preflight'), preflight };
      const limit = num(d.limit);
      // Phase 5: hierarchy quotas name the quota, the level and the node (`current` = the count after the change).
      if (typeof d.quota === 'string' && hasMessage(`err.QUOTA_EXCEEDED.${d.quota}`)) {
        const base = t(key(`err.QUOTA_EXCEEDED.${d.quota}`), { limit: label(limit ?? null), current: label(d.current), level: levelWord(d.levelKey, d.levelId) });
        // Review fix: `day` = the day the limit would be broken; a later day comes from a planned (future) start.
        const later = typeof d.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.day) && d.day > localToday() ? ` ${t('err.QUOTA_EXCEEDED.onDay', { day: fmtDate(d.day) })}` : '';
        return { code: e.code, title: title(e.code), message: base + later, upgradeHint: true };
      }
      // Phase 11 §6.4: the monthly export rows (`limitKey`, `used`, `limit`, `requested`).
      if (typeof d.limitKey === 'string' && hasMessage(`err.QUOTA_EXCEEDED.${d.limitKey}`))
        return { code: e.code, title: title(e.code), message: t(key(`err.QUOTA_EXCEEDED.${d.limitKey}`), { limit: grouped(limit ?? null), used: grouped(d.used), requested: grouped(d.requested) }), upgradeHint: true };
      // Phase 6: studio quotas name the entitlement (`details.key`: max_custom_entities / max_forms / max_workflows).
      if (typeof d.key === 'string' && hasMessage(`err.QUOTA_EXCEEDED.${d.key}`))
        return { code: e.code, title: title(e.code), message: t(key(`err.QUOTA_EXCEEDED.${d.key}`), { limit: label(limit ?? null), used: label(d.used) }), upgradeHint: true };
      return { code: e.code, title: title(e.code), message: t('err.QUOTA_EXCEEDED', { level: label(d.levelOrder), limit: label(limit ?? null), used: label(d.used) }), upgradeHint: true };
    }
    case 'INSUFFICIENT_BALANCE':
      // §13.L1: a leave year that has not begun and gets no days by itself; or a balance that counts days not posted yet.
      if (d.reason === 'YEAR_NOT_OPENED')
        return {
          code: e.code,
          title: title(e.code),
          message: t('err.INSUFFICIENT_BALANCE.YEAR_NOT_OPENED', { year: typeof d.year === 'number' ? leaveYearLabel(d.year, startMonthOf(d.yearStartMonth)) : label(d.year) }),
        };
      {
        // §13.L1 (server 29dd712): a request over two leave years names each part; the first one short is said, also
        // with days still to be added (review of e989cd4 S2).
        const parts = Array.isArray(d.parts) ? d.parts : [];
        const short = parts.find(
          (x): x is { year: number; requested: number; available: number } =>
            !!x && typeof x === 'object' && typeof x.year === 'number' && typeof x.requested === 'number' && typeof x.available === 'number' && x.available < x.requested,
        );
        if (short && parts.length > 1)
          return {
            code: e.code,
            title: title(e.code),
            message: t(d.expected === true ? 'err.INSUFFICIENT_BALANCE.yearExpected' : 'err.INSUFFICIENT_BALANCE.year', {
              year: leaveYearLabel(short.year, startMonthOf(d.yearStartMonth)),
              available: grouped(short.available),
              requested: grouped(short.requested),
            }),
          };
      }
      if (d.expected === true && num(d.available) !== undefined)
        return { code: e.code, title: title(e.code), message: t('err.INSUFFICIENT_BALANCE.expected', { available: grouped(d.available), requested: grouped(d.requested) }) };
      return { code: e.code, title: title(e.code), message: t('err.INSUFFICIENT_BALANCE') };
    case 'STORAGE_LIMIT_EXCEEDED':
      return { code: e.code, title: title(e.code), message: t('err.STORAGE_LIMIT_EXCEEDED'), upgradeHint: true };
    case 'INVALID_TRANSITION': {
      // E1: LAST_SUPER_ADMIN / SELF; Phase 3: NO_CURRENT_SUBSCRIPTION — each explained when known.
      const reason = String(d.reason ?? '');
      if (hasMessage(`err.INVALID_TRANSITION.${reason}`)) return { code: e.code, title: title(e.code), message: t(key(`err.INVALID_TRANSITION.${reason}`)) };
      // PATCH /admin/users/:id status: only ACTIVE ↔ INACTIVE (EXITED / LOCKED / SUSPENDED have their own flows).
      if (!reason && !d.action && typeof d.from === 'string' && typeof d.to === 'string' && hasMessage(`rbac.userStatus.${d.from}`) && hasMessage(`rbac.userStatus.${d.to}`))
        return { code: e.code, title: title(e.code), message: t('err.INVALID_TRANSITION.USER_STATUS', { from: t(key(`rbac.userStatus.${d.from}`)), to: t(key(`rbac.userStatus.${d.to}`)) }) };
      // Phase 7 (§11.3 / §11.5): `{from}` only — a transfer of a person who is not active, a verification decision on a
      // customer that is not waiting for one.
      if (!reason && !d.action && d.to === undefined && 'from' in d) {
        const from =
          typeof d.from === 'string'
            ? hasMessage(`rbac.userStatus.${d.from}`)
              ? t(key(`rbac.userStatus.${d.from}`))
              : hasMessage(`p7.status.${d.from}`)
                ? t(key(`p7.status.${d.from}`))
                : d.from
            : t('err.INVALID_TRANSITION.fromNone');
        return { code: e.code, title: title(e.code), message: t('err.INVALID_TRANSITION.FROM', { from }) };
      }
      return { code: e.code, title: title(e.code), message: t('err.INVALID_TRANSITION') };
    }
    case 'CONFLICT': {
      const reason = String(d.reason ?? '');
      if (reason === 'OVERRIDE_LAYER_DISABLED')
        return { code: e.code, title: title(e.code), message: t(d.layer === 'USER' ? 'err.CONFLICT.OVERRIDE_LAYER_DISABLED.USER' : 'err.CONFLICT.OVERRIDE_LAYER_DISABLED.ROLE') };
      // A half-day leave that clashes with the same half of another request names the day and the half (beatplan_back 3480b87).
      if (reason === 'OVERLAPPING_LEAVE' && (d.part === 'MORNING' || d.part === 'AFTERNOON') && typeof d.date === 'string')
        return { code: e.code, title: title(e.code), message: t(d.part === 'MORNING' ? 'err.CONFLICT.OVERLAPPING_LEAVE.MORNING' : 'err.CONFLICT.OVERLAPPING_LEAVE.AFTERNOON', { date: fmtDate(d.date) }) };
      // P11-C65: approving a move whose receiver has left or is out of range ({ userId, why: INACTIVE | OUT_OF_SCOPE })
      if (reason === 'RECEIVER_NOT_AVAILABLE' && (d.why === 'INACTIVE' || d.why === 'OUT_OF_SCOPE'))
        return { code: e.code, title: title(e.code), message: t(d.why === 'INACTIVE' ? 'err.CONFLICT.RECEIVER_NOT_AVAILABLE.INACTIVE' : 'err.CONFLICT.RECEIVER_NOT_AVAILABLE.OUT_OF_SCOPE') };
      return { code: e.code, title: title(e.code), message: hasMessage(`err.CONFLICT.${reason}`) ? t(key(`err.CONFLICT.${reason}`)) : t('err.CONFLICT') };
    }
    // Phase 11 §6 / §13.B7b: the download of an export job.
    case 'EXPORT_NOT_READY':
    case 'REPORT_TIMEOUT':
    case 'REPORT_BUILDING':
    case 'EXPORT_EXPIRED':
    case 'EXPORT_SCOPE_CHANGED':
      return { code: e.code, title: title(e.code), message: t(key(`err.${e.code}`)) };
    case 'RATE_LIMITED':
      // P11-K81: a calm sentence; the card, calendar or map that was refused offers Try again (its neighbours stay)
      if (d.reason === 'TOO_MANY_RUNNING') return { code: e.code, tone: 'warning', title: title(e.code), message: t(d.scope === 'SERVER' ? 'err.RATE_LIMITED.TOO_MANY_RUNNING.SERVER' : 'err.RATE_LIMITED.TOO_MANY_RUNNING') };
      if (d.reason === 'TOO_MANY_WAITING') return { code: e.code, tone: 'warning', title: title(e.code), message: t('err.RATE_LIMITED.TOO_MANY_WAITING', { max: label(d.max) }) };
      {
        const v = authErrorView(e);
        return { code: v.code, tone: 'warning', title: v.title, message: v.message };
      }
    case 'DUPLICATE':
      // Phase 7: `details.field` names the taken value (customer / beat / geofence `code`).
      if (typeof d.field === 'string' && hasMessage(`err.DUPLICATE.${d.field}`)) return { code: e.code, title: title(e.code), message: t(key(`err.DUPLICATE.${d.field}`)) };
      return { code: e.code, title: title(e.code), message: t('err.DUPLICATE') };
    case 'EXCEEDS_PARENT': {
      // Phase 8 §11.0: `{ parentValue, allocated, remaining }` — say how much is left under the parent.
      const remaining = num(d.remaining);
      // §11.9: a weekly plan above an approved monthly commitment names the measure ({ metricCode, nodeId, parentValue, allocated, remaining }).
      // P11-C75 (server 331a185): a week across a month end names the month it is about (`periodStart`, `periodEnd`)
      if (typeof d.metricCode === 'string' && remaining !== undefined && num(d.allocated) !== undefined && num(d.parentValue) !== undefined) {
        const vars = { allocated: label(d.allocated), parent: label(d.parentValue), over: label(Math.max(0, -remaining)) };
        const month = periodName(d.periodStart, d.periodEnd);
        return { code: e.code, title: title(e.code), message: month ? t('err.EXCEEDS_PARENT.metric.month', { ...vars, month }) : t('err.EXCEEDS_PARENT.metric', vars) };
      }
      if (remaining !== undefined && num(d.parentValue) !== undefined)
        return { code: e.code, title: title(e.code), message: t('err.EXCEEDS_PARENT.detail', { parent: label(d.parentValue), remaining: label(Math.max(0, remaining)) }) };
      return { code: e.code, title: title(e.code), message: t('err.EXCEEDS_PARENT') };
    }
    case 'DUPLICATE_SUSPECTED':
    case 'IMPACT_CONFIRMATION_REQUIRED':
      return { code: e.code, title: title(e.code), message: t(key(`err.${e.code}`)) };
    case 'PERSON_MISMATCH':
      return { code: e.code, tone: 'warning', title: title(e.code), message: t('err.PERSON_MISMATCH') };
    case 'NOT_FOUND':
      return { code: e.code, title: title(e.code), message: t('err.NOT_FOUND') };
    case 'FORBIDDEN':
      // The reason wins over `permission`: SCOPE_ESCALATION / OWN_ROLES / SELF_OVERRIDE refuse because of the target,
      // not because the caller lacks the named permission.
      if (d.reason === 'SCOPE_ESCALATION') {
        const base = hasMessage(`rbac.scope.${String(d.dataScope)}`) ? t(key(`rbac.scope.${String(d.dataScope)}`)) : String(d.dataScope ?? '—');
        // CR-002 / CR-006: the depth limit and the permission whose scope is too broad, when the server names them.
        const scope = typeof d.scopeMaxDepth === 'number' ? t('rbac.scope.depth', { scope: base, n: d.scopeMaxDepth }) : base;
        // DATA_SCOPE_RULES §4: a reporting line and a territory never contain each other (ownDataScope names the caller's)
        const sub = (x: unknown) => x === 'REPORTING_SUBTREE' || x === 'TERRITORY_SUBTREE';
        if (sub(d.ownDataScope) && sub(d.dataScope) && d.ownDataScope !== d.dataScope) {
          const ownBase = t(key(`rbac.scope.${String(d.ownDataScope)}`));
          const own = typeof d.ownScopeMaxDepth === 'number' ? t('rbac.scope.depth', { scope: ownBase, n: d.ownScopeMaxDepth }) : ownBase;
          return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN.SCOPE_ESCALATION.other', { scope, own }) };
        }
        if (typeof d.scopedPermission === 'string')
          return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN.SCOPE_ESCALATION.perm', { scope, permission: permissionNamer(d.scopedPermission) }) };
        return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN.SCOPE_ESCALATION', { scope }) };
      }
      // Phase 5: back-dating names its permission (details.path = the date field).
      if (d.permission === 'org.hierarchy.backdate' && hasMessage('err.FORBIDDEN.BACKDATE')) return { code: e.code, title: title(e.code), message: t(key('err.FORBIDDEN.BACKDATE')) };
      // §11.8.3: a transition refused for a missing permission names it.
      if (d.reason === 'NO_PERMISSION' && typeof d.permission === 'string')
        return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN.permission', { name: permissionNamer(d.permission) }) };
      // §11.8.5: transfer / exit hand-over refused per dependent group ({permission, group[, reason: ITEMS_OUT_OF_SCOPE]}).
      if (typeof d.group === 'string') {
        const group = paramValues({ group: d.group }).group;
        return { code: e.code, title: title(e.code), message: t(d.reason === 'ITEMS_OUT_OF_SCOPE' ? 'err.FORBIDDEN.ITEMS_OUT_OF_SCOPE' : 'err.FORBIDDEN.group', { group }) };
      }
      if (typeof d.reason === 'string' && hasMessage(`err.FORBIDDEN.${d.reason}`)) return { code: e.code, title: title(e.code), message: t(key(`err.FORBIDDEN.${d.reason}`)) };
      if (typeof d.permission === 'string') return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN.permission', { name: permissionNamer(d.permission) }) };
      // Phase 11 §13.B6c: the rows are nodes of this tree, and the person's data scope opens none of them
      if (typeof d.tree === 'string') return { code: e.code, title: title(e.code), message: t(hasMessage(`err.FORBIDDEN.tree.${d.tree}`) ? key(`err.FORBIDDEN.tree.${d.tree}`) : 'err.FORBIDDEN.tree') };
      return { code: e.code, title: title(e.code), message: t('err.FORBIDDEN') };
    case 'CHANNEL_NOT_ALLOWED':
      if (typeof d.permission === 'string') return { code: e.code, title: t('rbac.denied.channel.title'), message: t('rbac.denied.channel.perm', { name: permissionNamer(d.permission) }) };
      return { code: e.code, title: t('rbac.denied.channel.title'), message: t('rbac.denied.channel.body') };
    case 'VALIDATION_FAILED':
      // E8: an export above the row cap is refused with `details.reason: TOO_MANY_ROWS`.
      // Phase 11 §13.B7b: the background export names its own limit (`max`); the direct exports keep EXPORT_MAX_ROWS.
      if (detailReason(e.details) === 'TOO_MANY_ROWS') return { code: e.code, title: t('err.TOO_MANY_ROWS.title'), message: t('err.TOO_MANY_ROWS', { max: (num(d.max) ?? EXPORT_MAX_ROWS).toLocaleString('en-IN') }) };
      {
        // Phase 4: `details.reason` (CYCLE …) or a known field rule (an active role emptied of permissions).
        const reason = detailReason(e.details) ?? '';
        const fields = validationFields(e.details);
        if (reason && hasMessage(`err.VALIDATION_FAILED.${reason}`)) return { code: e.code, title: title(e.code), message: t(key(`err.VALIDATION_FAILED.${reason}`)), fields };
        // A single coded field issue explains the whole error (reportsTo unknown / inactive, module not in the plan …).
        const raw = rawIssues(e.details);
        const coded =
          raw &&
          Object.entries(raw)
            .map(([k, v]) => [v.text, fieldMessage(v.text, v.params, k)])
            .find(([a, b]) => a !== b)?.[1];
        if (coded) return { code: e.code, title: title(e.code), message: coded, fields };
        return { code: e.code, title: title(e.code), message: t('err.VALIDATION_FAILED'), fields };
      }
    default: {
      const v = authErrorView(e);
      return { code: v.code, title: v.title, message: v.message };
    }
  }
}

/** One line for a toast. */
export function errorMessage(e: unknown): string {
  return platformErrorView(e).message;
}

/** Pick the label for a locale from server data (`{en, hi?, mr?}`): the locale, else English, else `fallback`. */
export function pickLabel(labels: Partial<LanguageLabels> | null | undefined, locale = getLocale(), fallback = ''): string {
  if (!labels) return fallback;
  const l = labels as Record<string, string | undefined>;
  return l[locale]?.trim() || labels.en?.trim() || fallback;
}

const humanize = (key: string) => {
  const s = key.replace(/[_.]/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * Catalogue labels (GET /platform/features, or `labels` on entitlement items from GET /admin/entitlements — D2),
 * remembered when a screen loads them.
 */
const featureLabels = new Map<string, Partial<LanguageLabels>>();
export function rememberFeatureLabels(rows: { key: string; labels?: Partial<LanguageLabels> | null }[]) {
  for (const r of rows) if (r.labels && (r.labels.en || r.labels.hi || r.labels.mr)) featureLabels.set(r.key, r.labels);
}

/** Human label of an entitlement key: the catalogue label when known, else the key humanized. */
export function featureName(key: string): string {
  if (!key) return '—';
  return pickLabel(featureLabels.get(key), getLocale(), humanize(key));
}

/** Plan names (GET /platform/plans), remembered so screens that only carry a plan key can show its name. */
const planNames = new Map<string, string>();
export function rememberPlanNames(rows: { key: string; name: string }[]) {
  for (const r of rows) planNames.set(r.key, r.name);
}

/** Human name of a plan key: the plan's name when known, else the key humanized ("ENTERPRISE" → "Enterprise"). */
export function planName(key: string | null | undefined): string {
  if (!key) return '—';
  return planNames.get(key) ?? humanize(key);
}

/** Label of a server code in a namespace (`status.TRIAL`), falling back to the code humanized. */
export function codeLabel(ns: string, code: string | null | undefined): string {
  if (!code) return '—';
  const k = `${ns}.${code}`;
  if (hasMessage(k)) return t(k);
  const s = code.replace(/[_.]/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
