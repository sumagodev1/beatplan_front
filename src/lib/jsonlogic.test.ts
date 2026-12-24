import { describe, expect, it } from 'vitest';
import { compileConditions, describeConditions, evaluate, truthy } from './jsonlogic';
import type { ConditionRow } from '@/types';

const row = (field: string, operator: ConditionRow['operator'], value: string): ConditionRow => ({ id: field + operator, field, operator, value });

describe('jsonlogic evaluate', () => {
  const data = { amount: 6000, grade: 'G2', nested: { days: 4 }, tags: ['a', 'b'] };

  it('returns literals as-is and reads vars (including dotted paths)', () => {
    expect(evaluate(5, data)).toBe(5);
    expect(evaluate(null, data)).toBeNull();
    expect(evaluate([1, 2], data)).toEqual([1, 2]);
    expect(evaluate({ var: 'amount' }, data)).toBe(6000);
    expect(evaluate({ var: ['nested.days'] }, data)).toBe(4);
    // the server engine reads a missing path as null (JSONLogic default)
    expect(evaluate({ var: 'nested.missing.deep' }, data)).toBeNull();
  });

  it('supports comparison operators with numeric coercion', () => {
    expect(evaluate({ '>': [{ var: 'amount' }, 5000] }, data)).toBe(true);
    expect(evaluate({ '>=': [{ var: 'amount' }, '6000'] }, data)).toBe(true);
    expect(evaluate({ '<': [{ var: 'amount' }, 5000] }, data)).toBe(false);
    expect(evaluate({ '<=': [{ var: 'nested.days' }, 4] }, data)).toBe(true);
    expect(evaluate({ '==': [{ var: 'amount' }, '6000'] }, data)).toBe(true);
    expect(evaluate({ '!=': [{ var: 'grade' }, 'G1'] }, data)).toBe(true);
  });

  it('supports and / or / ! / in and returns false for unknown operators', () => {
    expect(evaluate({ and: [{ '>': [{ var: 'amount' }, 1] }, { '==': [{ var: 'grade' }, 'G2'] }] }, data)).toBe(true);
    expect(evaluate({ and: [true, false] }, data)).toBe(false);
    expect(evaluate({ or: [false, { '==': [{ var: 'grade' }, 'G2'] }] }, data)).toBe(true);
    expect(evaluate({ '!': [{ var: 'missing' }] }, data)).toBe(true);
    expect(evaluate({ '!': true }, data)).toBe(false);
    expect(evaluate({ in: [{ var: 'grade' }, ['G1', 'G2']] }, data)).toBe(true);
    expect(evaluate({ in: ['b', { var: 'tags' }] }, data)).toBe(true);
    expect(evaluate({ in: ['G', { var: 'grade' }] }, data)).toBe(true);
    expect(evaluate({ in: ['x', 5] }, data)).toBe(false);
    expect(evaluate({ xor: [1, 2] }, data)).toBe(false);
  });

  it('truthy treats missing logic as always-true', () => {
    expect(truthy(null, {})).toBe(true);
    expect(truthy(undefined, {})).toBe(true);
    expect(truthy({ '>': [{ var: 'a' }, 1] }, { a: 0 })).toBe(false);
  });
});

describe('jsonlogic condition builder', () => {
  it('compiles rows into JSONLogic, coercing numbers and splitting "in" lists', () => {
    expect(compileConditions([], 'and')).toBeNull();
    expect(compileConditions([row('amount', '>', '')], 'and')).toBeNull();
    expect(compileConditions([row('amount', '>', '5000')], 'and')).toEqual({ '>': [{ var: 'amount' }, 5000] });
    expect(compileConditions([row('grade', '==', 'G2')], 'and')).toEqual({ '==': [{ var: 'grade' }, 'G2'] });
    expect(compileConditions([row('grade', 'in', 'G1, G2,')], 'and')).toEqual({ in: [{ var: 'grade' }, ['G1', 'G2']] });
    const both = compileConditions([row('amount', '>', '5000'), row('grade', '!=', 'G1')], 'or');
    expect(both).toEqual({ or: [{ '>': [{ var: 'amount' }, 5000] }, { '!=': [{ var: 'grade' }, 'G1'] }] });
    expect(truthy(both, { amount: 10, grade: 'G2' })).toBe(true);
    expect(truthy(both, { amount: 10, grade: 'G1' })).toBe(false);
  });

  it('describes rows in human-readable form', () => {
    expect(describeConditions([], 'and')).toBe('Always (default route)');
    expect(describeConditions([row('amount', '>=', '5000'), row('grade', 'in', 'G1,G2')], 'and', { amount: 'Claim amount' })).toBe('Claim amount ≥ 5000 AND grade is one of G1,G2');
    expect(describeConditions([row('a', '!=', '1'), row('b', '<=', '2')], 'or')).toBe('a ≠ 1 OR b ≤ 2');
  });
});
