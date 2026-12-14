/**
 * Stable error code → message mapping for the Phase 3 screens (PHASE3_CONTRACT §1). Screens switch on `code` and
 * `details.reason`, never on the server's message text. Codes not listed here fall back to the auth mapping.
 */
import { ApiError } from '@/api';
import { authErrorView } from '@/auth';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { planPreflightSchema, overridePreflightSchema, type OverridePreflight, type PlanPreflight } from './schemas';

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
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : undefined);
const label = (v: unknown) => (v === null ? t('p.unlimited') : v === undefined ? '—' : String(v));

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (!code || e.code === code);
}

export function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'FORBIDDEN' || e.status === 403) && e.code !== 'MODULE_NOT_ENABLED' && e.code !== 'FEATURE_NOT_INCLUDED';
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

function validationFields(details: unknown): Record<string, string> | undefined {
  if (!Array.isArray(details)) return undefined;
  const out: Record<string, string> = {};
  for (const d of details) {
    if (d && typeof d === 'object' && 'path' in d) {
      const path = Array.isArray((d as Details).path) ? ((d as Details).path as unknown[]).join('.') : String((d as Details).path);
      if (!out[path]) out[path] = String((d as Details).message ?? '');
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function platformErrorView(e: unknown): PlatformErrorView {
  if (!(e instanceof ApiError)) {
    const v = authErrorView(e);
    return { code: v.code, title: v.title, message: v.message };
  }
  const d = (e.details ?? {}) as Details;
  const key = (k: string) => k as MessageKey;
  const title = (code: string) => (hasMessage(`err.${code}.title`) ? t(key(`err.${code}.title`)) : t('err.generic.title'));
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
      return { code: e.code, title: title(e.code), message: t('err.HIERARCHY_LIMIT_EXCEEDED', { level: label(d.levelOrder), limit: label(d.limit) }), upgradeHint: true };
    case 'QUOTA_EXCEEDED': {
      const preflight = preflightOf(e);
      if (preflight) return { code: e.code, title: title(e.code), message: t('err.QUOTA_EXCEEDED.preflight'), preflight };
      const limit = num(d.limit);
      return { code: e.code, title: title(e.code), message: t('err.QUOTA_EXCEEDED', { level: label(d.levelOrder), limit: label(limit ?? null), used: label(d.used) }), upgradeHint: true };
    }
    case 'STORAGE_LIMIT_EXCEEDED':
      return { code: e.code, title: title(e.code), message: t('err.STORAGE_LIMIT_EXCEEDED'), upgradeHint: true };
    case 'INVALID_TRANSITION':
      return { code: e.code, title: title(e.code), message: t('err.INVALID_TRANSITION') };
    case 'CONFLICT': {
      const reason = String(d.reason ?? '');
      return { code: e.code, title: title(e.code), message: hasMessage(`err.CONFLICT.${reason}`) ? t(key(`err.CONFLICT.${reason}`)) : t('err.CONFLICT') };
    }
    case 'DUPLICATE':
      return { code: e.code, title: title(e.code), message: t('err.DUPLICATE') };
    case 'NOT_FOUND':
      return { code: e.code, title: title(e.code), message: t('err.NOT_FOUND') };
    case 'FORBIDDEN':
      return { code: e.code, title: title(e.code), message: d.reason === 'SUPPORT_ACCESS_REQUIRED' ? t('err.FORBIDDEN.SUPPORT_ACCESS_REQUIRED') : t('err.FORBIDDEN') };
    case 'VALIDATION_FAILED':
      return { code: e.code, title: title(e.code), message: t('err.VALIDATION_FAILED'), fields: validationFields(e.details) };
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

/** Catalogue labels (data from GET /platform/features), remembered when a screen loads the catalogue. */
const featureLabels = new Map<string, string>();
export function rememberFeatureLabels(rows: { key: string; labels: { en?: string } }[]) {
  for (const r of rows) if (r.labels.en) featureLabels.set(r.key, r.labels.en);
}

/** Human label of an entitlement key: the catalogue label when known, else the key humanized. */
export function featureName(key: string): string {
  if (!key) return '—';
  const known = featureLabels.get(key);
  if (known) return known;
  const s = key.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Label of a server code in a namespace (`status.TRIAL`), falling back to the code humanized. */
export function codeLabel(ns: string, code: string | null | undefined): string {
  if (!code) return '—';
  const k = `${ns}.${code}`;
  if (hasMessage(k)) return t(k);
  const s = code.replace(/[_.]/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
