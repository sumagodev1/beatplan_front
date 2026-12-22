/**
 * Entity builder / workflow designer / rule editor helpers (PHASE6_CONTRACT §2, §4, §5, §11.3, §11.5, §11.6, §11.8):
 * definition checks, publish diff + breaking changes, CSV cells, titles, generated permissions, rule validation,
 * side-effect editors and approver-reason sentences.
 */
import { describe, expect, it } from 'vitest';
import type { FormSchema } from '@/features/forms/engine';
import { candidateText, reasonText, statusText, STATUS_TONE } from '@/features/approvals/reason';
import {
  autoNumberBlocker,
  breakingChanges,
  definitionIssues,
  diffSchemas,
  entityPermission,
  fromCsvCell,
  GENERATED_ACTIONS,
  generatedChannel,
  recordTitle,
  searchText,
  toCsvCell,
  uniqueNorm,
  validateRule,
  type DefinitionLike,
} from './rules';

import { SIDE_EFFECT_TYPES, type RuleDefinition } from './schemas';
import { defaultConfig, sideEffectProblems, sideEffectSummary } from './sideEffects';

const schema: FormSchema = {
  schemaVersion: 1,
  fields: [
    { key: 'assetTag', type: 'text', required: true, unique: true },
    { key: 'name', type: 'text' },
    { key: 'amount', type: 'currency', min: 0 },
    { key: 'kind', type: 'dropdown', options: [{ value: 'IT' }, { value: 'FURN' }, { value: 'VEH' }] },
    { key: 'photo', type: 'photo' },
    { key: 'lines', type: 'repeat', fields: [{ key: 'sku', type: 'text' }] },
  ],
};
const def = (over: Partial<DefinitionLike> = {}): DefinitionLike => ({ schema, searchFields: [], listColumns: [], relations: [], titleTemplate: null, ...over });

describe('definitionIssues (entity builder, §11.3)', () => {
  it('a clean definition has no issues', () => {
    expect(definitionIssues(def({ searchFields: ['assetTag', 'name', 'kind'], listColumns: ['assetTag', 'amount'], titleTemplate: '{assetTag} – {name}' }))).toEqual([]);
  });
  it('unknown search / list fields, non-searchable types, duplicate relation keys and unknown title tokens', () => {
    const issues = definitionIssues(
      def({
        searchFields: ['ghost', 'photo', 'amount'],
        listColumns: ['nope'],
        relations: [
          { key: 'owner', labels: { en: 'Owner' }, target: 'user', cardinality: 'ONE' },
          { key: 'owner', labels: { en: 'Owner 2' }, target: 'customer', cardinality: 'MANY' },
        ],
        titleTemplate: '{assetTag} {missing}',
      }),
    );
    expect(issues.map((i) => `${i.path}:${i.code}`)).toEqual([
      'searchFields.0:UNKNOWN_FIELD',
      'searchFields.1:NOT_SEARCHABLE',
      'searchFields.2:NOT_SEARCHABLE',
      'listColumns.0:UNKNOWN_FIELD',
      'relations.1.key:DUPLICATE_KEY',
      'titleTemplate:UNKNOWN_FIELD',
    ]);
  });
  it('includes the auto-number checks when set', () => {
    const issues = definitionIssues(def({ autoNumber: { field: 'amount', pattern: '{SEQ}', reset: 'NEVER' } }));
    expect(issues).toEqual([{ path: 'autoNumber.field', code: 'NOT_AUTO_NUMBERABLE', params: { reason: 'TYPE', type: 'currency' } }]);
  });
  it('autoNumberBlocker: unknown, non-text, forbidden properties, false flags allowed', () => {
    expect(autoNumberBlocker(undefined)).toEqual({ reason: 'UNKNOWN' });
    expect(autoNumberBlocker({ key: 'n', type: 'number' })).toEqual({ reason: 'TYPE', type: 'number' });
    expect(autoNumberBlocker({ key: 'n', type: 'text', required: true })).toEqual({ reason: 'required' });
    expect(autoNumberBlocker({ key: 'n', type: 'text', maxLength: 10 })).toEqual({ reason: 'maxLength' });
    expect(autoNumberBlocker({ key: 'n', type: 'text', required: false })).toBeNull();
  });
});

describe('diffSchemas + breakingChanges (publish impact preview, §11.3 / §11.8.2)', () => {
  const next: FormSchema = {
    schemaVersion: 1,
    fields: [
      { key: 'assetTag', type: 'text', required: true, unique: true, labels: { en: 'Tag' } },
      { key: 'name', type: 'text', required: true, unique: true },
      { key: 'amount', type: 'number', min: 10 },
      { key: 'kind', type: 'dropdown', options: [{ value: 'IT' }, { value: 'OTHER' }] },
      { key: 'serial', type: 'text', required: true },
      { key: 'notes', type: 'longtext' },
      { key: 'lines', type: 'repeat', fields: [{ key: 'sku', type: 'text' }] },
    ],
  };
  const diff = diffSchemas(schema, next);
  it('added / removed / changed with the change kinds', () => {
    expect(diff.added).toEqual(['serial', 'notes']);
    expect(diff.removed).toEqual(['photo']);
    expect(diff.changed).toEqual([
      { key: 'assetTag', changes: ['labels'] },
      { key: 'name', changes: ['required', 'unique'] },
      { key: 'amount', changes: ['type', 'bounds'] },
      { key: 'kind', changes: ['options'] },
    ]);
  });
  it('option order alone is not a change; visibleIf is', () => {
    const reordered: FormSchema = { ...schema, fields: schema.fields.map((f) => (f.key === 'kind' ? { ...f, options: [{ value: 'VEH' }, { value: 'IT' }, { value: 'FURN' }] } : f)) };
    expect(diffSchemas(schema, reordered).changed).toEqual([]);
    const cond: FormSchema = { ...schema, fields: schema.fields.map((f) => (f.key === 'name' ? { ...f, visibleIf: { '==': [{ var: 'kind' }, 'IT'] } } : f)) };
    expect(diffSchemas(schema, cond).changed).toEqual([{ key: 'name', changes: ['visibleIf'] }]);
  });
  it('first publish: everything added, nothing breaking', () => {
    const first = diffSchemas(null, schema);
    expect(first.added).toEqual(['assetTag', 'name', 'amount', 'kind', 'photo', 'lines']);
    expect(breakingChanges(first, schema, false)).toEqual([]);
  });
  it('breaking changes only when records exist, with removed option values named', () => {
    expect(breakingChanges(diff, next, false, schema)).toEqual([]);
    expect(breakingChanges(diff, next, true, schema)).toEqual([
      { key: 'photo', reason: 'REMOVED' },
      { key: 'name', reason: 'NOW_REQUIRED' },
      { key: 'name', reason: 'NOW_UNIQUE' },
      { key: 'amount', reason: 'TYPE_CHANGED' },
      { key: 'kind', reason: 'OPTIONS_REMOVED', params: { values: ['FURN', 'VEH'] } },
      { key: 'serial', reason: 'NEW_REQUIRED' },
    ]);
  });
  it('relaxing a field (required → optional, unique → not) is not breaking', () => {
    const relaxed: FormSchema = { ...schema, fields: schema.fields.map((f) => (f.key === 'assetTag' ? { ...f, required: false, unique: false } : f)) };
    const d = diffSchemas(schema, relaxed);
    expect(d.changed).toEqual([{ key: 'assetTag', changes: ['required', 'unique'] }]);
    expect(breakingChanges(d, relaxed, true, schema)).toEqual([]);
  });
});

describe('CSV cells, titles, search, unique normalisation (§11.3 import / export)', () => {
  it('fromCsvCell converts by field type; empty = not answered; bad numbers stay text for the engine to refuse', () => {
    expect(fromCsvCell({ key: 'a', type: 'number' }, ' 12 ')).toBe(12);
    expect(fromCsvCell({ key: 'a', type: 'decimal' }, '1.5')).toBe(1.5);
    expect(fromCsvCell({ key: 'a', type: 'currency' }, 'abc')).toBe('abc');
    expect(fromCsvCell({ key: 'a', type: 'rating' }, '')).toBeUndefined();
    for (const yes of ['true', 'YES', '1', 'y']) expect(fromCsvCell({ key: 'a', type: 'checkbox' }, yes)).toBe(true);
    for (const no of ['false', 'No', '0', 'n']) expect(fromCsvCell({ key: 'a', type: 'checkbox' }, no)).toBe(false);
    expect(fromCsvCell({ key: 'a', type: 'checkbox' }, 'maybe')).toBe('maybe');
    expect(fromCsvCell({ key: 'a', type: 'multiselect' }, 'a; b;;c ')).toEqual(['a', 'b', 'c']);
    expect(fromCsvCell({ key: 'a', type: 'lookup', lookup: { master: 'm', multiple: true } }, 'X;Y')).toEqual(['X', 'Y']);
    expect(fromCsvCell({ key: 'a', type: 'lookup', lookup: { master: 'm' } }, 'X;Y')).toBe('X;Y');
    expect(fromCsvCell({ key: 'a', type: 'date' }, '2026-12-16')).toBe('2026-12-16');
  });
  it('toCsvCell: scalars, string arrays joined by ;, objects as JSON', () => {
    expect(toCsvCell(null)).toBe('');
    expect(toCsvCell(undefined)).toBe('');
    expect(toCsvCell('x')).toBe('x');
    expect(toCsvCell(5)).toBe('5');
    expect(toCsvCell(false)).toBe('false');
    expect(toCsvCell(['a', 'b'])).toBe('a;b');
    expect(toCsvCell([{ sku: 'A' }])).toBe('[{"sku":"A"}]');
    expect(toCsvCell({ lat: 1, lng: 2 })).toBe('{"lat":1,"lng":2}');
  });
  it('fromCsvCell ∘ toCsvCell round-trips multiselect and numbers', () => {
    expect(fromCsvCell({ key: 'a', type: 'multiselect' }, toCsvCell(['IT', 'VEH']))).toEqual(['IT', 'VEH']);
    expect(fromCsvCell({ key: 'a', type: 'decimal' }, toCsvCell(1234567.89))).toBe(1234567.89);
  });
  it('recordTitle: template, fallback to the first text field, 300-char cap', () => {
    expect(recordTitle({ schema, titleTemplate: '{assetTag} – {name}' }, { assetTag: 'AT-1', name: 'Laptop' })).toBe('AT-1 – Laptop');
    expect(recordTitle({ schema, titleTemplate: '{assetTag} {kind}' }, { assetTag: 'AT-1', kind: ['IT', 'VEH'] })).toBe('AT-1 IT, VEH');
    expect(recordTitle({ schema, titleTemplate: ' {name} ' }, {})).toBe('');
    expect(recordTitle({ schema }, { name: 'Only name' })).toBe('Only name');
    expect(recordTitle({ schema }, { amount: 5 })).toBe('');
    expect(recordTitle({ schema }, { assetTag: 'x'.repeat(400) })).toHaveLength(300);
  });
  it('searchText lower-cases title + search fields; uniqueNorm ignores case and repeated spaces', () => {
    expect(searchText({ searchFields: ['assetTag', 'kind'] }, 'AT-1 – Laptop', { assetTag: 'AT-1', kind: 'IT' })).toBe('at-1 – laptop at-1 it');
    expect(uniqueNorm('  Ab   CD ')).toBe('ab cd');
    expect(uniqueNorm(42)).toBe('42');
    expect(uniqueNorm(null)).toBe('');
  });
});

describe('generated entity permissions (§2, §11.3)', () => {
  it('six actions; view/create/update BOTH, delete/export/import WEB', () => {
    expect(GENERATED_ACTIONS.map((a) => `${entityPermission('asset', a)}:${generatedChannel(a)}`)).toEqual([
      'entity.asset.view:BOTH',
      'entity.asset.create:BOTH',
      'entity.asset.update:BOTH',
      'entity.asset.delete:WEB',
      'entity.asset.export:WEB',
      'entity.asset.import:WEB',
    ]);
  });
});

describe('validateRule edges (rule editor, §11.6 / §11.9.5)', () => {
  const step = (over: Partial<RuleDefinition['steps'][number]> = {}): RuleDefinition['steps'][number] => ({
    route: { type: 'LEVELS_UP', levels: 1 },
    mode: 'ANY',
    slaHours: null,
    reminderHours: [],
    escalation: 'NEXT_LEVEL',
    ...over,
  });
  const rule = (over: Partial<RuleDefinition> = {}): RuleDefinition => ({
    triggerActions: ['issue'],
    condition: null,
    priority: 0,
    treeKey: 'ORG_REPORTING',
    steps: [step()],
    delegationAllowed: true,
    selfApproval: 'FORBIDDEN',
    ...over,
  });
  const codes = (r: RuleDefinition, max?: number) => validateRule(r, max).map((p) => `${p.path}:${p.code}`);
  it('a minimal rule is valid; boundaries 0.25 h / 1440 h, 15 levels, priority ±1000 are accepted', () => {
    expect(codes(rule())).toEqual([]);
    expect(codes(rule({ priority: -1000, steps: [step({ slaHours: 0.25, reminderHours: [0.25, 1440] }), step({ route: { type: 'LEVELS_UP', levels: 15 }, slaHours: 1440 })] }))).toEqual([]);
  });
  it('out of range values', () => {
    expect(
      codes(
        rule({
          triggerActions: ['Issue', 'ok_action'],
          priority: 1001,
          steps: [
            step({ route: { type: 'LEVELS_UP', levels: 0 }, slaHours: 0.1 }),
            step({ route: { type: 'LEVELS_UP', levels: 16 }, reminderHours: [1, 2, 3, 4, 5, 6] }),
            step({ route: { type: 'ROLE_AT_ANCESTOR', roleKey: '' }, slaHours: 2000 }),
            step({ route: { type: 'USERS', userIds: [] }, reminderHours: [3, 1] }),
          ],
        }),
      ),
    ).toEqual([
      'definition.triggerActions.0:INVALID_KEY',
      'definition.priority:RANGE_INVALID',
      'definition.steps.0.route.levels:RANGE_INVALID',
      'definition.steps.0.slaHours:RANGE_INVALID',
      'definition.steps.1.route.levels:RANGE_INVALID',
      'definition.steps.1.reminderHours:RANGE_INVALID',
      'definition.steps.2.route.roleKey:REQUIRED',
      'definition.steps.2.slaHours:RANGE_INVALID',
      'definition.steps.3.route.userIds:REQUIRED',
      'definition.steps.3.reminderHours:NOT_ASCENDING',
    ]);
  });
  it('USERS route: 20 users max; non-integer priority refused', () => {
    const ids = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(codes(rule({ steps: [step({ route: { type: 'USERS', userIds: ids.slice(0, 20) } })] }))).toEqual([]);
    expect(codes(rule({ steps: [step({ route: { type: 'USERS', userIds: ids } })] }))).toEqual(['definition.steps.0.route.userIds:REQUIRED']);
    expect(codes(rule({ priority: 1.5 }))).toEqual(['definition.priority:RANGE_INVALID']);
  });
  it('no steps → STEPS_REQUIRED; the plan limit and the contract ceiling (15) both cap the step count', () => {
    expect(codes(rule({ steps: [] }))).toEqual(['definition.steps:STEPS_REQUIRED']);
    const six = rule({ steps: Array.from({ length: 6 }, () => step()) });
    expect(validateRule(six, 5)).toEqual([{ code: 'STEPS_LIMIT', path: 'definition.steps', params: { limit: 5, used: 6 } }]);
    expect(validateRule(six, 6)).toEqual([]);
    const sixteen = rule({ steps: Array.from({ length: 16 }, () => step()) });
    expect(validateRule(sixteen, 99)).toEqual([{ code: 'STEPS_LIMIT', path: 'definition.steps', params: { limit: 15, used: 16 } }]);
  });
  it('condition logic codes carry the path', () => {
    expect(codes(rule({ condition: { '>': [{ var: 'amount' }, { foo: [1] }] } }))).toEqual(['definition.condition.>.1.foo:UNSUPPORTED_OPERATOR']);
  });
});

describe('side-effect editors (§11.8.3 strict shapes, §11.9.6 entry / exit actions)', () => {
  it('every default config is valid as created except what the person must choose (task title, notify template — P9-S3) and webhook (no endpoints until Phase 12)', () => {
    for (const type of SIDE_EFFECT_TYPES) {
      const problems = sideEffectProblems(type, defaultConfig(type));
      if (type === 'createTask') expect(problems).toEqual(['se.err.title']);
      else if (type === 'webhook') expect(problems).toEqual(['se.err.webhookUnavailable']);
      else if (type === 'notify') expect(problems).toEqual(['se.err.template']);
      else expect(problems).toEqual([]);
    }
  });
  it('unknown keys, audiences, titles and hour bounds are refused', () => {
    expect(sideEffectProblems('notify', { to: 'EVERYONE', template: 'workflow.state_changed', extra: 1 })).toEqual(['se.err.extra', 'se.err.to']);
    expect(sideEffectProblems('createTask', { title: 'x'.repeat(201), assignTo: 'OWNER' })).toEqual(['se.err.title']);
    expect(sideEffectProblems('createTask', { title: 'Check', assignTo: 'MANAGER', dueInHours: 0 })).toEqual(['se.err.hours']);
    expect(sideEffectProblems('createTask', { title: 'Check', assignTo: 'MANAGER', dueInHours: 8760 })).toEqual([]);
    expect(sideEffectProblems('startSla', { hours: 1.5 })).toEqual(['se.err.hours']);
    expect(sideEffectProblems('startSla', { hours: 8761 })).toEqual(['se.err.hours']);
  });
  it('summaries name the audience and the payload', () => {
    expect(sideEffectSummary('notify', { to: 'OWNER', template: 'approval.requested' })).toContain('approval.requested');
    expect(sideEffectSummary('createTask', { title: 'Inspect', assignTo: 'ACTOR' })).toContain('Inspect');
    expect(sideEffectSummary('startSla', { hours: 48 })).toContain('48');
    expect(sideEffectSummary('notify', { to: 'NOBODY', template: 'x' })).toContain('—');
    expect(sideEffectSummary('webhook', {})).toBeTruthy();
  });
});

describe('approver reasons (§11.6 ApproverReason, §11.8.4 FALLBACK)', () => {
  const names = (id: string) => ({ u1: 'Sneha' })[id] ?? id;
  it('renders every documented code from code + params', () => {
    expect(reasonText({ code: 'LEVELS_UP', params: { levels: 2, depth: 2, nodeName: 'Pune Area' } })).toContain('Pune Area');
    expect(reasonText({ code: 'ROLE_AT_ANCESTOR', params: { roleKey: 'AREA_MANAGER', nodeName: 'West' } })).toContain('AREA_MANAGER');
    expect(reasonText({ code: 'USERS', params: {} })).toBe('Named in the rule');
    expect(reasonText({ code: 'FALLBACK_ORG_ADMIN', params: {} })).toContain('Fallback');
    expect(reasonText({ code: 'DELEGATED', params: { fromUserId: 'u1' } }, names)).toBe('Delegated by Sneha');
    expect(reasonText({ code: 'DELEGATED', params: {} }, names)).toBe('Delegated by —');
    expect(reasonText({ code: 'ESCALATED', params: { to: 'NEXT_LEVEL', nodeName: 'Zone' } })).toContain('Zone');
    expect(reasonText({ code: 'REROUTED', params: { cause: 'NODE_REMOVED', previous: { code: 'LEVELS_UP', params: {} } } })).toContain('hierarchy node was removed');
  });
  it('FALLBACK (1.1) and the old ORG_ADMIN escalation target read the same', () => {
    expect(reasonText({ code: 'ESCALATED', params: { to: 'FALLBACK' } })).toBe(reasonText({ code: 'ESCALATED', params: { to: 'ORG_ADMIN' } }));
  });
  it('unknown codes from a newer server fall back to the code itself, never throw', () => {
    expect(reasonText({ code: 'SOMETHING_NEW', params: {} } as never)).toBe('SOMETHING_NEW');
    expect(reasonText({ code: 'REROUTED', params: { cause: 'BRAND_NEW' } })).toContain('BRAND_NEW');
    expect(candidateText('CONDITION_FALSE')).toBe('Condition not met');
    expect(candidateText('NEW_REASON')).toBe('NEW_REASON');
    expect(statusText('ZZZ')).toBe('ZZZ');
  });
  it('every request / approver status has a tone', () => {
    for (const s of ['PENDING', 'WAITING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED', 'REMOVED', 'SKIPPED']) expect(STATUS_TONE[s]).toBeTruthy();
  });
});
