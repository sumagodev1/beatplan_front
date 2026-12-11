import { current, isDraft } from 'immer';
/**
 * Config versioning & safe rollback (PRD §3.1). Every metadata change bumps config_version and
 * stores a snapshot; rollback restores selected areas and is itself recorded as a new version.
 */
import type { ConfigArea, ConfigBundle, Workspace } from '@/types';
import { nowISO } from './time';

export const CONFIG_AREA_LABEL: Record<ConfigArea, string> = {
  ROLES: 'Roles & permissions',
  HIERARCHY: 'Hierarchy',
  ENTITIES: 'Dynamic entities',
  FORMS: 'Forms',
  WORKFLOWS: 'Workflows',
  APPROVALS: 'Approval rules',
  POLICIES: 'Policies',
  TERMINOLOGY: 'Terminology',
  CALENDAR: 'Calendar & shifts',
  ORGANIZATION: 'Organization profile',
  ROLLBACK: 'Rollback',
  BLUEPRINT: 'Blueprint applied',
};

export const RESTORABLE_AREAS: { area: ConfigArea; keys: (keyof ConfigBundle)[] }[] = [
  { area: 'ROLES', keys: ['roles'] },
  { area: 'HIERARCHY', keys: ['levels', 'nodes'] },
  { area: 'ENTITIES', keys: ['entities'] },
  { area: 'FORMS', keys: ['forms'] },
  { area: 'WORKFLOWS', keys: ['workflows'] },
  { area: 'APPROVALS', keys: ['approvalRules'] },
  { area: 'POLICIES', keys: ['policies'] },
  { area: 'TERMINOLOGY', keys: ['terminology'] },
  { area: 'CALENDAR', keys: ['shifts', 'holidays'] },
];

export const MAX_FULL_SNAPSHOTS = 8;

export function snapshotBundle(input: Workspace): ConfigBundle {
  // Inside an immer recipe the workspace is a Proxy, which structuredClone cannot copy.
  const ws = isDraft(input) ? current(input) : input;
  return structuredClone({
    roles: ws.roles,
    levels: ws.levels,
    nodes: ws.nodes,
    entities: ws.entities,
    forms: ws.forms,
    workflows: ws.workflows,
    approvalRules: ws.approvalRules,
    policies: ws.policies,
    terminology: ws.terminology,
    shifts: ws.shifts,
    holidays: ws.holidays,
  });
}

/** Append a snapshot for the *new* version; older snapshots beyond the cap drop their payload. */
export function recordVersion(ws: Workspace, area: ConfigArea, summary: string, by: string) {
  ws.configVersion += 1;
  ws.snapshots.unshift({ version: ws.configVersion, at: nowISO(), by, area, summary, data: snapshotBundle(ws) });
  let full = 0;
  for (const s of ws.snapshots) {
    if (s.data) {
      full++;
      if (full > MAX_FULL_SNAPSHOTS) s.data = null;
    }
  }
}

export interface AreaDiff {
  area: ConfigArea;
  label: string;
  changes: string[];
}

function byKey<T>(list: T[], key: (t: T) => string) {
  return new Map(list.map((x) => [key(x), x]));
}

function listDiff<T>(label: string, a: T[], b: T[], key: (t: T) => string, name: (t: T) => string): string[] {
  const ma = byKey(a, key);
  const mb = byKey(b, key);
  const out: string[] = [];
  for (const [k, v] of mb) if (!ma.has(k)) out.push(`+ ${label} “${name(v)}” added`);
  for (const [k, v] of ma) if (!mb.has(k)) out.push(`− ${label} “${name(v)}” removed`);
  for (const [k, v] of mb) {
    const old = ma.get(k);
    if (old && JSON.stringify(old) !== JSON.stringify(v)) out.push(`~ ${label} “${name(v)}” changed`);
  }
  return out;
}

/** Human-readable diff from `from` to `to`. */
export function diffBundles(from: ConfigBundle, to: ConfigBundle): AreaDiff[] {
  const diffs: AreaDiff[] = [
    { area: 'ROLES', label: CONFIG_AREA_LABEL.ROLES, changes: listDiff('role', from.roles, to.roles, (r) => r.id, (r) => r.name) },
    {
      area: 'HIERARCHY',
      label: CONFIG_AREA_LABEL.HIERARCHY,
      changes: [
        ...listDiff('level', from.levels, to.levels, (l) => l.id, (l) => `${l.levelName} (${l.treeKey === 'ORG_REPORTING' ? 'org' : 'territory'})`),
        ...listDiff('node', from.nodes, to.nodes, (n) => n.id, (n) => n.name),
      ],
    },
    { area: 'ENTITIES', label: CONFIG_AREA_LABEL.ENTITIES, changes: listDiff('entity', from.entities, to.entities, (e) => e.key, (e) => e.displayName) },
    { area: 'FORMS', label: CONFIG_AREA_LABEL.FORMS, changes: listDiff('form', from.forms, to.forms, (f) => f.id, (f) => f.name) },
    { area: 'WORKFLOWS', label: CONFIG_AREA_LABEL.WORKFLOWS, changes: listDiff('workflow', from.workflows, to.workflows, (w) => w.id, (w) => w.name) },
    { area: 'APPROVALS', label: CONFIG_AREA_LABEL.APPROVALS, changes: listDiff('rule', from.approvalRules, to.approvalRules, (r) => r.id, (r) => r.name) },
    {
      area: 'POLICIES',
      label: CONFIG_AREA_LABEL.POLICIES,
      changes: Object.keys(to.policies).flatMap((section) => {
        const a = (from.policies as unknown as Record<string, Record<string, unknown>>)[section] ?? {};
        const b = (to.policies as unknown as Record<string, Record<string, unknown>>)[section] ?? {};
        return Object.keys(b)
          .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
          .map((k) => `~ ${section}.${k}: ${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`);
      }),
    },
    {
      area: 'TERMINOLOGY',
      label: CONFIG_AREA_LABEL.TERMINOLOGY,
      changes: (Object.keys(to.terminology) as (keyof typeof to.terminology)[])
        .filter((k) => from.terminology[k] !== to.terminology[k])
        .map((k) => `~ ${k}: “${from.terminology[k]}” → “${to.terminology[k]}”`),
    },
    {
      area: 'CALENDAR',
      label: CONFIG_AREA_LABEL.CALENDAR,
      changes: [
        ...listDiff('shift', from.shifts, to.shifts, (s) => s.id, (s) => s.name),
        ...listDiff('holiday', from.holidays, to.holidays, (h) => h.id, (h) => `${h.name} (${h.date})`),
      ],
    },
  ];
  return diffs.filter((d) => d.changes.length > 0);
}

/** Restore the chosen areas of a snapshot into the live workspace (immer draft). */
export function restoreBundle(ws: Workspace, bundle: ConfigBundle, areas: ConfigArea[]) {
  const want = new Set(areas);
  if (want.has('ROLES')) ws.roles = structuredClone(bundle.roles);
  if (want.has('ENTITIES')) ws.entities = structuredClone(bundle.entities);
  if (want.has('FORMS')) ws.forms = structuredClone(bundle.forms);
  if (want.has('WORKFLOWS')) ws.workflows = structuredClone(bundle.workflows);
  if (want.has('APPROVALS')) ws.approvalRules = structuredClone(bundle.approvalRules);
  if (want.has('POLICIES')) ws.policies = structuredClone(bundle.policies);
  if (want.has('TERMINOLOGY')) ws.terminology = structuredClone(bundle.terminology);
  if (want.has('CALENDAR')) {
    ws.shifts = structuredClone(bundle.shifts);
    ws.holidays = structuredClone(bundle.holidays);
  }
  if (want.has('HIERARCHY')) {
    const snapLevels = new Map(bundle.levels.map((l) => [l.id, l]));
    ws.levels = [...bundle.levels.map((l) => structuredClone(l)), ...ws.levels.filter((l) => !snapLevels.has(l.id)).map((l) => ({ ...l, isActive: false }))];
    const snapNodes = new Map(bundle.nodes.map((n) => [n.id, n]));
    ws.nodes = [
      ...bundle.nodes.map((n) => structuredClone(n)),
      ...ws.nodes.filter((n) => !snapNodes.has(n.id)).map((n) => ({ ...n, isActive: false, deactivatedAt: nowISO() })),
    ];
    const activeIds = new Set(ws.nodes.filter((n) => n.isActive).map((n) => n.id));
    const parentOf = new Map(ws.nodes.map((n) => [n.id, n.parentId]));
    const nearestActive = (id: string | null): string | null => {
      let cur = id;
      const seen = new Set<string>();
      while (cur && !activeIds.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
      return cur && activeIds.has(cur) ? cur : null;
    };
    for (const a of ws.assignments) {
      if (a.effectiveTo === null && !activeIds.has(a.nodeId)) {
        a.effectiveTo = nowISO();
        a.note = 'Closed by configuration rollback';
      }
    }
    for (const c of ws.customers) {
      if (!activeIds.has(c.territoryNodeId)) c.territoryNodeId = nearestActive(c.territoryNodeId) ?? c.territoryNodeId;
    }
  }
}
