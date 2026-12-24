/**
 * Display text of the policy screens: section and field labels (i18n with tenant terminology, the server's label in the
 * user's language as fallback), translated select options and units, formatted values and the inline validation text.
 */
import { useMemo } from 'react';
import { getLocale, hasMessage, t, type MessageKey, type Vars } from '@/i18n';
import { humanize } from '@/lib/format';
import { useTerm } from '@/hooks';
import type { Terminology } from '@/types';
import type { P4PolicyField } from './policy';
import { checkPolicyValue } from './policy';

/** Terminology as message variables: `{visits}` → "Visits", `{visits_l}` → "visits" (mid-sentence). */
export function termVars(term: Partial<Terminology> | undefined): Vars {
  const out: Vars = {};
  for (const [k, v] of Object.entries(term ?? {})) {
    if (typeof v !== 'string') continue;
    out[k] = v;
    out[`${k}_l`] = v.toLowerCase();
  }
  return out;
}

export function sectionLabel(section: string, vars: Vars = {}): string {
  const k = `rbac.policy.section.${section}`;
  return hasMessage(k) ? t(k as MessageKey, vars) : humanize(section);
}

export function fieldLabel(f: Pick<P4PolicyField, 'path' | 'label' | 'labels'>, vars: Vars = {}): string {
  const locale = getLocale();
  const server = f.labels?.[locale as 'en' | 'hi' | 'mr'];
  // A translated server label wins outside English (the web bundles are English today).
  if (locale !== 'en' && server) return server;
  const k = `rbac.policy.f.${f.path}`;
  return hasMessage(k) ? t(k as MessageKey, vars) : f.labels?.en || f.label;
}

/** Optional one-line explanation of a policy field (`rbac.policy.h.<path>`; UI review L3). */
export function fieldHint(path: string, vars: Vars = {}): string | null {
  const k = `rbac.policy.h.${path}`;
  return hasMessage(k) ? t(k as MessageKey, vars) : null;
}

export function optionLabel(path: string, value: string, vars: Vars = {}): string {
  const k = `rbac.policy.opt.${path}.${value}`;
  return hasMessage(k) ? t(k as MessageKey, vars) : humanize(value);
}

export function unitLabel(unit: string | undefined): string {
  if (!unit) return '';
  const k = `rbac.policy.unit.${unit}`;
  return hasMessage(k) ? t(k as MessageKey) : unit;
}

export function formatPolicyValue(f: P4PolicyField | undefined, v: unknown, vars: Vars = {}): string {
  if (v === undefined || v === null) return '—';
  if (!f) return String(v);
  if (f.kind === 'bool') return v ? t('rbac.policy.on') : t('rbac.policy.off');
  if (f.kind === 'select') return optionLabel(f.path, String(v), vars);
  if (f.kind === 'number') return `${v}${f.unit ? ` ${unitLabel(f.unit)}` : ''}`;
  return String(v);
}

/** Inline validation text of a value (null = valid). Same rule as the server, in words for people. */
export function policyValueError(f: P4PolicyField, v: unknown): string | null {
  if (!checkPolicyValue(f, v)) return null;
  switch (f.kind) {
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return t('rbac.policy.err.required');
      if (f.integer && !Number.isInteger(v)) return t('rbac.policy.err.whole');
      return t('rbac.policy.err.range', { min: f.min ?? '—', max: f.max ?? '—', unit: unitLabel(f.unit) }).trim();
    case 'time':
      return t('rbac.policy.err.time');
    default:
      return t('rbac.policy.err.choose');
  }
}

/** The helpers above bound to the tenant terminology. */
export function usePolicyText() {
  const term = useTerm();
  return useMemo(() => {
    const vars = termVars(term);
    return {
      vars,
      section: (s: string) => sectionLabel(s, vars),
      field: (f: P4PolicyField) => fieldLabel(f, vars),
      hint: (path: string) => fieldHint(path, vars),
      option: (path: string, v: string) => optionLabel(path, v, vars),
      value: (f: P4PolicyField | undefined, v: unknown) => formatPolicyValue(f, v, vars),
    };
  }, [term]);
}
