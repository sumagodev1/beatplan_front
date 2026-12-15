/**
 * Policy engine helpers (PHASE4_CONTRACT §6): Organization → Role → Employee overrides of the sections gps,
 * attendance, visit, device and notification. Overrides are partial (only the paths that are set). With several
 * roles the role with the highest `policyPriority` wins per path; ties → the lower role key.
 *
 * `mergePolicy` mirrors the backend merge so the mock and the screens agree; the screens always show what
 * `GET /admin/users/:id/effective-policy` returns.
 */
import { DEFAULT_POLICIES, POLICY_FIELDS, type PolicyFieldMeta } from '@/lib/policy';
import { POLICY_SECTION_KEYS, type PartialPolicy, type PolicySection } from './schemas';

export type PolicySource = 'DEFAULT' | 'ORG' | 'USER' | `ROLE:${string}`;

/** The editable fields of the Phase 4 sections (labels, kinds and limits of the web form). */
export const P4_POLICY_FIELDS: PolicyFieldMeta[] = POLICY_FIELDS.filter((f) => (POLICY_SECTION_KEYS as readonly string[]).includes(f.section));

export function isPolicySection(s: string): s is PolicySection {
  return (POLICY_SECTION_KEYS as readonly string[]).includes(s);
}

/** `{ gps: { mode: 'LIVE' } }` → `{ 'gps.mode': 'LIVE' }` (only the sections of §6). */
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

/** Built-in defaults of the §6 sections (seed). */
export function defaultPolicy(): PartialPolicy {
  const out: PartialPolicy = {};
  for (const s of POLICY_SECTION_KEYS) out[s] = { ...(DEFAULT_POLICIES as unknown as Record<string, Record<string, unknown>>)[s] };
  return out;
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

export function mergePolicy(input: { defaults: PartialPolicy; org: PartialPolicy | null | undefined; roles: RolePolicyInput[]; user: PartialPolicy | null | undefined }): {
  effective: PartialPolicy;
  sources: Record<string, PolicySource>;
} {
  const values: Record<string, unknown> = {};
  const sources: Record<string, PolicySource> = {};
  const apply = (flat: Record<string, unknown>, source: PolicySource) => {
    for (const [path, v] of Object.entries(flat)) {
      values[path] = v;
      sources[path] = source;
    }
  };
  apply(flattenPolicy(input.defaults), 'DEFAULT');
  apply(flattenPolicy(input.org), 'ORG');
  for (const r of rolePrecedence(input.roles)) apply(flattenPolicy(r.policy), `ROLE:${r.key}`);
  apply(flattenPolicy(input.user), 'USER');
  return { effective: unflattenPolicy(values), sources };
}

/** Field validation of a partial policy (the backend's zod schema per section answers 400 with `path`). */
export function validatePolicy(p: PartialPolicy): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  const meta = new Map(P4_POLICY_FIELDS.map((f) => [f.path, f]));
  for (const [path, v] of Object.entries(flattenPolicy(p))) {
    const f = meta.get(path);
    if (!f) {
      issues.push({ path, message: 'Unknown policy setting' });
      continue;
    }
    if (f.kind === 'bool' && typeof v !== 'boolean') issues.push({ path, message: 'Must be on or off' });
    if (f.kind === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) issues.push({ path, message: 'Must be a number' });
      else if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) issues.push({ path, message: `Must be between ${f.min} and ${f.max}` });
    }
    if (f.kind === 'select' && !(f.options ?? []).includes(String(v))) issues.push({ path, message: 'Not an allowed value' });
    if (f.kind === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) issues.push({ path, message: 'Use HH:MM' });
  }
  for (const s of Object.keys(p)) if (!isPolicySection(s)) issues.push({ path: s, message: 'Unknown policy section' });
  return issues;
}

/** The role key of a `ROLE:<key>` source. */
export function sourceRoleKey(source: string): string | null {
  return source.startsWith('ROLE:') ? source.slice(5) : null;
}
