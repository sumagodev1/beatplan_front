import { describe, expect, it } from 'vitest';
import { buildCondition, parseCondition } from './ConditionEditor';
import { PALETTE, conditionVars, newField } from './SchemaDesigner';
import { checkSchema, type FormSchema } from './engine';

describe('conditions builder', () => {
  const vars = [
    { path: 'amount', label: 'Amount', kind: 'number' as const },
    { path: 'category', label: 'Category', kind: 'choice' as const },
    { path: 'tags', label: 'Tags', kind: 'multi' as const },
  ];
  it('builds JSONLogic from clauses and parses it back', () => {
    const m = { join: 'or' as const, clauses: [{ path: 'amount', op: '>' as const, value: '5000' }, { path: 'category', op: '==' as const, value: 'VEHICLE' }, { path: 'tags', op: 'in' as const, value: 'X' }] };
    const l = buildCondition(m, vars);
    expect(l).toEqual({ or: [{ '>': [{ var: 'amount' }, 5000] }, { '==': [{ var: 'category' }, 'VEHICLE'] }, { in: ['X', { var: 'tags' }] }] });
    expect(parseCondition(l)).toEqual(m);
    expect(buildCondition({ join: 'and', clauses: [{ path: 'amount', op: 'empty', value: '' }] }, vars)).toEqual({ '!': { var: 'amount' } });
    expect(buildCondition({ join: 'and', clauses: [] }, vars)).toBeNull();
  });
  it('leaves other shapes to the raw editor', () => {
    expect(parseCondition({ if: [true, 1, 2] })).toBeNull();
    expect(parseCondition({ and: [{ '>': [{ var: 'a' }, 1] }, { '+': [1, 2] }] })).toBeNull();
    expect(parseCondition(null)).toEqual({ join: 'and', clauses: [] });
  });
});

describe('designer defaults', () => {
  it('every palette type starts valid (a lookup only needs its source)', () => {
    const taken = new Set<string>();
    const fields = PALETTE.map((p) => {
      const f = newField(p.type, taken);
      taken.add(f.key);
      return f;
    });
    const issues = checkSchema({ schemaVersion: 1, fields } satisfies FormSchema);
    expect(issues.map((i) => i.code)).toEqual(['INVALID_LOOKUP']);
  });
  it('condition variables: siblings, and $parent.<key> inside a repeat row', () => {
    const s: FormSchema = { schemaVersion: 1, fields: [{ key: 'a', type: 'number' }, { key: 'r', type: 'repeat', fields: [{ key: 'x', type: 'text' }, { key: 'y', type: 'checkbox' }] }] };
    // §11.9.4: the person filling the form ($ctx.roles, $ctx.channel) is always offered after the fields.
    expect(conditionVars(s, { i: 0 }).map((v) => v.path)).toEqual(['$ctx.roles', '$ctx.channel']);
    expect(conditionVars(s, { i: 1, j: 0 }).map((v) => v.path)).toEqual(['y', '$parent.a', '$ctx.roles', '$ctx.channel']);
  });
});
