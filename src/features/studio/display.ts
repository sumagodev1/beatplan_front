/**
 * Display text of record values (PHASE6_CONTRACT §11.3) for lists and detail views: option labels (static options or
 * a loaded source), lookups, booleans, files, geo points, repeat rows. No business rules — the engine and the server
 * own validation; this only formats.
 */
import { getLocale, t } from '@/i18n';
import { labelIn, optionSource, staticOptions, type Field, type FormSchema } from '@/features/forms/engine';
import type { ResolvedOption } from '@/features/forms/FormRenderer';
import { fmtNumber } from '@/lib/format';
import { formatOrgDate, formatOrgDateTime } from '@/lib/orgFormat';

export type OptionMaps = Record<string, ResolvedOption[] | undefined>;

const L = (labels: Record<string, string> | undefined, fallback: string) => labelIn(labels, getLocale(), fallback);
export const fieldLabel = (f: Field) => L(f.labels, f.key);

function optionText(f: Field, v: string, maps: OptionMaps): string {
  const st = staticOptions(f);
  if (st) return L(st.find((o) => o.value === v)?.labels, v);
  const src = optionSource(f);
  const hit = src ? maps[src]?.find((o) => o.value === v) : undefined;
  return hit?.label ?? v;
}

/** One value as text ('—' when empty). */
export function displayValue(f: Field, v: unknown, maps: OptionMaps = {}): string {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '—';
  switch (f.type) {
    case 'checkbox':
      return v === true ? t('rec.yes') : t('rec.no');
    case 'dropdown':
    case 'radio':
    case 'multiselect':
    case 'lookup':
      return (Array.isArray(v) ? v : [v]).map((x) => optionText(f, String(x), maps)).join(', ');
    case 'photo':
    case 'file': {
      const list = Array.isArray(v) ? v : [v];
      return t('rec.files', { n: list.length });
    }
    case 'signature':
      return t('rec.signed');
    case 'geo': {
      const g = v as { lat?: number; lng?: number };
      return typeof g.lat === 'number' && typeof g.lng === 'number' ? `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}` : '—';
    }
    case 'repeat':
      return t('rec.rows', { n: Array.isArray(v) ? v.length : 0 });
    case 'rating':
      return `${String(v)} ★`;
    case 'number':
    case 'decimal':
    case 'currency':
      return typeof v === 'number' && Number.isFinite(v) ? fmtNumber(v) : String(v);
    case 'date':
      return typeof v === 'string' ? formatOrgDate(v) : String(v);
    case 'datetime':
      return typeof v === 'string' ? formatOrgDateTime(v) : String(v);
    default:
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
  }
}

/** Top-level value fields by key (sections left out). */
export function fieldMap(schema: FormSchema): Map<string, Field> {
  return new Map(schema.fields.filter((f) => f.type !== 'section').map((f) => [f.key, f]));
}

/** Option sources used by the given fields. */
export function sourcesOf(fields: readonly Field[]): string[] {
  return [...new Set(fields.map(optionSource).filter((s): s is string => Boolean(s)))].sort();
}
