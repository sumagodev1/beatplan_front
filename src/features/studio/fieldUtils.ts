import type { FieldDef, FieldType, VisibilityOperator } from '@/types';
import { FIELD_TYPES } from '@/lib/forms';
import { slugify, uid } from '@/lib/utils';

export const FIELD_DRAG_TYPE = 'application/x-beatplan-field-type';
export const FIELD_MOVE_TYPE = 'application/x-beatplan-field-id';

export function uniqueKey(base: string, taken: string[]): string {
  const root = slugify(base) || 'field';
  let key = root;
  let i = 2;
  while (taken.includes(key)) key = `${root}_${i++}`;
  return key;
}

/** A fresh field with sensible defaults for its type. */
export function newField(type: FieldType, existing: FieldDef[]): FieldDef {
  const meta = FIELD_TYPES[type];
  const key = uniqueKey(meta.label, existing.map((f) => f.key));
  const f: FieldDef = { id: uid('fld'), key, label: meta.label, type, required: false, width: 'full', visibleIf: null };
  if (type === 'dropdown' || type === 'multiselect') f.options = ['Option 1', 'Option 2', 'Option 3'];
  if (type === 'rating') f.max = 5;
  if (type === 'photo') f.max = 3;
  if (type === 'phone') f.pattern = '^[6-9]\\d{9}$';
  if (type === 'currency') f.min = 0;
  if (type === 'reference') f.referenceEntity = 'customer';
  return f;
}

export const OPERATOR_LABEL: Record<VisibilityOperator, string> = {
  eq: 'equals',
  neq: 'does not equal',
  gt: 'is greater than',
  lt: 'is less than',
  in: 'is one of',
  filled: 'is filled',
  empty: 'is empty',
};

export function describeRule(field: FieldDef, all: FieldDef[]): string | null {
  const r = field.visibleIf;
  if (!r) return null;
  const src = all.find((f) => f.key === r.fieldKey);
  const name = src?.label ?? r.fieldKey;
  if (r.operator === 'filled' || r.operator === 'empty') return `Shown when “${name}” ${OPERATOR_LABEL[r.operator]}`;
  const v = Array.isArray(r.value) ? r.value.join(', ') : typeof r.value === 'boolean' ? (r.value ? 'Yes' : 'No') : String(r.value ?? '');
  return `Shown when “${name}” ${OPERATOR_LABEL[r.operator]} ${v}`;
}

/** Move an item in an array to a new index (returns a new array). */
export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  const out = arr.slice();
  const [it] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, it);
  return out;
}

/** Short human summary of what changed between two field lists. */
export function fieldDiffSummary(before: FieldDef[], after: FieldDef[]): string {
  const bk = new Map(before.map((f) => [f.id, f]));
  const ak = new Map(after.map((f) => [f.id, f]));
  const added = after.filter((f) => !bk.has(f.id)).length;
  const removed = before.filter((f) => !ak.has(f.id)).length;
  const changed = after.filter((f) => bk.has(f.id) && JSON.stringify(bk.get(f.id)) !== JSON.stringify(f)).length;
  const reordered = !added && !removed && before.map((f) => f.id).join() !== after.map((f) => f.id).join();
  const parts = [added && `+${added} field${added > 1 ? 's' : ''}`, removed && `−${removed} field${removed > 1 ? 's' : ''}`, changed && `${changed} edited`, reordered && 'reordered'].filter(Boolean);
  return parts.length ? parts.join(', ') : 'settings updated';
}

export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Normalise fields before publishing: trim options, drop empty ones, drop stale rules. */
export function cleanFields(fields: FieldDef[]): FieldDef[] {
  const keys = new Set(fields.map((f) => f.key));
  return fields.map((f) => {
    const out: FieldDef = { ...f, label: f.label.trim() || f.key };
    if (out.options) out.options = Array.from(new Set(out.options.map((o) => o.trim()).filter(Boolean)));
    if (out.visibleIf && !keys.has(out.visibleIf.fieldKey)) out.visibleIf = null;
    return out;
  });
}

/** Problems that block publishing a field list. */
export function fieldProblems(fields: FieldDef[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  fields.forEach((f, i) => {
    // Built-in (system) fields keep their platform keys (e.g. contactPerson) and cannot be edited, so only custom keys are checked.
    if (!f.system && !/^[a-z][a-z0-9_]*$/.test(f.key)) out.push(`“${f.label}”: key “${f.key}” is not valid`);
    if (seen.has(f.key)) out.push(`Duplicate key “${f.key}”`);
    seen.add(f.key);
    if ((f.type === 'dropdown' || f.type === 'multiselect') && !(f.options ?? []).some((o) => o.trim())) out.push(`“${f.label}” needs at least one option`);
    if (f.type === 'reference' && !f.referenceEntity) out.push(`“${f.label}” must reference an entity`);
    if (f.min !== undefined && f.max !== undefined && f.min > f.max) out.push(`“${f.label}”: minimum is greater than maximum`);
    if (f.pattern) {
      try {
        new RegExp(f.pattern);
      } catch {
        out.push(`“${f.label}”: invalid regex pattern`);
      }
    }
    if (f.visibleIf) {
      const srcIdx = fields.findIndex((x) => x.key === f.visibleIf!.fieldKey);
      if (srcIdx < 0) out.push(`“${f.label}”: condition refers to a missing field`);
      else if (srcIdx >= i) out.push(`“${f.label}”: condition field must be placed above it`);
    }
  });
  return out;
}
