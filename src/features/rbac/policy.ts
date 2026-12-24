/**
 * Policy engine helpers (PHASE4_CONTRACT §6 as built): Organization → Role → Employee overrides over the platform
 * field definitions (`policy_fields`: path, kind, options, min / max, integer, unit, default, labels). The sections
 * (gps, attendance, visit, beat, device, customer, notification) and their fields come from those definitions —
 * GET /admin/policies returns them; the generated backend seed is the fallback until they load. Overrides are
 * partial (only the paths that are set). With several roles the role with the highest `policyPriority` wins per
 * path; ties → the lower role key.
 *
 * `mergePolicy` mirrors the backend merge so the mock and the screens agree; the screens always show what
 * `GET /admin/users/:id/effective-policy` returns.
 */
import type { PolicyFieldMeta } from '@/lib/policy';
import { SEED_POLICY_FIELDS } from './seed';
import type { PartialPolicy, PolicyField } from './schemas';

export type PolicySource = 'DEFAULT' | 'ORG' | 'USER' | `ROLE:${string}`;

/** A field definition in the shape of the web policy inputs, plus its default and integer rule. */
export interface P4PolicyField extends PolicyFieldMeta {
  section: PolicyFieldMeta['section'];
  default: boolean | number | string;
  integer: boolean;
  /** Server labels per language (platform data). */
  labels: { en?: string; hi?: string; mr?: string };
  /** Organization level only: never part of a role / employee override (audit close-out). */
  orgOnly: boolean;
  /** A2.6 future flag: shown off and "coming later", not editable. */
  future: boolean;
}

type FieldDef = Pick<PolicyField, 'path' | 'section' | 'kind' | 'options' | 'min' | 'max' | 'integer' | 'unit' | 'default'> & {
  labels: { en?: string; hi?: string; mr?: string };
  orgOnly?: boolean;
  future?: boolean;
};

const SEED_ORG_ONLY = new Set(SEED_POLICY_FIELDS.filter((f) => f.orgOnly).map((f) => f.path));
const SEED_FUTURE = new Set(SEED_POLICY_FIELDS.filter((f) => f.future).map((f) => f.path));

/** PHASE9 §11.13 / §11.14 (A2.6): a future flag — data only, off, nothing reads it yet (server `future`). */
export function isFuturePolicyField(f: Pick<P4PolicyField, 'future'>): boolean {
  return f.future === true;
}

export function toFieldMeta(f: FieldDef): P4PolicyField {
  return {
    path: f.path,
    section: f.section as PolicyFieldMeta['section'],
    label: f.labels.en || f.path,
    kind: f.kind,
    ...(f.options.length ? { options: f.options } : {}),
    ...(f.unit ? { unit: f.unit } : {}),
    ...(f.min !== null ? { min: f.min } : {}),
    ...(f.max !== null ? { max: f.max } : {}),
    default: f.default,
    integer: f.integer,
    labels: f.labels,
    // The field view may not carry the flag (older server): the generated seed knows it.
    orgOnly: f.orgOnly ?? SEED_ORG_ONLY.has(f.path),
    // The field view carries the flag; the generated seed is the fallback (§11.14).
    future: f.future ?? SEED_FUTURE.has(f.path),
  };
}

/** The organization-level switches of the override layers (seed data: `overrides.*LayerEnabled`). */
export const OVERRIDE_LAYER_PATHS = { ROLE: 'overrides.roleLayerEnabled', USER: 'overrides.employeeLayerEnabled' } as const;
export type OverrideLayer = keyof typeof OVERRIDE_LAYER_PATHS;

/** Whether the organization allows a layer: its own value, else the field default, else on (server layerEnabled). */
export function layerEnabled(org: PartialPolicy | null | undefined, layer: OverrideLayer, fields: readonly P4PolicyField[] = P4_POLICY_FIELDS): boolean {
  const path = OVERRIDE_LAYER_PATHS[layer];
  const v = flattenPolicy(org)[path];
  if (typeof v === 'boolean') return v;
  const def = fields.find((f) => f.path === path)?.default;
  return typeof def === 'boolean' ? def : true;
}

/** The field definitions of the backend seed (fallback until GET /admin/policies answers). */
export const P4_POLICY_FIELDS: P4PolicyField[] = SEED_POLICY_FIELDS.map(toFieldMeta);

/** Sections in the order of their first field. */
export function sectionsOf(fields: readonly { section: string }[]): string[] {
  return [...new Set(fields.map((f) => f.section))];
}

/** `{ gps: { mode: 'LIVE' } }` → `{ 'gps.mode': 'LIVE' }`. */
export function flattenPolicy(p: PartialPolicy | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [section, values] of Object.entries(p ?? {})) {
    if (!values || typeof values !== 'object') continue;
    for (const [k, v] of Object.entries(values)) if (v !== undefined) out[`${section}.${k}`] = v;
  }
  return out;
}

export function unflattenPolicy(flat: Record<string, unknown>): PartialPolicy {
  const out: PartialPolicy = {};
  for (const [path, v] of Object.entries(flat)) {
    if (v === undefined) continue;
    const [section, ...rest] = path.split('.');
    (out[section] ??= {})[rest.join('.')] = v;
  }
  return out;
}

/** Platform defaults of every field. */
export function defaultPolicy(fields: readonly P4PolicyField[] = P4_POLICY_FIELDS): PartialPolicy {
  return unflattenPolicy(Object.fromEntries(fields.map((f) => [f.path, f.default])));
}

export interface RolePolicyInput {
  key: string;
  policyPriority: number;
  policy: PartialPolicy | null | undefined;
}

/** Order in which role overrides are applied: lowest precedence first, the winner last (priority desc, then key asc wins). */
export function rolePrecedence(roles: RolePolicyInput[]): RolePolicyInput[] {
  return [...roles].sort((a, b) => a.policyPriority - b.policyPriority || b.key.localeCompare(a.key));
}

/**
 * Server merge: organization-only fields ignore role / employee values, and a layer the organization switched off
 * (`overrides.roleLayerEnabled` / `overrides.employeeLayerEnabled`) is ignored as a whole.
 */
export function mergePolicy(
  input: { defaults: PartialPolicy; org: PartialPolicy | null | undefined; roles: RolePolicyInput[]; user: PartialPolicy | null | undefined },
  fields: readonly P4PolicyField[] = P4_POLICY_FIELDS,
): {
  effective: PartialPolicy;
  sources: Record<string, PolicySource>;
} {
  const orgOnly = new Set(fields.filter((f) => f.orgOnly).map((f) => f.path));
  const values: Record<string, unknown> = {};
  const sources: Record<string, PolicySource> = {};
  const apply = (flat: Record<string, unknown>, source: PolicySource, override = false) => {
    for (const [path, v] of Object.entries(flat)) {
      if (override && orgOnly.has(path)) continue;
      values[path] = v;
      sources[path] = source;
    }
  };
  apply(flattenPolicy(input.defaults), 'DEFAULT');
  apply(flattenPolicy(input.org), 'ORG');
  if (layerEnabled(input.org, 'ROLE', fields)) for (const r of rolePrecedence(input.roles)) apply(flattenPolicy(r.policy), `ROLE:${r.key}`, true);
  if (layerEnabled(input.org, 'USER', fields)) apply(flattenPolicy(input.user), 'USER', true);
  return { effective: unflattenPolicy(values), sources };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The server's per-value rule (null = valid), with the server's messages. */
export function checkPolicyValue(f: P4PolicyField, v: unknown): string | null {
  switch (f.kind) {
    case 'bool':
      return typeof v === 'boolean' ? null : 'must be true or false';
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'must be a number';
      if (f.integer && !Number.isInteger(v)) return 'must be a whole number';
      if (f.min !== undefined && v < f.min) return `must be at least ${f.min}`;
      if (f.max !== undefined && v > f.max) return `must be at most ${f.max}`;
      return null;
    case 'select':
      return typeof v === 'string' && (f.options ?? []).includes(v) ? null : `must be one of ${(f.options ?? []).join(', ')}`;
    case 'time':
      return typeof v === 'string' && TIME.test(v) ? null : 'must be a time HH:MM';
    default:
      return 'unsupported field';
  }
}

/**
 * Validation of a partial policy exactly like the backend (400 VALIDATION_FAILED, one issue per path
 * `policy.<section>.<field>`).
 */
export function validatePolicy(p: unknown, fields: readonly P4PolicyField[] = P4_POLICY_FIELDS, opts: { override?: boolean } = {}): { path: string; message: string }[] {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [{ path: 'policy', message: 'must be an object' }];
  const issues: { path: string; message: string }[] = [];
  const meta = new Map(fields.map((f) => [f.path, f]));
  for (const [section, sec] of Object.entries(p)) {
    if (!sec || typeof sec !== 'object' || Array.isArray(sec)) {
      issues.push({ path: `policy.${section}`, message: 'must be an object' });
      continue;
    }
    for (const [field, v] of Object.entries(sec)) {
      const f = meta.get(`${section}.${field}`);
      if (!f) issues.push({ path: `policy.${section}.${field}`, message: 'unknown policy field' });
      else if (opts.override && f.orgOnly) issues.push({ path: `policy.${section}.${field}`, message: 'organization-level only' });
      else {
        const e = checkPolicyValue(f, v);
        if (e) issues.push({ path: `policy.${section}.${field}`, message: e });
      }
    }
  }
  return issues;
}

/** The role key of a `ROLE:<key>` source. */
export function sourceRoleKey(source: string): string | null {
  return source.startsWith('ROLE:') ? source.slice(5) : null;
}

/* ---------------- draft as a patch (rebases over a reloaded document) ---------------- */
/** A policy edit: path → new value, or `UNSET` (inherit / back to the default). */
export const UNSET = Symbol('unset');
export type PolicyPatch = Readonly<Record<string, unknown>>;

/** The document the editor shows: the loaded (flat) values with the patch applied. */
export function applyPolicyPatch(saved: Record<string, unknown>, patch: PolicyPatch): Record<string, unknown> {
  const out = { ...saved };
  for (const [path, v] of Object.entries(patch)) {
    if (v === UNSET) delete out[path];
    else out[path] = v;
  }
  return out;
}

/** Paths whose value differs between the loaded document and the edited one. */
export function changedPaths(saved: Record<string, unknown>, current: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(saved), ...Object.keys(current)]);
  return [...keys].filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(current[k]));
}
