/** Helpers for the Dynamic RBAC & Scope engine screens. */
import type { Employee, NodeAssignment, Role, Workspace } from '@/types';
import { PERMISSION_GROUPS } from '@/data/permissions';
import { activeAssignments } from '@/lib/hierarchy';
import { dynamicEntityPermissionGroups, permissionsOfRoles, userRoles } from '@/lib/rbac';

export interface PermGroupView {
  key: string;
  label: string;
  module: string;
  dynamic: boolean;
  perms: { key: string; label: string; sensitive?: boolean }[];
}

/** Static catalogue + dynamic entity permissions generated from this tenant's entity metadata. */
export function permissionCatalogue(ws: Workspace): PermGroupView[] {
  return [
    ...PERMISSION_GROUPS.map((g) => ({ key: g.key, label: g.label, module: g.module, dynamic: false, perms: g.perms })),
    ...dynamicEntityPermissionGroups(ws).map((g) => ({ key: g.key, label: g.label, module: 'Dynamic entity', dynamic: true, perms: g.perms })),
  ];
}

export function allPermissionKeys(ws: Workspace): string[] {
  return permissionCatalogue(ws).flatMap((g) => g.perms.map((p) => p.key));
}

export interface RoleHolders {
  direct: Employee[];
  viaNode: { employee: Employee; assignment: NodeAssignment }[];
  uniqueIds: Set<string>;
}

export function roleHolders(ws: Workspace, roleId: string): RoleHolders {
  const direct = ws.employees.filter((e) => e.status !== 'INACTIVE' && e.roleIds.includes(roleId));
  const viaNode: RoleHolders['viaNode'] = [];
  for (const a of activeAssignments(ws)) {
    if (a.roleId !== roleId) continue;
    const e = ws.employees.find((x) => x.id === a.userId);
    if (e && e.status !== 'INACTIVE') viaNode.push({ employee: e, assignment: a });
  }
  return { direct, viaNode, uniqueIds: new Set([...direct.map((e) => e.id), ...viaNode.map((v) => v.employee.id)]) };
}

export interface AccessLoss {
  employee: Employee;
  remainingRoles: Role[];
  lostPerms: number;
  lostPortals: string[];
}

const PORTALS: [string, string][] = [
  ['portal.org.access', 'Org portal'],
  ['portal.manager.access', 'Manager portal'],
  ['portal.employee.access', 'Employee web'],
  ['portal.mobile.access', 'Mobile app'],
];

/** What each holder loses if a role is deactivated. */
export function deactivationImpact(ws: Workspace, roleId: string): AccessLoss[] {
  const holders = roleHolders(ws, roleId);
  const out: AccessLoss[] = [];
  for (const id of holders.uniqueIds) {
    const employee = ws.employees.find((e) => e.id === id)!;
    const all = userRoles(ws, id);
    const remainingRoles = all.filter((r) => r.id !== roleId);
    const before = permissionsOfRoles(all);
    const after = permissionsOfRoles(remainingRoles);
    let lostPerms = 0;
    for (const p of before) if (!after.has(p)) lostPerms++;
    const lostPortals = PORTALS.filter(([k]) => before.has(k) && !after.has(k)).map(([, l]) => l);
    out.push({ employee, remainingRoles, lostPerms, lostPortals });
  }
  return out.sort((a, b) => a.remainingRoles.length - b.remainingRoles.length || b.lostPerms - a.lostPerms);
}

export const ROLE_COLORS = ['#1d4ed8', '#0d9488', '#b45309', '#7c3aed', '#be123c', '#0369a1', '#15803d', '#c2410c', '#475569', '#9333ea', '#0e7490', '#a16207'];
