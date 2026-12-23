/**
 * The answers of a filled form, readable (one renderer for every place that shows answers: form submissions, entity
 * records, the visit page): the question labels of the form version that was filled in, option labels, yes / no,
 * dates, numbers, pictures and signatures as images, files with the audited viewer. Values whose key is not in the
 * schema (an older version) stay at the end, still readable; without a usable schema every value is shown untyped.
 */
import { useMemo } from 'react';
import { KeyValue } from '@/components/ui';
import { migrate, type Field, type FormSchema } from '@/features/forms/engine';
import { DetailValue, UntypedValue, wideValue } from './DetailValue';
import { fieldLabel, fieldMap } from './display';
import { useLookupTitles, useOptionMaps } from './optionMaps';

/** A schema as stored by the server (v1, or an older v0 shape), or null when it is not a form schema. */
export function readFormSchema(schema: unknown): FormSchema | null {
  if (!schema || typeof schema !== 'object' || !Array.isArray((schema as { fields?: unknown }).fields)) return null;
  try {
    return migrate(schema);
  } catch {
    return null;
  }
}

const NONE: readonly Field[] = [];

/** `others: false` leaves out values whose key is not in the schema (entity records: system keys). */
export function FormAnswers({ schema, values, testId, empty, others = true }: { schema: unknown; values: Record<string, unknown>; testId: string; empty?: string; others?: boolean }) {
  const parsed = useMemo(() => readFormSchema(schema), [schema]);
  const fields = useMemo(() => (parsed ? [...fieldMap(parsed).values()] : NONE), [parsed]);
  const records = useMemo(() => [{ data: values }], [values]);
  const maps = useLookupTitles(fields, records, useOptionMaps(fields));
  const known = new Set(fields.map((f) => f.key));
  const typed = fields.filter((f) => values[f.key] !== undefined);
  const rest = others || !parsed ? Object.entries(values).filter(([k]) => !known.has(k)) : [];
  const items = [
    ...typed.map((f) => ({ label: fieldLabel(f), value: <DetailValue f={f} value={values[f.key]} maps={maps} testId={`${testId}-${f.key}`} />, full: wideValue(f) })),
    ...rest.map(([k, v]) => ({ label: k, value: <UntypedValue value={v} testId={`${testId}-${k}`} /> })),
  ];
  if (!items.length) return empty ? <p className="text-sm text-ink-3">{empty}</p> : null;
  return (
    <div data-testid={testId}>
      <KeyValue cols={2} items={items} />
    </div>
  );
}
