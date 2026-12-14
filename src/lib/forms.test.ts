import { describe, expect, it } from 'vitest';
import { FIELD_TYPES, defaultValues, displayValue, isEmptyValue, isFieldVisible, ruleMatches, toJsonSchema, toUiSchema, validateValues } from './forms';
import type { FieldDef, FieldType } from '@/types';

const f = (key: string, type: FieldType, patch: Partial<FieldDef> = {}): FieldDef => ({ id: key, key, label: key[0].toUpperCase() + key.slice(1), type, required: false, ...patch });

describe('forms visibility', () => {
  it('detects empty values', () => {
    expect([undefined, null, '', []].every(isEmptyValue)).toBe(true);
    expect([0, false, 'x', ['a']].some(isEmptyValue)).toBe(false);
  });

  it('evaluates every visibility operator', () => {
    const v = { outcome: 'Order', qty: 5, tags: ['a', 'b'], done: true, none: '' };
    expect(ruleMatches({ fieldKey: 'outcome', operator: 'filled' }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'none', operator: 'filled' }, v)).toBe(false);
    expect(ruleMatches({ fieldKey: 'none', operator: 'empty' }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'done', operator: 'empty' }, { done: false })).toBe(true);
    expect(ruleMatches({ fieldKey: 'outcome', operator: 'eq', value: 'Order' }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'done', operator: 'eq', value: true }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'done', operator: 'neq', value: true }, v)).toBe(false);
    expect(ruleMatches({ fieldKey: 'outcome', operator: 'neq', value: 'No order' }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'qty', operator: 'gt', value: 4 }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'qty', operator: 'lt', value: 4 }, v)).toBe(false);
    expect(ruleMatches({ fieldKey: 'outcome', operator: 'in', value: 'Order, Demo' }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'tags', operator: 'in', value: ['b', 'z'] }, v)).toBe(true);
    expect(ruleMatches({ fieldKey: 'tags', operator: 'in', value: ['z'] }, v)).toBe(false);
    expect(ruleMatches({ fieldKey: 'x', operator: 'unknown' as never }, v)).toBe(true);
  });

  it('hides children of hidden parents (cascading visibility)', () => {
    const fields = [
      f('outcome', 'dropdown', { options: ['Order', 'No order'] }),
      f('orderValue', 'currency', { visibleIf: { fieldKey: 'outcome', operator: 'eq', value: 'Order' } }),
      f('discount', 'number', { visibleIf: { fieldKey: 'orderValue', operator: 'gt', value: 1000 } }),
    ];
    expect(isFieldVisible(fields[0], {})).toBe(true);
    expect(isFieldVisible(fields[2], { outcome: 'No order', orderValue: 5000 }, fields)).toBe(false);
    expect(isFieldVisible(fields[2], { outcome: 'No order', orderValue: 5000 })).toBe(true);
    expect(isFieldVisible(fields[2], { outcome: 'Order', orderValue: 5000 }, fields)).toBe(true);
  });
});

describe('forms validation', () => {
  const fields = [
    f('name', 'text', { required: true }),
    f('qty', 'number', { min: 1, max: 10 }),
    f('mobile', 'phone', { pattern: '^[6-9]\\d{9}$' }),
    f('code', 'text', { pattern: '[' }),
    f('email', 'email'),
    f('reason', 'textarea', { required: true, visibleIf: { fieldKey: 'qty', operator: 'gt', value: 5 } }),
  ];

  it('reports required, range, pattern and email errors', () => {
    expect(validateValues(fields, { qty: 'abc', mobile: '12345', email: 'bad', code: 'x' })).toEqual({
      name: 'Name is required',
      qty: 'Must be a number',
      mobile: 'Enter a valid 10-digit mobile number',
      email: 'Enter a valid email',
    });
    expect(validateValues(fields, { name: 'A', qty: 0 }).qty).toBe('Must be ≥ 1');
    expect(validateValues(fields, { name: 'A', qty: 11 })).toEqual({ qty: 'Must be ≤ 10', reason: 'Reason is required' });
  });

  it('skips hidden required fields and accepts valid input', () => {
    expect(validateValues(fields, { name: 'A', qty: 3, mobile: '9876543210', email: 'a@b.co' })).toEqual({});
    expect(validateValues([f('sku', 'text', { pattern: '^S' })], { sku: 'X1' })).toEqual({ sku: 'Invalid format' });
  });
});

describe('forms schema generation', () => {
  const fields = [
    f('name', 'text', { required: true, helpText: 'Full name', pattern: '^[A-Z]' }),
    f('qty', 'number', { min: 1, max: 9 }),
    f('rating', 'rating'),
    f('amount', 'currency'),
    f('ok', 'checkbox'),
    f('day', 'date'),
    f('at', 'time'),
    f('mail', 'email'),
    f('kind', 'dropdown', { options: ['A', 'B'] }),
    f('tags', 'multiselect', { options: ['x'] }),
    f('where', 'geo'),
    f('pic', 'photo'),
    f('sig', 'signature'),
    f('ref', 'reference', { referenceEntity: 'customer' }),
    f('why', 'textarea', { required: true, visibleIf: { fieldKey: 'kind', operator: 'eq', value: 'B' } }),
    f('which', 'text', { required: true, visibleIf: { fieldKey: 'kind', operator: 'in', value: ['A'] } }),
  ];

  it('produces a JSON Schema with types, required list and conditional requirements', () => {
    const s = toJsonSchema(fields, 'Visit') as { required: string[]; properties: Record<string, Record<string, unknown>>; allOf: unknown[] };
    expect(s.required).toEqual(['name']);
    expect(s.properties.name).toMatchObject({ type: 'string', pattern: '^[A-Z]', description: 'Full name' });
    expect(s.properties.qty).toMatchObject({ type: 'number', minimum: 1, maximum: 9 });
    expect(s.properties.amount).toMatchObject({ type: 'number', minimum: 0, 'x-format': 'currency' });
    expect(s.properties.ok.type).toBe('boolean');
    expect(s.properties.day.format).toBe('date');
    expect(s.properties.at.format).toBe('time');
    expect(s.properties.mail.format).toBe('email');
    expect(s.properties.kind.enum).toEqual(['A', 'B']);
    expect(s.properties.tags).toMatchObject({ type: 'array', uniqueItems: true });
    expect(s.properties.where.required).toEqual(['lat', 'lng']);
    expect(s.properties.pic['x-media']).toBe('photo');
    expect(s.properties.ref['x-ref-entity']).toBe('customer');
    expect(s.allOf).toEqual([
      { if: { properties: { kind: { const: 'B' } } }, then: { required: ['why'] } },
      { if: { properties: { kind: { enum: ['A'] } } }, then: { required: ['which'] } },
    ]);
    expect(toJsonSchema([f('a', 'text')], 'x')).not.toHaveProperty('allOf');
  });

  it('produces a UI schema with order, widgets and visibility', () => {
    const ui = toUiSchema([f('a', 'text', { placeholder: 'Type', width: 'half' }), fields[14]]);
    expect(ui['ui:order']).toEqual(['a', 'why']);
    expect(ui.a).toEqual({ 'ui:widget': 'text', 'ui:placeholder': 'Type', 'ui:width': 'half' });
    expect(ui.why).toMatchObject({ 'ui:visibleIf': { fieldKey: 'kind' } });
  });

  it('computes defaults and display values', () => {
    expect(defaultValues([f('a', 'text', { defaultValue: 'x' }), f('b', 'checkbox'), f('c', 'multiselect'), f('d', 'text')])).toEqual({ a: 'x', b: false, c: [] });
    expect(displayValue(undefined, '')).toBe('—');
    expect(displayValue(undefined, 5)).toBe('5');
    expect(displayValue(f('a', 'checkbox'), true)).toBe('Yes');
    expect(displayValue(f('a', 'checkbox'), false)).toBe('No');
    expect(displayValue(f('a', 'multiselect'), ['x', 'y'])).toBe('x, y');
    expect(displayValue(f('a', 'multiselect'), 'x')).toBe('x');
    expect(displayValue(f('a', 'currency'), 125000)).toBe('₹1,25,000');
    expect(displayValue(f('a', 'rating', { max: 10 }), 7)).toBe('7 / 10');
    expect(displayValue(f('a', 'photo'), 2)).toBe('2 photo(s)');
    expect(displayValue(f('a', 'photo'), 'key')).toBe('Photo captured');
    expect(displayValue(f('a', 'signature'), 'k')).toBe('Signed');
    expect(displayValue(f('a', 'geo'), { lat: 18.5, lng: 73.123456 })).toBe('18.50000, 73.12346');
    expect(displayValue(f('a', 'geo'), 'x')).toBe('x');
    expect(displayValue(f('a', 'text'), 'hello')).toBe('hello');
  });

  it('has palette metadata for every field type', () => {
    for (const meta of Object.values(FIELD_TYPES)) expect(meta.label).toBeTruthy();
  });
});
