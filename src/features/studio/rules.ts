/**
 * Definition rules shared by the studio screens and the in-browser mock (the server applies the same at save /
 * publish): key formats, workflow validation at publish (PHASE6_CONTRACT §4), schema diff + breaking changes for the
 * publish impact preview (§2), generated entity permissions (§2).
 */
import { checkLogic, walkFields, type Field, type FormSchema } from '@/features/forms/engine';
import type { RuleBody, WorkflowBody } from './schemas';

export const ENTITY_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const DEF_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const STATE_KEY_RE = /^[A-Z][A-Z0-9_]{0,39}$/;

export interface Problem {
  code: string;
  path: string;
  params?: Record<string, unknown>;
}

/** §4 publish validation: one initial state, every state reachable, terminal states without outgoing transitions, known references. */
export function validateWorkflow(body: WorkflowBody, ctx: { permissionExists?: (k: string) => boolean; formExists?: (k: string) => boolean; ruleExists?: (k: string) => boolean } = {}): Problem[] {
  const out: Problem[] = [];
  const keys = new Set<string>();
  if (!body.states.length) out.push({ code: 'NO_STATES', path: 'states' });
  body.states.forEach((s, i) => {
    if (!STATE_KEY_RE.test(s.key)) out.push({ code: 'KEY_INVALID', path: `states[${i}].key`, params: { key: s.key } });
    if (keys.has(s.key)) out.push({ code: 'KEY_DUPLICATE', path: `states[${i}].key`, params: { key: s.key } });
    keys.add(s.key);
    if (!s.labels.en.trim()) out.push({ code: 'LABEL_REQUIRED', path: `states[${i}].labels` });
  });
  const initial = body.states.filter((s) => s.initial);
  if (body.states.length && initial.length !== 1) out.push({ code: initial.length ? 'MULTIPLE_INITIAL' : 'NO_INITIAL', path: 'states' });
  const tkeys = new Set<string>();
  body.transitions.forEach((t, i) => {
    const p = `transitions[${i}]`;
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(t.key)) out.push({ code: 'KEY_INVALID', path: `${p}.key`, params: { key: t.key } });
    if (tkeys.has(t.key)) out.push({ code: 'KEY_DUPLICATE', path: `${p}.key`, params: { key: t.key } });
    tkeys.add(t.key);
    if (!t.labels.en.trim()) out.push({ code: 'LABEL_REQUIRED', path: `${p}.labels` });
    if (!t.from.length) out.push({ code: 'FROM_REQUIRED', path: `${p}.from` });
    for (const f of t.from) if (!keys.has(f)) out.push({ code: 'UNKNOWN_STATE', path: `${p}.from`, params: { state: f } });
    if (!keys.has(t.to)) out.push({ code: 'UNKNOWN_STATE', path: `${p}.to`, params: { state: t.to } });
    for (const f of t.from) if (body.states.find((s) => s.key === f)?.terminal) out.push({ code: 'TERMINAL_HAS_OUTGOING', path: `${p}.from`, params: { state: f } });
    if (t.guard !== null && t.guard !== undefined) for (const c of checkLogic(t.guard, `${p}.guard`)) out.push({ code: c.code, path: c.path, params: c.params });
    for (const k of t.permissions) if (ctx.permissionExists && !ctx.permissionExists(k)) out.push({ code: 'UNKNOWN_PERMISSION', path: `${p}.permissions`, params: { key: k } });
    if (t.evidence.formKey && ctx.formExists && !ctx.formExists(t.evidence.formKey)) out.push({ code: 'UNKNOWN_FORM', path: `${p}.evidence.formKey`, params: { key: t.evidence.formKey } });
    if (t.approvalRuleKey && ctx.ruleExists && !ctx.ruleExists(t.approvalRuleKey)) out.push({ code: 'UNKNOWN_RULE', path: `${p}.approvalRuleKey`, params: { key: t.approvalRuleKey } });
  });
  if (initial.length === 1) {
    const reach = new Set([initial[0].key]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of body.transitions)
        if (t.from.some((f) => reach.has(f)) && !reach.has(t.to)) {
          reach.add(t.to);
          grew = true;
        }
    }
    body.states.forEach((s, i) => {
      if (!reach.has(s.key)) out.push({ code: 'UNREACHABLE_STATE', path: `states[${i}]`, params: { state: s.key } });
    });
  }
  return out;
}

export function validateRule(body: RuleBody): Problem[] {
  const out: Problem[] = [];
  if (!body.entityKey) out.push({ code: 'REQUIRED', path: 'entityKey' });
  if (!body.trigger) out.push({ code: 'REQUIRED', path: 'trigger' });
  if (body.condition !== null && body.condition !== undefined) for (const c of checkLogic(body.condition, 'condition')) out.push({ code: c.code, path: c.path, params: c.params });
  if (!body.steps.length) out.push({ code: 'STEPS_REQUIRED', path: 'steps' });
  body.steps.forEach((s, i) => {
    if (s.route.type === 'LEVELS_UP' && (!Number.isInteger(s.route.levels) || s.route.levels < 1 || s.route.levels > 10)) out.push({ code: 'RANGE_INVALID', path: `steps[${i}].route.levels` });
    if (s.route.type === 'ROLE_AT_ANCESTOR' && !s.route.roleKey) out.push({ code: 'REQUIRED', path: `steps[${i}].route.roleKey` });
    if (s.route.type === 'USERS' && !s.route.userIds.length) out.push({ code: 'REQUIRED', path: `steps[${i}].route.userIds` });
    if (s.slaHours !== null && (s.slaHours <= 0 || s.slaHours > 720)) out.push({ code: 'RANGE_INVALID', path: `steps[${i}].slaHours` });
  });
  return out;
}

const fieldMap = (s: FormSchema | null | undefined) => {
  const m = new Map<string, Field>();
  if (s) walkFields(s.fields, (f, parent) => m.set(parent ? `${parent.key}.${f.key}` : f.key, f));
  return m;
};

/** Schema diff for the publish preview: added / removed / changed field paths and breaking changes for existing records. */
export function schemaDiff(before: FormSchema | null | undefined, after: FormSchema): { added: string[]; removed: string[]; changed: string[]; breaking: Problem[] } {
  const a = fieldMap(before);
  const b = fieldMap(after);
  const added = [...b.keys()].filter((k) => !a.has(k));
  const removed = [...a.keys()].filter((k) => !b.has(k));
  const changed = [...b.keys()].filter((k) => a.has(k) && JSON.stringify(a.get(k)) !== JSON.stringify(b.get(k)));
  const breaking: Problem[] = [];
  for (const k of removed) breaking.push({ code: a.get(k)!.required ? 'REQUIRED_FIELD_REMOVED' : 'FIELD_REMOVED', path: k });
  for (const k of changed) if (a.get(k)!.type !== b.get(k)!.type) breaking.push({ code: 'TYPE_CHANGED', path: k });
  if (before) for (const k of [...added, ...changed]) if (b.get(k)!.required && !a.get(k)?.required && b.get(k)!.default === undefined) breaking.push({ code: 'REQUIRED_ADDED', path: k });
  return { added, removed, changed, breaking };
}

export const GENERATED_ACTIONS = ['view', 'create', 'update', 'delete', 'export', 'import'] as const;
export type GeneratedAction = (typeof GENERATED_ACTIONS)[number];
/** §2 channel of a generated permission: BOTH for view/create/update, WEB for delete/export/import. */
export const generatedChannel = (a: GeneratedAction) => (a === 'view' || a === 'create' || a === 'update' ? 'BOTH' : 'WEB');
export const entityPermission = (key: string, a: GeneratedAction) => `entity.${key}.${a}`;

/** Record title from the entity's template (`{field}` placeholders); falls back to the first text value. */
export function recordTitle(template: string, data: Record<string, unknown>, fallback: string): string {
  const fmt = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? '' : String(v));
  if (template.trim()) {
    const out = template.replace(/\{(\w+)\}/g, (_m, k: string) => fmt(data[k])).trim();
    if (out) return out;
  }
  const first = Object.values(data).find((v) => typeof v === 'string' && v.trim());
  return (first as string | undefined) ?? fallback;
}
