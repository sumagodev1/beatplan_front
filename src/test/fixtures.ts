/**
 * Test fixtures built from the real seed generators and the real hierarchy engine, so tests
 * exercise the same shapes the app uses at runtime.
 */
import type { Employee, HierarchyNode, HierarchyQuota, Tenant, Workspace } from '@/types';
import { seedPlatform } from '@/data/seed/platform';
import { generateWorkspace, type WorkspaceProfile } from '@/data/seed/workspace';
import { opAddNode, opAssign, type OpCtx } from '@/lib/hierarchy';

const platform = seedPlatform('SAMPLE');

export function sampleTenant(id = 'ten_nova'): Tenant {
  const t = platform.tenants.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown sample tenant ${id}`);
  return structuredClone(t);
}

/** A generated workspace exactly as "Load sample data" would create it. */
export function sampleWorkspace(profile: WorkspaceProfile = 'MEDIUM', tenantId = 'ten_nova'): Workspace {
  return generateWorkspace(sampleTenant(tenantId), profile, platform.blueprints);
}

let empSeq = 0;
export function makeEmployee(ws: Workspace, patch: Partial<Employee> & { fullName: string }): Employee {
  empSeq++;
  const e: Employee = {
    id: `t_emp_${empSeq}`,
    employeeCode: `T${String(empSeq).padStart(4, '0')}`,
    mobile: `98000${String(empSeq).padStart(5, '0')}`,
    email: `user${empSeq}@example.test`,
    designation: 'Executive',
    department: 'Sales',
    grade: 'G1',
    roleIds: [],
    orgNodeId: null,
    territoryNodeIds: [],
    status: 'ACTIVE',
    workMode: 'FIELD',
    shiftId: 'shift_field',
    city: 'Pune',
    joinedOn: '2025-01-01',
    policyOverride: {},
    language: 'en',
    quietHours: { enabled: false, start: '21:00', end: '07:00' },
    customData: {},
    history: [],
    leaveBalances: { CL: 10 },
    ...patch,
  };
  ws.employees.push(e);
  return e;
}

export interface SmallOrg {
  ws: Workspace;
  tenant: Tenant;
  ctx: OpCtx;
  nodes: { root: HierarchyNode; zone: HierarchyNode; area: HierarchyNode; route1: HierarchyNode; route2: HierarchyNode; zone2: HierarchyNode };
  terr: { country: HierarchyNode; state: HierarchyNode; city: HierarchyNode };
  people: { admin: Employee; zm: Employee; am: Employee; exec1: Employee; exec2: Employee; finance: Employee };
}

/**
 * A small FMCG org built with the hierarchy engine:
 *
 *   National (root) ── Zone West (zm) ── Area Pune (am) ─┬─ Route 1 (exec1)
 *                   │                                     └─ Route 2 (exec2)
 *                   └─ Zone North (nobody)
 *
 * The Org Admin (Priya, emp_1) has no node; Finance sits at the root with the Finance role.
 */
export function smallOrg(quotas?: HierarchyQuota[]): SmallOrg {
  const tenant = sampleTenant('ten_nova');
  if (quotas) tenant.quotas = quotas;
  const ws = generateWorkspace(tenant, 'EMPTY', platform.blueprints);
  const ctx: OpCtx = { actor: 'test', tenant };
  const root = ws.nodes.find((n) => n.treeKey === 'ORG_REPORTING' && n.parentId === null)!;
  const country = ws.nodes.find((n) => n.treeKey === 'TERRITORY' && n.parentId === null)!;
  const zone = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: root.id, name: 'Zone West' });
  const zone2 = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: root.id, name: 'Zone North' });
  const area = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: zone.id, name: 'Area Pune' });
  const route1 = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: area.id, name: 'Route 1' });
  const route2 = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: area.id, name: 'Route 2' });
  const state = opAddNode(ws, ctx, { tree: 'TERRITORY', parentId: country.id, name: 'Maharashtra' });
  const city = opAddNode(ws, ctx, { tree: 'TERRITORY', parentId: state.id, name: 'Pune' });

  const admin = ws.employees.find((e) => e.id === 'emp_1')!;
  const zm = makeEmployee(ws, { fullName: 'Zara Zonal', designation: 'Zonal Manager' });
  const am = makeEmployee(ws, { fullName: 'Arun Area', designation: 'Area Manager' });
  const exec1 = makeEmployee(ws, { fullName: 'Esha Exec', territoryNodeIds: [city.id] });
  const exec2 = makeEmployee(ws, { fullName: 'Eric Exec' });
  const finance = makeEmployee(ws, { fullName: 'Fiona Finance', roleIds: ['role_finance'], workMode: 'OFFICE' });

  opAssign(ws, ctx, { nodeId: zone.id, userId: zm.id, roleId: 'role_t2', isPrimary: true });
  opAssign(ws, ctx, { nodeId: area.id, userId: am.id, roleId: 'role_t3', isPrimary: true });
  opAssign(ws, ctx, { nodeId: route1.id, userId: exec1.id, roleId: 'role_t4', isPrimary: true });
  opAssign(ws, ctx, { nodeId: route2.id, userId: exec2.id, roleId: 'role_t4', isPrimary: true });

  return { ws, tenant, ctx, nodes: { root, zone, area, route1, route2, zone2 }, terr: { country, state, city }, people: { admin, zm, am, exec1, exec2, finance } };
}
