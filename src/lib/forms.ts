import type { FieldDef, FieldType, VisibilityRule } from '@/types';
import { applyLogic, truthy as engineTruthy, type Logic } from '@/generated/form-engine';
import { orgDayOf } from '@/lib/time';

export interface FieldTypeMeta {
  label: string;
  icon: string;
  group: 'Basic' | 'Choice' | 'Media & evidence' | 'Location' | 'Advanced';
  description: string;
}

/** Field palette for the Entity & Form builders. */
export const FIELD_TYPES: Record<FieldType, FieldTypeMeta> = {
  text: { label: 'Text', icon: 'Type', group: 'Basic', description: 'Single-line text' },
  textarea: { label: 'Long text', icon: 'AlignLeft', group: 'Basic', description: 'Multi-line notes' },
  number: { label: 'Number', icon: 'Hash', group: 'Basic', description: 'Integer or decimal with min/max' },
  currency: { label: 'Currency', icon: 'IndianRupee', group: 'Basic', description: 'Amount in tenant currency' },
  date: { label: 'Date', icon: 'Calendar', group: 'Basic', description: 'Calendar date' },
  time: { label: 'Time', icon: 'Clock', group: 'Basic', description: 'Time of day' },
  phone: { label: 'Phone', icon: 'Phone', group: 'Basic', description: 'Mobile number with pattern check' },
  email: { label: 'Email', icon: 'Mail', group: 'Basic', description: 'Email address' },
  dropdown: { label: 'Dropdown', icon: 'ChevronDownSquare', group: 'Choice', description: 'Pick one option' },
  multiselect: { label: 'Multi-select', icon: 'ListChecks', group: 'Choice', description: 'Pick several options' },
  checkbox: { label: 'Yes / No', icon: 'SquareCheck', group: 'Choice', description: 'Boolean toggle' },
  rating: { label: 'Rating', icon: 'Star', group: 'Choice', description: '1–5 star score' },
  photo: { label: 'Photo', icon: 'Camera', group: 'Media & evidence', description: 'Camera capture, compressed on device' },
  signature: { label: 'Signature', icon: 'PenLine', group: 'Media & evidence', description: 'Customer / approver signature pad' },
  qr: { label: 'QR / barcode', icon: 'QrCode', group: 'Media & evidence', description: 'Scan asset or checkpoint tag' },
  geo: { label: 'Geo-point', icon: 'MapPin', group: 'Location', description: 'GPS location with accuracy' },
  reference: { label: 'Reference', icon: 'Link', group: 'Advanced', description: 'Link to another entity record' },
};

export function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/**
 * A builder visibility rule as JSONLogic for the generated form engine (the backend's own evaluator), so the old
 * sample-data forms decide visibility exactly like the server and the phone.
 */
export function ruleLogic(rule: VisibilityRule): Logic {
  const v = { var: rule.fieldKey };
  const filled = { and: [{ '!': { missing: [rule.fieldKey] } }, { '!==': [v, false] }, { '!==': [v, []] }] };
  switch (rule.operator) {
    case 'filled':
      return filled;
    case 'empty':
      return { '!': filled };
    case 'eq':
    case 'neq': {
      const same = typeof rule.value === 'boolean' ? { '===': [{ '!!': v }, rule.value] } : { '===': [{ cat: [{ if: [{ '==': [v, null] }, '', v] }] }, String(rule.value ?? '')] };
      return rule.operator === 'eq' ? same : { '!': same };
    }
    case 'gt':
      return { '>': [v, Number(rule.value)] };
    case 'lt':
      return { '<': [v, Number(rule.value)] };
    case 'in': {
      const list = Array.isArray(rule.value) ? rule.value.map(String) : String(rule.value ?? '').split(',').map((x) => x.trim());
      return { or: [{ some: [{ if: [{ '==': [v, null] }, [], v] }, { in: [{ cat: [{ var: '' }] }, list] }] }, { in: [{ cat: [{ if: [{ '==': [v, null] }, '', v] }] }, list] }] };
    }
    default:
      return true;
  }
}

export function ruleMatches(rule: VisibilityRule, values: Record<string, unknown>): boolean {
  try {
    return engineTruthy(applyLogic(ruleLogic(rule), values, { today: orgDayOf() }));
  } catch {
    return false;
  }
}

/** Conditional visibility, evaluated identically on web and mobile renderers. */
export function isFieldVisible(field: FieldDef, values: Record<string, unknown>, all?: FieldDef[]): boolean {
  if (!field.visibleIf) return true;
  if (all) {
    const parent = all.find((f) => f.key === field.visibleIf!.fieldKey);
    if (parent && !isFieldVisible(parent, values, all)) return false;
  }
  return ruleMatches(field.visibleIf, values);
}

/** Server-side style validation (mirrors AJV JSON Schema validation in the PRD). */
export function validateValues(fields: FieldDef[], values: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (!isFieldVisible(f, values, fields)) continue;
    const v = values[f.key];
    if (f.required && (isEmptyValue(v) || (f.type === 'checkbox' && v !== true && v !== false && v === undefined))) {
      errors[f.key] = `${f.label} is required`;
      continue;
    }
    if (isEmptyValue(v)) continue;
    if (f.type === 'number' || f.type === 'currency' || f.type === 'rating') {
      const n = Number(v);
      if (Number.isNaN(n)) errors[f.key] = 'Must be a number';
      else if (f.min !== undefined && n < f.min) errors[f.key] = `Must be ≥ ${f.min}`;
      else if (f.max !== undefined && n > f.max) errors[f.key] = `Must be ≤ ${f.max}`;
    }
    if ((f.type === 'text' || f.type === 'phone') && f.pattern) {
      try {
        if (!new RegExp(f.pattern).test(String(v))) errors[f.key] = f.type === 'phone' ? 'Enter a valid 10-digit mobile number' : 'Invalid format';
      } catch {
        /* invalid pattern in metadata — ignore */
      }
    }
    if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v))) errors[f.key] = 'Enter a valid email';
  }
  return errors;
}

function schemaForField(f: FieldDef): Record<string, unknown> {
  const base: Record<string, unknown> = { title: f.label };
  if (f.helpText) base.description = f.helpText;
  switch (f.type) {
    case 'number':
    case 'rating':
      return { ...base, type: 'number', ...(f.min !== undefined && { minimum: f.min }), ...(f.max !== undefined && { maximum: f.max }) };
    case 'currency':
      return { ...base, type: 'number', minimum: f.min ?? 0, 'x-format': 'currency' };
    case 'checkbox':
      return { ...base, type: 'boolean' };
    case 'date':
      return { ...base, type: 'string', format: 'date' };
    case 'time':
      return { ...base, type: 'string', format: 'time' };
    case 'email':
      return { ...base, type: 'string', format: 'email' };
    case 'dropdown':
      return { ...base, type: 'string', enum: f.options ?? [] };
    case 'multiselect':
      return { ...base, type: 'array', items: { type: 'string', enum: f.options ?? [] }, uniqueItems: true };
    case 'geo':
      return { ...base, type: 'object', required: ['lat', 'lng'], properties: { lat: { type: 'number' }, lng: { type: 'number' }, accuracy: { type: 'number' } } };
    case 'photo':
    case 'signature':
      return { ...base, type: 'string', 'x-media': f.type, description: 'Object-storage key (pre-signed upload)' };
    case 'reference':
      return { ...base, type: 'string', format: 'uuid', 'x-ref-entity': f.referenceEntity };
    default:
      return { ...base, type: 'string', ...(f.pattern && { pattern: f.pattern }) };
  }
}

/** Generates the json_schema stored in dynamic_entities / forms. */
export function toJsonSchema(fields: FieldDef[], title: string): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const f of fields) properties[f.key] = schemaForField(f);
  const conditional = fields.filter((f) => f.visibleIf && f.required);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title,
    type: 'object',
    additionalProperties: false,
    required: fields.filter((f) => f.required && !f.visibleIf).map((f) => f.key),
    properties,
    ...(conditional.length > 0 && {
      allOf: conditional.map((f) => ({
        if: { properties: { [f.visibleIf!.fieldKey]: f.visibleIf!.operator === 'in' ? { enum: f.visibleIf!.value } : { const: f.visibleIf!.value } } },
        then: { required: [f.key] },
      })),
    }),
  };
}

/** ui_schema consumed by the web and React Native renderers. */
export function toUiSchema(fields: FieldDef[]): Record<string, unknown> {
  return {
    'ui:order': fields.map((f) => f.key),
    ...Object.fromEntries(
      fields.map((f) => [
        f.key,
        {
          'ui:widget': f.type,
          ...(f.placeholder && { 'ui:placeholder': f.placeholder }),
          ...(f.width && { 'ui:width': f.width }),
          ...(f.visibleIf && { 'ui:visibleIf': f.visibleIf }),
        },
      ]),
    ),
  };
}

export function defaultValues(fields: FieldDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.defaultValue !== undefined) out[f.key] = f.defaultValue;
    else if (f.type === 'checkbox') out[f.key] = false;
    else if (f.type === 'multiselect') out[f.key] = [];
  }
  return out;
}

export function displayValue(field: FieldDef | undefined, value: unknown): string {
  if (isEmptyValue(value)) return '—';
  if (!field) return String(value);
  switch (field.type) {
    case 'checkbox':
      return value ? 'Yes' : 'No';
    case 'multiselect':
      return Array.isArray(value) ? value.join(', ') : String(value);
    case 'currency':
      return `₹${Number(value).toLocaleString('en-IN')}`;
    case 'rating':
      return `${value} / ${field.max ?? 5}`;
    case 'photo':
      return typeof value === 'number' ? `${value} photo(s)` : 'Photo captured';
    case 'signature':
      return 'Signed';
    case 'geo': {
      const g = value as { lat: number; lng: number };
      return g && typeof g === 'object' ? `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}` : String(value);
    }
    default:
      return String(value);
  }
}
