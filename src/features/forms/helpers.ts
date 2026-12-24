/**
 * Web helpers around the shared engine (no rules of their own): condition test with "absent = true", field walking,
 * option sources, label picking. Business rules stay in the engine.
 */
import { applyLogic, truthy, type EngineContext, type Field, type FieldOption, type FormSchema, type Labels, type Logic } from '@/generated/form-engine';

/** A condition: absent (null / undefined) is true; a broken or too expensive expression counts as "not met". */
export function testLogic(logic: Logic | null | undefined, data: unknown, ctx: EngineContext = {}): boolean {
  if (logic === undefined || logic === null) return true;
  try {
    return truthy(applyLogic(logic, data, ctx));
  } catch {
    return false;
  }
}

/** Every field in order, including the children of repeating groups (with their parent). */
export function walkFields(fields: readonly Field[], visit: (f: Field, parent: Field | null) => void, parent: Field | null = null) {
  for (const f of fields) {
    visit(f, parent);
    if (f.type === 'repeat' && f.fields) walkFields(f.fields, visit, f);
  }
}

/** Static options of a field, or null when they come from a source (`master:<listKey>`). */
export function staticOptions(f: Field): FieldOption[] | null {
  return Array.isArray(f.options) ? f.options : null;
}

/** Where a field's choices come from: `master:<key>` (options or master lookup), `entity:<key>` (entity lookup), else null. */
export function optionSource(f: Field): string | null {
  if (typeof f.options === 'string' && f.options) return f.options;
  if (f.type === 'lookup' && f.lookup) return f.lookup.master ? `master:${f.lookup.master}` : f.lookup.entity ? `entity:${f.lookup.entity}` : null;
  return null;
}

/** Label in the locale, else English, else the fallback (a key). */
export function labelIn(labels: Labels | undefined | null, locale: string, fallback = ''): string {
  if (!labels) return fallback;
  return labels[locale] || labels.en || fallback;
}

/** Top-level value fields (sections excluded). */
export function topFields(schema: FormSchema): Field[] {
  return schema.fields.filter((f) => f.type !== 'section');
}

export const emptySchema = (): FormSchema => ({ schemaVersion: 1, fields: [] });
