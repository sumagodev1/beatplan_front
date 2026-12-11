/**
 * Dynamic RBAC & Scope Engine (PRD §4.1). Effective permissions are the union of every role a
 * person holds — roles granted directly plus roles granted through node-wise assignments.
 */
import type { DataScope, Employee, Role, Workspace } from '@/types';
import { ENTITY_ACTIONS, entityPerm } from '@/data/permissions';
import { activeAssignments, descendantsOf, subordinateIds, territorySubtreeIds } from './hierarchy';

export const SCOPE_META: Record<DataScope, { label: string; description: string }> = {
  OWN: { label: 'Own', description: 'Only records the person owns or created' },
  REPORTING_SUBTREE: { label: 'Reporting subtree', description: 'Everyone below the person in the reporting tree (forward traversal)' },
  TERRITORY_SUBTREE: { label: 'Territory subtree', description: 'All records in assigned territory nodes and their children' },
  ORG: { label: 'Organization', description: 'Tenant-wide' },
};

const SCOPE_RANK: Record<DataScope, number> = { OWN: 0, TERRITORY_SUBTREE: 1, REPORTING_SUBTREE: 2, ORG: 3 };

export function userRoleIds(ws: Workspace, userId: string): string[] {
  const emp = ws.employees.find((e) => e.id === userId);
  const ids = new Set(emp?.roleIds ?? []);
  for (const a of activeAssignments(ws)) if (a.userId === userId) ids.add(a.roleId);
  return Array.from(ids);
}

export function userRoles(ws: Workspace, userId: string): Role[] {
  const ids = new Set(userRoleIds(ws, userId));
  return ws.roles.filter((r) => ids.has(r.id) && r.isActive);
}

export function permissionsOfRoles(roles: Role[]): Set<string> {
  const out = new Set<string>();
  for (const r of roles) for (const p of r.permissions) out.add(p);
  return out;
}

export function userPermissions(ws: Workspace, userId: string): Set<string> {
  return permissionsOfRoles(userRoles(ws, userId));
}

export function hasPerm(ws: Workspace, userId: string, key: string): boolean {
  return userPermissions(ws, userId).has(key);
}

export function broadestScope(roles: Role[]): DataScope {
  let best: DataScope = 'OWN';
  for (const r of roles) if (SCOPE_RANK[r.dataScope] > SCOPE_RANK[best]) best = r.dataScope;
  return best;
}

export function userScope(ws: Workspace, userId: string): DataScope {
  return broadestScope(userRoles(ws, userId));
}

export function isOrgAdmin(ws: Workspace, userId: string): boolean {
  return userRoles(ws, userId).some((r) => r.isSystem && r.name === 'Org Admin');
}

export function orgAdmins(ws: Workspace): Employee[] {
  return ws.employees.filter((e) => e.status === 'ACTIVE' && isOrgAdmin(ws, e.id));
}

/** Employees visible to a user under the union of their scopes. */
export function scopedEmployeeIds(ws: Workspace, userId: string): Set<string> {
  const roles = userRoles(ws, userId);
  const scopes = new Set(roles.map((r) => r.dataScope));
  if (scopes.has('ORG')) return new Set(ws.employees.map((e) => e.id));
  const out = new Set<string>([userId]);
  if (scopes.has('REPORTING_SUBTREE')) for (const id of subordinateIds(ws, userId)) out.add(id);
  if (scopes.has('TERRITORY_SUBTREE')) {
    const me = ws.employees.find((e) => e.id === userId);
    const terr = territorySubtreeIds(ws, me?.territoryNodeIds ?? []);
    for (const e of ws.employees) if (e.territoryNodeIds.some((t) => terr.has(t))) out.add(e.id);
  }
  return out;
}

/** Customers visible to a user. */
export function scopedCustomerIds(ws: Workspace, userId: string): Set<string> {
  const roles = userRoles(ws, userId);
  const scopes = new Set(roles.map((r) => r.dataScope));
  if (scopes.has('ORG')) return new Set(ws.customers.map((c) => c.id));
  const me = ws.employees.find((e) => e.id === userId);
  const out = new Set<string>();
  const myTerr = territorySubtreeIds(ws, me?.territoryNodeIds ?? []);
  for (const c of ws.customers) {
    if (c.ownerUserId === userId || c.createdBy === userId || myTerr.has(c.territoryNodeId)) out.add(c.id);
  }
  if (scopes.has('REPORTING_SUBTREE')) {
    const team = scopedEmployeeIds(ws, userId);
    const teamTerr = new Set<string>();
    for (const e of ws.employees) if (team.has(e.id)) for (const t of e.territoryNodeIds) for (const d of descendantsOf(ws, t, true)) teamTerr.add(d.id);
    for (const c of ws.customers) if ((c.ownerUserId && team.has(c.ownerUserId)) || teamTerr.has(c.territoryNodeId)) out.add(c.id);
  }
  if (scopes.has('TERRITORY_SUBTREE')) for (const c of ws.customers) if (myTerr.has(c.territoryNodeId)) out.add(c.id);
  return out;
}

export function dynamicEntityPermissionGroups(ws: Workspace): { key: string; label: string; perms: { key: string; label: string }[] }[] {
  return ws.entities
    .filter((e) => !e.isSystem && e.isActive)
    .map((e) => ({
      key: `entity.${e.key}`,
      label: `${e.pluralName} (dynamic entity)`,
      perms: ENTITY_ACTIONS.map((a) => ({ key: entityPerm(e.key, a), label: `${a[0].toUpperCase() + a.slice(1)} ${e.pluralName.toLowerCase()}` })),
    }));
}
