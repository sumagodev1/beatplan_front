/**
 * PHASE6_CONTRACT §11.9 (audit additions) in the web helpers and the in-browser mock: auto-number checks and samples,
 * the approval level limit, server terminology over the workspace terms, the engine version.
 */
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION, type FormSchema } from '@/features/forms/engine';
import { applyServerTerms, pluralEn } from '@/store/serverTerms';
import { DEFAULT_TERMINOLOGY } from '@/lib/terminology';
import { autoNumberBlocker, autoNumberIssues, autoNumberPeriod, formatAutoNumber, validateRule } from './rules';
import { defaultAutoNumber } from './AutoNumberSettings';
import { planApprovalLevels, quotaLevelsOf } from './ApprovalRules';
import { ApiError } from '@/api/errors';
import type { RuleDefinition } from './schemas';

const schema: FormSchema = {
  schemaVersion: 1,
  fields: [
    { key: 'assetNo', type: 'text' },
    { key: 'name', type: 'text', required: true },
    { key: 'cost', type: 'number' },
  ],
};
const codes = (a: Parameters<typeof autoNumberIssues>[1]) => autoNumberIssues(schema, a).map((i) => `${i.path}:${i.code}${i.params?.reason ? `:${String(i.params.reason)}` : ''}`);

describe('§11.9.3 auto-numbering', () => {
  it('formats the documented example and the period keys', () => {
    expect(formatAutoNumber({ pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST' }, '2026-12-16', 42)).toBe('AST-2026-00042');
    expect(formatAutoNumber({ pattern: 'WO/{YY}{MM}/{SEQ}' }, '2026-03-09', 7)).toBe('WO/2603/7');
    expect(autoNumberPeriod('NEVER', '2026-12-16')).toBe('ALL');
    expect(autoNumberPeriod('YEARLY', '2026-12-16')).toBe('Y2026');
    expect(autoNumberPeriod('MONTHLY', '2026-12-16')).toBe('M2026-12');
  });
  it('pattern, reset and field checks use the server codes', () => {
    expect(codes({ field: 'assetNo', pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST', reset: 'YEARLY' })).toEqual([]);
    expect(codes({ field: 'assetNo', pattern: 'A-{YYYY}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:NO_SEQUENCE']);
    expect(codes({ field: 'assetNo', pattern: '{SEQ}{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:MULTIPLE_SEQUENCES']);
    expect(codes({ field: 'assetNo', pattern: '{FOO}-{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:UNKNOWN_TOKEN']);
    expect(codes({ field: 'assetNo', pattern: '{SEQ:13}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:SEQ_WIDTH']);
    expect(codes({ field: 'assetNo', pattern: 'A+{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:INVALID_CHARACTER']);
    expect(codes({ field: 'assetNo', pattern: '{PREFIX}{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.pattern:INVALID_AUTO_NUMBER_PATTERN:PREFIX_MISSING']);
    expect(codes({ field: 'assetNo', pattern: 'A-{SEQ}', reset: 'YEARLY' })).toEqual(['autoNumber.reset:RESET_NEEDS_PERIOD']);
    expect(codes({ field: 'assetNo', pattern: '{YYYY}-{SEQ}', reset: 'MONTHLY' })).toEqual(['autoNumber.reset:RESET_NEEDS_PERIOD']);
    expect(codes({ field: 'name', pattern: '{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.field:NOT_AUTO_NUMBERABLE:required']);
    expect(codes({ field: 'cost', pattern: '{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.field:NOT_AUTO_NUMBERABLE:TYPE']);
    expect(codes({ field: 'nope', pattern: '{SEQ}', reset: 'NEVER' })).toEqual(['autoNumber.field:UNKNOWN_FIELD']);
  });
  it('the field picker only offers eligible fields; the default setting is valid', () => {
    expect(schema.fields.filter((f) => !autoNumberBlocker(f)).map((f) => f.key)).toEqual(['assetNo']);
    const d = defaultAutoNumber(schema, 'Asset')!;
    expect(d).toEqual({ field: 'assetNo', pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST', reset: 'YEARLY' });
    expect(autoNumberIssues(schema, d)).toEqual([]);
    expect(defaultAutoNumber({ schemaVersion: 1, fields: [{ key: 'n', type: 'number' }] }, 'X')).toBeNull();
  });
});

describe('§11.9.5 approval levels', () => {
  const rule = (n: number): RuleDefinition => ({ triggerActions: [], condition: null, priority: 0, treeKey: 'ORG_REPORTING', steps: Array.from({ length: n }, () => ({ route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', slaHours: null, reminderHours: [], escalation: 'NEXT_LEVEL' })), delegationAllowed: true, selfApproval: 'FORBIDDEN' });
  it('the plan limit comes from max_approval_levels (absent 5, unlimited 15)', () => {
    const item = (limit: number | null) => ({ items: [{ key: 'max_approval_levels', kind: 'LIMIT', enabled: true, limit, used: null, source: 'PLAN' }] }) as never;
    expect(planApprovalLevels(null)).toBeNull();
    expect(planApprovalLevels({ items: [] } as never)).toBe(5);
    expect(planApprovalLevels(item(3))).toBe(3);
    expect(planApprovalLevels(item(null))).toBe(15);
    expect(planApprovalLevels(item(40))).toBe(15);
  });
  it('steps above the limit are a problem; a 409 names the limit', () => {
    expect(validateRule(rule(5), 5)).toEqual([]);
    expect(validateRule(rule(6), 5).map((p) => p.code)).toEqual(['STEPS_LIMIT']);
    expect(validateRule(rule(16)).map((p) => p.code)).toEqual(['STEPS_LIMIT']);
    expect(quotaLevelsOf(new ApiError({ code: 'QUOTA_EXCEEDED', message: '', status: 409, details: { key: 'max_approval_levels', limit: 5, used: 6 } }))).toBe(5);
    expect(quotaLevelsOf(new ApiError({ code: 'QUOTA_EXCEEDED', message: '', status: 409, details: { key: 'max_forms', limit: 5 } }))).toBeNull();
  });
});

describe('§11.9.2 server terminology', () => {
  it('overrides the workspace terms; singular-only keys follow their singular', () => {
    const t = applyServerTerms(DEFAULT_TERMINOLOGY, { language: 'en', terms: { customer: 'Doctor', customers: 'Doctors', beat_plan: 'Route plan', order: 'Booking', territory: '' } });
    expect(t.customer).toBe('Doctor');
    expect(t.customers).toBe('Doctors');
    expect(t.beatPlan).toBe('Route plan');
    expect(t.beatPlans).toBe('Route plans');
    expect(t.orders).toBe('Bookings');
    expect(t.territory).toBe(DEFAULT_TERMINOLOGY.territory);
    expect(applyServerTerms(DEFAULT_TERMINOLOGY, { language: 'hi', terms: { order: 'ऑर्डर' } }).orders).toBe('ऑर्डर');
    expect(pluralEn('Delivery')).toBe('Deliveries');
    expect(pluralEn('Branch')).toBe('Branches');
  });
});

describe('form engine', () => {
  it('is the 1.2.1 engine of the backend (contract §11.10.5)', () => expect(ENGINE_VERSION).toBe('1.2.1'));
});
