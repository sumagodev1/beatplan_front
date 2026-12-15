/**
 * Who may give which role to whom (PHASE4_CONTRACT "Phase 4 review changes", server AdminUsersService). Holders of
 * `role.record.manage` are not limited here (only by the last-role-manager guard). Everybody else:
 *  - may give only roles whose permissions they hold themselves (403 details.permission) and whose data scope is not
 *    broader than theirs (403 details.reason SCOPE_ESCALATION);
 *  - may change only users whose permissions are a subset of theirs and whose scope is not broader (same answers);
 *  - may never change their own roles (403 details.reason OWN_ROLES).
 * The screens use these rules to disable what the server always refuses; the server stays the authority.
 */
import { scopeBroader } from './channel';

export const ROLE_MANAGE = 'role.record.manage';

export interface Actor {
  userId: string;
  permissions: ReadonlySet<string> | readonly string[];
  dataScope: string;
}

export type GrantBlock = { reason: 'PERMISSION'; permission: string } | { reason: 'SCOPE_ESCALATION'; dataScope: string } | { reason: 'OWN_ROLES' };

const holds = (a: Actor, k: string) => (a.permissions instanceof Set ? a.permissions.has(k) : (a.permissions as readonly string[]).includes(k));

export function managesRoles(a: Actor): boolean {
  return holds(a, ROLE_MANAGE);
}

/** Why `actor` cannot give `role` (null = allowed). */
export function roleGrantBlock(actor: Actor, role: { permissionKeys: readonly string[]; dataScope: string }): GrantBlock | null {
  if (managesRoles(actor)) return null;
  const lacking = role.permissionKeys.find((k) => !holds(actor, k));
  if (lacking) return { reason: 'PERMISSION', permission: lacking };
  if (scopeBroader(role.dataScope, actor.dataScope)) return { reason: 'SCOPE_ESCALATION', dataScope: role.dataScope };
  return null;
}

/** Why `actor` cannot change the user `target` (`roles`: a role change, refused on oneself). */
export function userManageBlock(actor: Actor, target: { id: string; permissions?: readonly string[]; dataScope: string }, opts: { roles?: boolean } = {}): GrantBlock | null {
  if (managesRoles(actor)) return null;
  if (target.id === actor.userId) return opts.roles ? { reason: 'OWN_ROLES' } : null;
  const lacking = [...(target.permissions ?? [])].sort().find((k) => !holds(actor, k));
  if (lacking) return { reason: 'PERMISSION', permission: lacking };
  if (scopeBroader(target.dataScope, actor.dataScope)) return { reason: 'SCOPE_ESCALATION', dataScope: target.dataScope };
  return null;
}
