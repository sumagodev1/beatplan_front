/**
 * PHASE6_CONTRACT §11.9.4: conditions on the person filling the form — `$ctx.roles` (role picker) and `$ctx.channel`
 * (Web / Mobile) — build the documented JSONLogic, parse back into the builder and read in plain language.
 */
import { describe, expect, it } from 'vitest';
import { buildCondition, contextSummary, contextVars, describeCondition, parseCondition } from './ConditionEditor';
import { conditionSummary } from './SchemaDesigner';
import { buildContextData, evaluate, type FormSchema } from './engine';

const roleVar = { ...contextVars()[0], options: [{ value: 'MANAGER', label: 'Manager' }, { value: 'AUDITOR', label: 'Auditor' }] };
const vars = [roleVar, contextVars()[1]];

describe('$ctx conditions', () => {
  it('has / does not have a role → the engine shapes, parsed back', () => {
    const has = buildCondition({ join: 'and', clauses: [{ path: '$ctx.roles', op: 'has', value: 'MANAGER' }] }, vars);
    expect(has).toEqual({ in: ['MANAGER', { var: '$ctx.roles' }] });
    expect(parseCondition(has)).toEqual({ join: 'and', clauses: [{ path: '$ctx.roles', op: 'has', value: 'MANAGER' }] });
    const not = buildCondition({ join: 'and', clauses: [{ path: '$ctx.roles', op: 'hasNot', value: 'AUDITOR' }] }, vars);
    expect(not).toEqual({ '!': { in: ['AUDITOR', { var: '$ctx.roles' }] } });
    expect(parseCondition(not)?.clauses[0]).toEqual({ path: '$ctx.roles', op: 'hasNot', value: 'AUDITOR' });
    const mobile = buildCondition({ join: 'and', clauses: [{ path: '$ctx.channel', op: '==', value: 'MOBILE' }] }, vars);
    expect(mobile).toEqual({ '==': [{ var: '$ctx.channel' }, 'MOBILE'] });
  });

  it('plain language: "Shown to Managers", "Only on mobile", "Required for …", mixed conditions fall back', () => {
    expect(contextSummary({ in: ['MANAGER', { var: '$ctx.roles' }] }, 'visibleIf', vars)).toBe('Shown to Managers');
    expect(contextSummary({ or: [{ in: ['MANAGER', { var: '$ctx.roles' }] }, { in: ['AUDITOR', { var: '$ctx.roles' }] }] }, 'visibleIf', vars)).toBe('Shown to Managers or Auditors');
    expect(contextSummary({ '!': { in: ['AUDITOR', { var: '$ctx.roles' }] } }, 'visibleIf', vars)).toBe('Hidden from Auditors');
    expect(contextSummary({ in: ['MANAGER', { var: '$ctx.roles' }] }, 'requiredIf', vars)).toBe('Required for Managers');
    expect(contextSummary({ '==': [{ var: '$ctx.channel' }, 'MOBILE'] }, 'visibleIf', vars)).toBe('Only on mobile');
    expect(contextSummary({ '==': [{ var: '$ctx.channel' }, 'WEB'] }, 'readOnlyIf', vars)).toBe('Read-only on the web');
    expect(contextSummary({ and: [{ in: ['MANAGER', { var: '$ctx.roles' }] }, { '>': [{ var: 'amount' }, 5] }] }, 'visibleIf', vars)).toBeNull();
    expect(describeCondition({ and: [{ in: ['MANAGER', { var: '$ctx.roles' }] }, { '==': [{ var: '$ctx.channel' }, 'MOBILE'] }] }, vars)).toBe('the person has the role Manager and the form is filled on Mobile');
  });

  it('the field list summary uses the role / channel sentence', () => {
    const s: FormSchema = { schemaVersion: 1, fields: [{ key: 'cost', type: 'number', visibleIf: { '==': [{ var: '$ctx.channel' }, 'MOBILE'] } }] };
    expect(conditionSummary(s, { i: 0 })).toBe('Only on mobile');
  });

  it('the engine evaluates them with the context the web builds (roles + channel WEB)', () => {
    const s: FormSchema = {
      schemaVersion: 1,
      fields: [
        { key: 'note', type: 'text', visibleIf: { in: ['MANAGER', { var: '$ctx.roles' }] } },
        { key: 'gps', type: 'text', visibleIf: { '==': [{ var: '$ctx.channel' }, 'MOBILE'] } },
      ],
    };
    const web = buildContextData({ userId: 'u1', roles: ['MANAGER', 'FIELD_EMPLOYEE', 'MANAGER'], channel: 'WEB' });
    expect(web.roles).toEqual(['FIELD_EMPLOYEE', 'MANAGER']);
    const ev = evaluate(s, {}, { data: web as unknown as Record<string, unknown> });
    expect(ev.visible.note).toBe(true);
    expect(ev.visible.gps).toBe(false);
    const other = evaluate(s, {}, { data: buildContextData({ roles: ['FIELD_EMPLOYEE'], channel: 'MOBILE' }) as unknown as Record<string, unknown> });
    expect(other.visible.note).toBe(false);
    expect(other.visible.gps).toBe(true);
  });
});
