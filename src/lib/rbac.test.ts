import { describe, expect, it } from 'vitest';
import {
  broadestScope,
  dynamicEntityPermissionGroups,
  hasPerm,
  isOrgAdmin,
  orgAdmins,
  permissionsOfRoles,
  scopedCustomerIds,
  scopedEmployeeIds,
  userPermissions,
  userRoleIds,
  userRoles,
  userScope,
} from './rbac';
import { opAssign } from './hierarchy';
import { smallOrg } from '@/test/fixtures';
import type { Customer, Role, Workspace } from '@/types';

function role(ws: Workspace, id: string): Role {
  return ws.roles.find((r) => r.id === id)!;
}

function addCustomer(ws: Workspace, id: string, territoryNodeId: string, ownerUserId?: string): Customer {
  const c = { id, territoryNodeId, ownerUserId, createdBy: 'someone_else', status: 'ACTIVE' } as Customer;
  ws.customers.push(c);
  return c;
}

describe('rbac permission union', () => {
  it('unions directly granted roles with node-assignment roles', () => {
    const { ws, ctx, nodes, people } = smallOrg();
    expect(userRoleIds(ws, people.am.id)).toEqual(['role_t3']);
    // Give Area manager an extra node-wise role and a direct role.
    people.am.roleIds.push('role_mis');
    opAssign(ws, ctx, { nodeId: nodes.zone2.id, userId: people.am.id, roleId: 'role_t2', isPrimary: false });
    expect(userRoleIds(ws, people.am.id).sort()).toEqual(['role_mis', 'role_t2', 'role_t3']);
    const perms = userPermissions(ws, people.am.id);
    for (const r of ['role_mis', 'role_t2', 'role_t3']) for (const p of role(ws, r).permissions) expect(perms.has(p)).toBe(true);
    expect(perms.size).toBe(permissionsOfRoles(userRoles(ws, people.am.id)).size);
  });

  it('ignores inactive roles and closed assignments', () => {
    const { ws, people } = smallOrg();
    role(ws, 'role_t4').isActive = false;
    expect(userRoles(ws, people.exec1.id)).toEqual([]);
    expect(userPermissions(ws, people.exec1.id).size).toBe(0);
    role(ws, 'role_t4').isActive = true;
    for (const a of ws.assignments) if (a.userId === people.exec1.id) a.effectiveTo = '2020-01-01T00:00:00.000Z';
    expect(userRoleIds(ws, people.exec1.id)).toEqual([]);
  });

  it('hasPerm checks the effective set', () => {
    const { ws, people } = smallOrg();
    const someAdminOnly = role(ws, 'role_org_admin').permissions.find((p) => !role(ws, 'role_t4').permissions.includes(p))!;
    expect(hasPerm(ws, people.admin.id, someAdminOnly)).toBe(true);
    expect(hasPerm(ws, people.exec1.id, someAdminOnly)).toBe(false);
    expect(hasPerm(ws, 'unknown', someAdminOnly)).toBe(false);
  });

  it('identifies org admins via the system role', () => {
    const { ws, people } = smallOrg();
    expect(isOrgAdmin(ws, people.admin.id)).toBe(true);
    expect(isOrgAdmin(ws, people.zm.id)).toBe(false);
    expect(orgAdmins(ws).map((e) => e.id)).toEqual([people.admin.id]);
    people.admin.status = 'INACTIVE';
    expect(orgAdmins(ws)).toEqual([]);
  });

  it('lists permission groups for active custom entities only', () => {
    const { ws } = smallOrg();
    const groups = dynamicEntityPermissionGroups(ws);
    const custom = ws.entities.filter((e) => !e.isSystem && e.isActive);
    expect(groups).toHaveLength(custom.length);
    if (custom.length) {
      expect(groups[0].key).toBe(`entity.${custom[0].key}`);
      expect(groups[0].perms.length).toBeGreaterThan(0);
    }
  });
});

describe('rbac data scopes', () => {
  it('picks the broadest scope across roles', () => {
    const { ws, people } = smallOrg();
    const r = (s: Role['dataScope']) => ({ dataScope: s }) as Role;
    expect(broadestScope([])).toBe('OWN');
    expect(broadestScope([r('OWN'), r('TERRITORY_SUBTREE')])).toBe('TERRITORY_SUBTREE');
    expect(broadestScope([r('TERRITORY_SUBTREE'), r('REPORTING_SUBTREE')])).toBe('REPORTING_SUBTREE');
    expect(broadestScope([r('REPORTING_SUBTREE'), r('ORG')])).toBe('ORG');
    expect(userScope(ws, people.exec1.id)).toBe('OWN');
    expect(userScope(ws, people.zm.id)).toBe('REPORTING_SUBTREE');
    expect(userScope(ws, people.admin.id)).toBe('ORG');
  });

  it('ORG scope sees every employee; OWN sees only self', () => {
    const { ws, people } = smallOrg();
    expect(scopedEmployeeIds(ws, people.admin.id).size).toBe(ws.employees.length);
    expect(scopedEmployeeIds(ws, people.exec1.id)).toEqual(new Set([people.exec1.id]));
  });

  it('REPORTING_SUBTREE scope sees self plus everyone below (forward traversal)', () => {
    const { ws, people } = smallOrg();
    expect(scopedEmployeeIds(ws, people.am.id)).toEqual(new Set([people.am.id, people.exec1.id, people.exec2.id]));
    expect(scopedEmployeeIds(ws, people.zm.id)).toEqual(new Set([people.zm.id, people.am.id, people.exec1.id, people.exec2.id]));
  });

  it('TERRITORY_SUBTREE scope sees people whose territory is inside the user territory subtree', () => {
    const { ws, ctx, terr, people } = smallOrg();
    // Distributor coordinator (TERRITORY_SUBTREE) assigned at the state level.
    opAssign(ws, ctx, { nodeId: terr.state.id, userId: people.finance.id, roleId: 'role_t5', isPrimary: false });
    people.finance.roleIds = [];
    expect(scopedEmployeeIds(ws, people.finance.id)).toEqual(new Set([people.finance.id, people.exec1.id]));
  });

  it('scopes customers by ownership, territory and reporting subtree', () => {
    const { ws, ctx, terr, nodes, people } = smallOrg();
    addCustomer(ws, 'c_own', terr.country.id, people.exec1.id);
    addCustomer(ws, 'c_city', terr.city.id);
    addCustomer(ws, 'c_team', terr.country.id, people.exec2.id);
    addCustomer(ws, 'c_other', terr.country.id);
    const created = addCustomer(ws, 'c_created', terr.country.id);
    created.createdBy = people.exec2.id;

    // exec1: OWN scope, but territory = Pune city.
    expect(scopedCustomerIds(ws, people.exec1.id)).toEqual(new Set(['c_own', 'c_city']));
    // exec2: owner of c_team, creator of c_created.
    expect(scopedCustomerIds(ws, people.exec2.id)).toEqual(new Set(['c_team', 'c_created']));
    // Area manager sees the team's owned customers and the team's territory.
    expect(scopedCustomerIds(ws, people.am.id)).toEqual(new Set(['c_own', 'c_city', 'c_team']));
    // Org admin sees everything.
    expect(scopedCustomerIds(ws, people.admin.id).size).toBe(5);
    // Territory coordinator at state level sees the city customer via the subtree.
    opAssign(ws, ctx, { nodeId: terr.state.id, userId: people.finance.id, roleId: 'role_t5', isPrimary: false });
    people.finance.roleIds = [];
    expect(scopedCustomerIds(ws, people.finance.id)).toEqual(new Set(['c_city']));
    expect(nodes.root).toBeDefined();
  });
});
