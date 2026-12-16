/**
 * Definition rules shared by the studio screens and the in-browser mock (the server applies the same at save /
 * publish): key formats, workflow validation at publish (PHASE6_CONTRACT §4), schema diff + breaking changes for the
 * publish impact preview (§2), generated entity permissions (§2).
 */
import { checkLogic, fieldIndex, type Field, type FormSchema } from '@/features/forms/engine';
import type { AutoNumber, EntityDefinition, RuleDefinition, WorkflowDefinition } from './schemas';

export const ENTITY_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const DEF_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const STATE_KEY_RE = /^[A-Z][A-Z0-9_]{0,39}$/;

export interface Problem {
  code: string;
  path: string;
  params?: Record<string, unknown>;
}

/** §11.5 initial state: the one marked initial, else the first. */
export function initialStateOf(w: WorkflowDefinition): string | null {
  return (w.states.find((s) => s.initial) ?? w.states[0])?.code ?? null;
}

/**
 * §11.5 publish checks — mirror of beatplan_back src/workflows/workflow-spec.ts `workflowIssues` (paths without the
 * `definition.` prefix): DUPLICATE_KEY, MULTIPLE_INITIAL, UNKNOWN_STATE, TERMINAL_HAS_TRANSITIONS, DUPLICATE_TRANSITION,
 * guard logic codes, then UNREACHABLE_STATE (only when nothing else is wrong). References (UNKNOWN_PERMISSION,
 * FORM_NOT_FOUND, RULE_NOT_FOUND) take the optional lookups.
 */
export function workflowIssues(w: WorkflowDefinition, refs: { permissionExists?: (k: string) => boolean; formExists?: (k: string) => boolean; ruleExists?: (k: string) => boolean; openEntryStates?: boolean } = {}): Problem[] {
  const issues: Problem[] = [];
  const codes = new Set<string>();
  w.states.forEach((s, i) => {
    if (codes.has(s.code)) issues.push({ path: `states.${i}.code`, code: 'DUPLICATE_KEY', params: { key: s.code } });
    codes.add(s.code);
  });
  if (w.states.filter((s) => s.initial).length > 1) issues.push({ path: 'states', code: 'MULTIPLE_INITIAL' });
  const terminal = new Set(w.states.filter((s) => s.terminal).map((s) => s.code));
  const pairs = new Set<string>();
  w.transitions.forEach((t, i) => {
    const p = `transitions.${i}`;
    if (!codes.has(t.from)) issues.push({ path: `${p}.from`, code: 'UNKNOWN_STATE', params: { state: t.from } });
    if (!codes.has(t.to)) issues.push({ path: `${p}.to`, code: 'UNKNOWN_STATE', params: { state: t.to } });
    if (t.rejectTo && !codes.has(t.rejectTo)) issues.push({ path: `${p}.rejectTo`, code: 'UNKNOWN_STATE', params: { state: t.rejectTo } });
    if (terminal.has(t.from)) issues.push({ path: `${p}.from`, code: 'TERMINAL_HAS_TRANSITIONS', params: { state: t.from } });
    const pair = `${t.from}/${t.action}`;
    if (pairs.has(pair)) issues.push({ path: `${p}.action`, code: 'DUPLICATE_TRANSITION', params: { from: t.from, action: t.action } });
    pairs.add(pair);
    if (t.guard !== undefined) for (const g of checkLogic(t.guard, `${p}.guard`)) issues.push({ path: g.path, code: g.code, params: g.params });
  });
  if (!issues.length && w.states.length) {
    // §11.7.4 visit workflow: OPEN states no transition leads to are entry states too (e.g. UNPLANNED).
    const targets = new Set(w.transitions.map((t) => t.to));
    const entries = refs.openEntryStates ? w.states.filter((s) => s.category === 'OPEN' && !targets.has(s.code)).map((s) => s.code) : [];
    const seen = new Set([initialStateOf(w)!, ...entries]);
    const queue = [...seen];
    while (queue.length) {
      const s = queue.shift()!;
      for (const t of w.transitions) {
        if (t.from !== s) continue;
        for (const n of [t.to, t.rejectTo]) {
          if (n && !seen.has(n)) {
            seen.add(n);
            queue.push(n);
          }
        }
      }
    }
    w.states.forEach((s, i) => {
      if (!seen.has(s.code)) issues.push({ path: `states.${i}.code`, code: 'UNREACHABLE_STATE', params: { state: s.code } });
    });
  }
  w.transitions.forEach((t, i) => {
    (t.permissions ?? []).forEach((k, j) => {
      if (refs.permissionExists && !refs.permissionExists(k)) issues.push({ path: `transitions.${i}.permissions.${j}`, code: 'UNKNOWN_PERMISSION', params: { key: k } });
    });
    if (t.evidence?.form && refs.formExists && !refs.formExists(t.evidence.form)) issues.push({ path: `transitions.${i}.evidence.form`, code: 'FORM_NOT_FOUND', params: { form: t.evidence.form } });
    if (t.approvalRule && refs.ruleExists && !refs.ruleExists(t.approvalRule)) issues.push({ path: `transitions.${i}.approvalRule`, code: 'RULE_NOT_FOUND', params: { rule: t.approvalRule } });
  });
  return issues;
}

/** §11.5 studio diff: states / transitions (`FROM/action→TO`) added and removed. */
export function workflowDiff(from: WorkflowDefinition | null, to: WorkflowDefinition) {
  const sa = new Set(from?.states.map((s) => s.code) ?? []);
  const sb = new Set(to.states.map((s) => s.code));
  const ta = new Set(from?.transitions.map((t) => `${t.from}/${t.action}→${t.to}`) ?? []);
  const tb = new Set(to.transitions.map((t) => `${t.from}/${t.action}→${t.to}`));
  return {
    statesAdded: [...sb].filter((s) => !sa.has(s)),
    statesRemoved: [...sa].filter((s) => !sb.has(s)),
    transitionsAdded: [...tb].filter((t) => !ta.has(t)),
    transitionsRemoved: [...ta].filter((t) => !tb.has(t)),
  };
}

/** Contract ceiling of approval steps per rule (§11.9.5); the organization's plan limit `max_approval_levels` is lower. */
export const MAX_RULE_STEPS = 15;
/**
 * UI fallback only (code review L2): the plan's `max_approval_levels` when the entitlement item is absent from an older
 * answer — mirrors the server default; the server enforces the real limit (409 QUOTA_EXCEEDED).
 */
export const DEFAULT_APPROVAL_LEVELS = 5;

/** `maxSteps`: the plan limit (`max_approval_levels`, default 5); steps above it → STEPS_LIMIT. */
export function validateRule(d: RuleDefinition, maxSteps: number = MAX_RULE_STEPS): Problem[] {
  const out: Problem[] = [];
  d.triggerActions.forEach((a, i) => {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(a)) out.push({ code: 'INVALID_KEY', path: `definition.triggerActions.${i}` });
  });
  if (d.condition !== null && d.condition !== undefined) for (const c of checkLogic(d.condition, 'definition.condition')) out.push({ code: c.code, path: c.path, params: c.params });
  if (!Number.isInteger(d.priority) || d.priority < -1000 || d.priority > 1000) out.push({ code: 'RANGE_INVALID', path: 'definition.priority' });
  if (d.steps.length < 1) out.push({ code: 'STEPS_REQUIRED', path: 'definition.steps' });
  else if (d.steps.length > Math.min(maxSteps, MAX_RULE_STEPS)) out.push({ code: 'STEPS_LIMIT', path: 'definition.steps', params: { limit: Math.min(maxSteps, MAX_RULE_STEPS), used: d.steps.length } });
  d.steps.forEach((s, i) => {
    const p = `definition.steps.${i}`;
    if (s.route.type === 'LEVELS_UP' && (!Number.isInteger(s.route.levels) || s.route.levels < 1 || s.route.levels > 15)) out.push({ code: 'RANGE_INVALID', path: `${p}.route.levels` });
    if (s.route.type === 'ROLE_AT_ANCESTOR' && !s.route.roleKey) out.push({ code: 'REQUIRED', path: `${p}.route.roleKey` });
    if (s.route.type === 'USERS' && (!s.route.userIds.length || s.route.userIds.length > 20)) out.push({ code: 'REQUIRED', path: `${p}.route.userIds` });
    if (s.slaHours !== null && (s.slaHours < 0.25 || s.slaHours > 1440)) out.push({ code: 'RANGE_INVALID', path: `${p}.slaHours` });
    if (s.reminderHours.length > 5 || s.reminderHours.some((h) => h < 0.25 || h > 1440)) out.push({ code: 'RANGE_INVALID', path: `${p}.reminderHours` });
    else if ([...s.reminderHours].sort((a, b) => a - b).join() !== s.reminderHours.join()) out.push({ code: 'NOT_ASCENDING', path: `${p}.reminderHours` });
  });
  return out;
}

/* ---- entity definitions (mirror of beatplan_back src/entities/entity-definition.ts, §11.3) ---- */
export const FORM_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
/** Field types that can be search fields (§11.3). */
export const SEARCHABLE_TYPES = new Set(['text', 'longtext', 'qr', 'dropdown', 'radio', 'lookup', 'number', 'decimal', 'date']);
/** Scalar field types (CSV import / export, list columns). */
export const SCALAR_TYPES = new Set(['text', 'longtext', 'qr', 'number', 'decimal', 'currency', 'date', 'time', 'datetime', 'dropdown', 'radio', 'rating', 'checkbox', 'lookup', 'multiselect', 'calculated']);
/** Lookup / relation targets that are core objects, not studio entities. */
export const CORE_TARGETS = new Set(['customer', 'user']);

export type DefinitionLike = Pick<EntityDefinition, 'schema' | 'searchFields' | 'listColumns' | 'relations'> & { titleTemplate?: string | null; autoNumber?: AutoNumber | null };

/* ---------------- §11.9.3 auto-numbering (mirror of beatplan_back src/entities/auto-number.ts) ---------------- */
export const AUTO_NUMBER_PATTERN_MAX = 60;
export const AUTO_NUMBER_PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{0,11}$/;
export const AUTO_NUMBER_TOKENS = ['{PREFIX}', '{YYYY}', '{YY}', '{MM}', '{DD}', '{SEQ}', '{SEQ:5}'] as const;
const AN_TOKEN = /\{([A-Z]+)(?::(\d+))?\}/g;
const AN_LITERAL = /^[A-Za-z0-9\-_/.# ]*$/;
const AN_DATE_TOKENS = new Set(['YYYY', 'YY', 'MM', 'DD']);
/** Field properties a numbered field may not carry (the server sets its value after validation). */
export const AUTO_NUMBER_FORBIDDEN_PROPS = ['required', 'requiredIf', 'visibleIf', 'readOnlyIf', 'default', 'regex', 'minLength', 'maxLength'] as const;

/** Why a field cannot be numbered (null = it can): only top-level text fields without the forbidden properties. */
export function autoNumberBlocker(f: Field | undefined): { reason: string; type?: string } | null {
  if (!f) return { reason: 'UNKNOWN' };
  if (f.type !== 'text') return { reason: 'TYPE', type: f.type };
  const p = AUTO_NUMBER_FORBIDDEN_PROPS.find((k) => (f as Record<string, unknown>)[k] !== undefined && (f as Record<string, unknown>)[k] !== false);
  return p ? { reason: p } : null;
}

/** Save-time checks (paths relative to the definition), same codes and order as the server. */
export function autoNumberIssues(schema: FormSchema, a: AutoNumber): Problem[] {
  const issues: Problem[] = [];
  const pat = (reason: string, params: Record<string, unknown> = {}) => issues.push({ path: 'autoNumber.pattern', code: 'INVALID_AUTO_NUMBER_PATTERN', params: { reason, ...params } });
  const tokens = [...a.pattern.matchAll(AN_TOKEN)].map((m) => ({ name: m[1], width: m[2] ? Number(m[2]) : null }));
  const literal = a.pattern.replace(AN_TOKEN, '');
  if (a.pattern.length > AUTO_NUMBER_PATTERN_MAX) pat('TOO_LONG', { max: AUTO_NUMBER_PATTERN_MAX });
  if (!AN_LITERAL.test(literal)) pat('INVALID_CHARACTER');
  for (const tk of tokens) {
    if (tk.name === 'SEQ') {
      if (tk.width !== null && (tk.width < 1 || tk.width > 12)) pat('SEQ_WIDTH', { min: 1, max: 12 });
    } else if (!AN_DATE_TOKENS.has(tk.name) && tk.name !== 'PREFIX') pat('UNKNOWN_TOKEN', { token: tk.name });
    else if (tk.width !== null) pat('UNKNOWN_TOKEN', { token: `${tk.name}:${tk.width}` });
  }
  const seq = tokens.filter((x) => x.name === 'SEQ').length;
  if (seq === 0) pat('NO_SEQUENCE');
  if (seq > 1) pat('MULTIPLE_SEQUENCES');
  if (tokens.some((x) => x.name === 'PREFIX') && !a.prefix) pat('PREFIX_MISSING');
  const names = new Set(tokens.map((x) => x.name));
  const year = names.has('YYYY') || names.has('YY');
  if (a.reset === 'YEARLY' && !year) issues.push({ path: 'autoNumber.reset', code: 'RESET_NEEDS_PERIOD', params: { needs: ['YYYY'] } });
  if (a.reset === 'MONTHLY' && (!year || !names.has('MM'))) issues.push({ path: 'autoNumber.reset', code: 'RESET_NEEDS_PERIOD', params: { needs: ['YYYY', 'MM'] } });
  const f = schema.fields.find((x) => x.key === a.field);
  const b = autoNumberBlocker(f);
  if (!f) issues.push({ path: 'autoNumber.field', code: 'UNKNOWN_FIELD', params: { key: a.field } });
  else if (b?.reason === 'TYPE') issues.push({ path: 'autoNumber.field', code: 'NOT_AUTO_NUMBERABLE', params: { reason: 'TYPE', type: f.type } });
  else
    for (const p of AUTO_NUMBER_FORBIDDEN_PROPS)
      if ((f as Record<string, unknown>)[p] !== undefined && (f as Record<string, unknown>)[p] !== false) issues.push({ path: 'autoNumber.field', code: 'NOT_AUTO_NUMBERABLE', params: { reason: p } });
  return issues;
}

/** Counter period of a day: `ALL` (NEVER), `Y2026` (YEARLY), `M2026-12` (MONTHLY). */
export function autoNumberPeriod(reset: AutoNumber['reset'], day: string): string {
  if (reset === 'YEARLY') return `Y${day.slice(0, 4)}`;
  if (reset === 'MONTHLY') return `M${day.slice(0, 7)}`;
  return 'ALL';
}

/** The number for sequence value `seq` on day `day` (YYYY-MM-DD) — also the live sample in the settings. */
export function formatAutoNumber(a: Pick<AutoNumber, 'pattern' | 'prefix'>, day: string, seq: number): string {
  return a.pattern.replace(AN_TOKEN, (_m, name: string, width?: string) => {
    switch (name) {
      case 'SEQ':
        return width ? String(seq).padStart(Number(width), '0') : String(seq);
      case 'PREFIX':
        return a.prefix ?? '';
      case 'YYYY':
        return day.slice(0, 4);
      case 'YY':
        return day.slice(2, 4);
      case 'MM':
        return day.slice(5, 7);
      case 'DD':
        return day.slice(8, 10);
      default:
        return '';
    }
  });
}
export type DefinitionDiff = { added: string[]; removed: string[]; changed: { key: string; changes: string[] }[] };

/** Field references of search / list columns / relations / title template. */
export function definitionIssues(d: DefinitionLike): Problem[] {
  const idx = fieldIndex(d.schema);
  const issues: Problem[] = [];
  d.searchFields.forEach((k, i) => {
    const f = idx.get(k);
    if (!f) issues.push({ path: `searchFields.${i}`, code: 'UNKNOWN_FIELD', params: { key: k } });
    else if (!SEARCHABLE_TYPES.has(f.type)) issues.push({ path: `searchFields.${i}`, code: 'NOT_SEARCHABLE', params: { key: k } });
  });
  d.listColumns.forEach((k, i) => {
    if (!idx.has(k)) issues.push({ path: `listColumns.${i}`, code: 'UNKNOWN_FIELD', params: { key: k } });
  });
  const rel = new Set<string>();
  d.relations.forEach((r, i) => {
    if (rel.has(r.key)) issues.push({ path: `relations.${i}.key`, code: 'DUPLICATE_KEY', params: { key: r.key } });
    rel.add(r.key);
  });
  for (const m of (d.titleTemplate ?? '').matchAll(/\{([^}]+)\}/g)) if (!idx.has(m[1])) issues.push({ path: 'titleTemplate', code: 'UNKNOWN_FIELD', params: { key: m[1] } });
  if (d.autoNumber) issues.push(...autoNumberIssues(d.schema, d.autoNumber));
  return issues;
}

const scalar = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(scalar).join(', ');
  if (typeof v === 'object') return '';
  return typeof v === 'string' ? v : JSON.stringify(v);
};
/** Record title: the template with `{field}` replaced, else the first text field's value, else ''. Max 300. */
export function recordTitle(d: { schema: FormSchema; titleTemplate?: string | null }, data: Record<string, unknown>): string {
  if (d.titleTemplate) return d.titleTemplate.replace(/\{([^}]+)\}/g, (_m, k: string) => scalar(data[k])).trim().slice(0, 300);
  const first = d.schema.fields.find((f) => f.type === 'text' && typeof data[f.key] === 'string');
  return first ? scalar(data[first.key]).slice(0, 300) : '';
}
/** Full-text haystack: title + search fields. */
export const searchText = (d: { searchFields: string[] }, title: string, data: Record<string, unknown>) => [title, ...d.searchFields.map((k) => scalar(data[k]))].join(' ').toLowerCase();
/** Unique value normalization (case- and space-insensitive). */
export const uniqueNorm = (v: unknown) => scalar(v).trim().toLowerCase().replace(/\s+/g, ' ');

const optionValues = (f: Field) => (Array.isArray(f.options) ? f.options.map((o) => o.value).sort() : f.options);
/** Field-level diff of two schemas (top-level value fields). */
export function diffSchemas(from: FormSchema | null | undefined, to: FormSchema): DefinitionDiff {
  const a = from ? fieldIndex(from) : new Map<string, Field>();
  const b = fieldIndex(to);
  const changed: DefinitionDiff['changed'] = [];
  for (const [k, f] of b) {
    const old = a.get(k);
    if (!old) continue;
    const c: string[] = [];
    if (old.type !== f.type) c.push('type');
    if (!!old.required !== !!f.required) c.push('required');
    if (JSON.stringify(optionValues(old)) !== JSON.stringify(optionValues(f))) c.push('options');
    if (!!old.unique !== !!f.unique) c.push('unique');
    if (JSON.stringify(old.visibleIf ?? null) !== JSON.stringify(f.visibleIf ?? null)) c.push('visibleIf');
    if (JSON.stringify(old.labels ?? {}) !== JSON.stringify(f.labels ?? {})) c.push('labels');
    if (old.regex !== f.regex || old.min !== f.min || old.max !== f.max) c.push('bounds');
    if (c.length) changed.push({ key: k, changes: c });
  }
  return { added: [...b.keys()].filter((k) => !a.has(k)), removed: [...a.keys()].filter((k) => !b.has(k)), changed };
}
/** Changes that can make stored records invalid (only when records exist). */
export function breakingChanges(diff: DefinitionDiff, to: FormSchema, hasRecords: boolean, from?: FormSchema): { key: string; reason: string; params?: Record<string, unknown> }[] {
  if (!hasRecords) return [];
  const b = fieldIndex(to);
  const a = from ? fieldIndex(from) : new Map();
  const out: { key: string; reason: string; params?: Record<string, unknown> }[] = diff.removed.map((key) => ({ key, reason: 'REMOVED' }));
  for (const c of diff.changed) {
    // §11.8.2: removed option values name themselves
    if (c.changes.includes('options')) {
      const prevOpts: unknown = a.get(c.key)?.options;
      const was: string[] = Array.isArray(prevOpts) ? prevOpts.map((o: { value: string }) => o.value) : [];
      const opts = b.get(c.key)?.options;
      const now = new Set(Array.isArray(opts) ? opts.map((o) => o.value) : []);
      const gone = was.filter((v) => !now.has(v));
      if (gone.length) out.push({ key: c.key, reason: 'OPTIONS_REMOVED', params: { values: gone } });
    }
    if (c.changes.includes('type')) out.push({ key: c.key, reason: 'TYPE_CHANGED' });
    if (c.changes.includes('required') && b.get(c.key)?.required) out.push({ key: c.key, reason: 'NOW_REQUIRED' });
    if (c.changes.includes('unique') && b.get(c.key)?.unique) out.push({ key: c.key, reason: 'NOW_UNIQUE' });
  }
  for (const k of diff.added) if (b.get(k)?.required) out.push({ key: k, reason: 'NEW_REQUIRED' });
  return out;
}

/** CSV cell → engine value by field type ('' = not answered); multiselect `a;b`. */
export function fromCsvCell(f: Field, cell: string): unknown {
  const s = cell.trim();
  if (s === '') return undefined;
  switch (f.type) {
    case 'number':
    case 'decimal':
    case 'currency':
    case 'rating': {
      const n = Number(s);
      return Number.isFinite(n) ? n : s;
    }
    case 'checkbox':
      return ['true', '1', 'yes', 'y'].includes(s.toLowerCase()) ? true : ['false', '0', 'no', 'n'].includes(s.toLowerCase()) ? false : s;
    case 'multiselect':
      return s.split(';').map((x) => x.trim()).filter(Boolean);
    case 'lookup':
      return f.lookup?.multiple ? s.split(';').map((x) => x.trim()).filter(Boolean) : s;
    default:
      return s;
  }
}
/** Engine value → CSV cell. */
export function toCsvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.every((x) => typeof x !== 'object') ? v.join(';') : JSON.stringify(v);
  return typeof v === 'string' ? v : JSON.stringify(v);
}

export const GENERATED_ACTIONS = ['view', 'create', 'update', 'delete', 'export', 'import'] as const;
export type GeneratedAction = (typeof GENERATED_ACTIONS)[number];
/** §2 channel of a generated permission: BOTH for view/create/update, WEB for delete/export/import. */
export const generatedChannel = (a: GeneratedAction) => (a === 'view' || a === 'create' || a === 'update' ? 'BOTH' : 'WEB');
export const entityPermission = (key: string, a: GeneratedAction) => `entity.${key}.${a}`;

