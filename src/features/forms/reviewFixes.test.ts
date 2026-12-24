/** Phase 6 UI review fixes: "always" rules, plain-language conditions, formulas, key renames, issue labels. */
import { describe, expect, it } from 'vitest';
import { describeCondition, isAlways, parseCondition } from './ConditionEditor';
import { formulaToLogic, logicToFormula } from './FormulaEditor';
import { conditionSummary, renameKey, schemaPathLabel } from './SchemaDesigner';
import { applyLogic, type FormSchema } from './engine';

const vars = [
  { path: 'category', label: 'Category', kind: 'choice' as const, options: [{ value: 'VEHICLE', label: 'Vehicle' }] },
  { path: 'amount', label: 'Amount', kind: 'number' as const },
  { path: 'ok', label: 'Checked', kind: 'bool' as const },
];

describe('H1: a new form rule opens in the visual builder', () => {
  it('treats the literal-true forms as "no condition"', () => {
    for (const l of [null, undefined, true, { '==': [1, 1] }, { '===': ['a', 'a'] }]) expect(isAlways(l)).toBe(true);
    expect(isAlways({ '==': [1, 2] })).toBe(false);
    expect(parseCondition({ '==': [1, 1] })).toEqual({ join: 'and', clauses: [] });
  });
});

describe('M7: conditions in plain language', () => {
  it('uses field and option labels', () => {
    expect(describeCondition({ '==': [{ var: 'category' }, 'VEHICLE'] }, vars)).toBe('Category is Vehicle');
    expect(describeCondition({ and: [{ '>': [{ var: 'amount' }, 5000] }, { '==': [{ var: 'ok' }, true] }] }, vars)).toBe('Amount is more than 5000 and Checked is Yes');
    expect(describeCondition({ '!': { var: 'amount' } }, vars)).toBe('Amount is empty');
    expect(describeCondition(null, vars)).toBeNull();
    expect(describeCondition({ if: [1, 2, 3] }, vars)).toMatch(/custom condition/);
  });
  it('summarises a field’s conditions for the canvas row', () => {
    const s: FormSchema = { schemaVersion: 1, fields: [{ key: 'category', type: 'dropdown', labels: { en: 'Category' }, options: [{ value: 'VEHICLE', labels: { en: 'Vehicle' } }] }, { key: 'plate', type: 'text', labels: { en: 'Plate' }, visibleIf: { '==': [{ var: 'category' }, 'VEHICLE'] } }] };
    expect(conditionSummary(s, { i: 1 })).toBe('Shown when Category is Vehicle');
    expect(conditionSummary(s, { i: 0 })).toBeNull();
  });
});

describe('M4: formula builder', () => {
  it('round-trips field and number steps (left to right)', () => {
    const f = { first: { kind: 'field' as const, path: 'qty' }, rest: [{ op: '*' as const, operand: { kind: 'field' as const, path: 'price' } }, { op: '-' as const, operand: { kind: 'number' as const, value: '5' } }] };
    const l = formulaToLogic(f);
    expect(l).toEqual({ '-': [{ '*': [{ var: 'qty' }, { var: 'price' }] }, 5] });
    expect(logicToFormula(l)).toEqual(f);
    expect(applyLogic(l, { qty: 2, price: 10 })).toBe(15);
    expect(formulaToLogic({ first: { kind: 'number', value: '1' }, rest: [{ op: '+', operand: { kind: 'number', value: '2' } }, { op: '+', operand: { kind: 'number', value: '3' } }] })).toEqual({ '+': [1, 2, 3] });
  });
  it('leaves other shapes to JSON', () => {
    expect(logicToFormula({ if: [1, 2, 3] })).toBeNull();
    expect(logicToFormula({ '+': [0, 0] })).not.toBeNull();
  });
});

describe('M5 / M7: keys follow labels; problems name the field', () => {
  const s: FormSchema = {
    schemaVersion: 1,
    fields: [
      { key: 'text1', type: 'text', labels: { en: 'Text 1' } },
      { key: 'num', type: 'number', labels: { en: 'Number' }, visibleIf: { '!!': { var: 'text1' } } },
      { key: 'rows', type: 'repeat', labels: { en: 'Rows' }, fields: [{ key: 'x', type: 'text', labels: { en: 'X' }, requiredIf: { '!!': { var: '$parent.text1' } } }] },
    ],
    rules: [{ key: 'r1', condition: { '!!': { var: 'text1' } }, fields: ['text1'] }],
  };
  it('renames every reference to a key', () => {
    const r = renameKey(s, 'text1', 'asset_tag');
    expect(r.fields[1].visibleIf).toEqual({ '!!': { var: 'asset_tag' } });
    expect(r.fields[2].fields?.[0].requiredIf).toEqual({ '!!': { var: '$parent.asset_tag' } });
    expect(r.rules?.[0].condition).toEqual({ '!!': { var: 'asset_tag' } });
    expect(r.rules?.[0].fields).toEqual(['asset_tag']);
  });
  it('maps engine paths to field labels', () => {
    expect(schemaPathLabel(s, 'fields.1.key')).toBe('Number');
    expect(schemaPathLabel(s, 'definition.schema.fields.2.fields.0.type')).toBe('Rows › X');
    expect(schemaPathLabel(s, 'rules.0')).toBeNull();
  });
});
