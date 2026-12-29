/**
 * Who may give which role to whom (PHASE4_CONTRACT "Phase 4 review changes" + "audit close-out", server
 * AdminUsersService). Holders of `role.record.manage` are not limited here (only by the last-role-manager guard).
 * Everybody else:
 *  - may give only roles whose permissions they hold themselves (403 details.permission) and whose scope — per
 *    permission, with its depth limit (CR-006) — is inside their own scope for that permission (`grantWithin`) (403
 *    details.reason SCOPE_ESCALATION, details.scopedPermission);
 *  - may change only users whose permissions are a subset of theirs and whose scope per permission is inside theirs;
 *  - may never change their own roles (403 details.reason OWN_ROLES).
 * The screens use these rules to disable what the server always refuses; the server stays the authority.
 */
import { OWN_GRANT, broadestGrant, grantOf, grantWithin, type ScopeGrant } from './channel';

export const ROLE_MANAGE = 'role.record.manage';

export interface Actor {
  userId: string;
  permissions: ReadonlySet<string> | readonly string[];
  /** Broadest scope (display; the fallback when the server sends no per-permission scopes). */
  dataScope: string;
  /** CR-006: the scope of each held permission (`scopesByPermission`). */
  scopes?: Readonly<Record<string, ScopeGrant>>;
}

export type GrantBlock =
  | { reason: 'PERMISSION'; permission: string }
  | { reason: 'SCOPE_ESCALATION'; dataScope: string; scopeMaxDepth?: number | null; scopedPermission?: string; ownDataScope?: string; ownScopeMaxDepth?: number | null }
  | { reason: 'OWN_ROLES' };

const holds = (a: Actor, k: string) => (a.permissions instanceof Set ? a.permissions.has(k) : (a.permissions as readonly string[]).includes(k));

export function managesRoles(a: Actor): boolean {
  return holds(a, ROLE_MANAGE);
}

/** The actor's scope for one permission: per permission when known, else the broadest scope. */
function actorGrant(a: Actor, key: string): ScopeGrant {
  if (a.scopes) return a.scopes[key] ?? OWN_GRANT;
  return grantOf(a.dataScope, null);
}

function escalation(actor: Actor, keys: readonly string[], wanted: (k: string) => ScopeGrant): GrantBlock | null {
  for (const k of [...keys].sort()) {
    const w = wanted(k);
    const own = actorGrant(actor, k);
    // DATA_SCOPE_RULES §4: inside the own scope, not "no broader" — a territory never gives the reporting line
    if (!grantWithin(w, own))
      return { reason: 'SCOPE_ESCALATION', dataScope: w.dataScope, scopeMaxDepth: w.maxDepth, scopedPermission: k, ownDataScope: own.dataScope, ownScopeMaxDepth: own.maxDepth };
  }
  return null;
}

/** Why `actor` cannot give `role` (null = allowed). */
export function roleGrantBlock(actor: Actor, role: { permissionKeys: readonly string[]; dataScope: string; scopeMaxDepth?: number | null }): GrantBlock | null {
  if (managesRoles(actor)) return null;
  const lacking = role.permissionKeys.find((k) => !holds(actor, k));
  if (lacking) return { reason: 'PERMISSION', permission: lacking };
  const g = grantOf(role.dataScope, role.scopeMaxDepth);
  return escalation(actor, role.permissionKeys, () => g);
}

/** Why `actor` cannot change the user `target` (`roles`: a role change, refused on oneself). */
export function userManageBlock(
  actor: Actor,
  target: { id: string; permissions?: readonly string[]; dataScope: string; scopesByPermission?: Readonly<Record<string, ScopeGrant>> | null },
  opts: { roles?: boolean } = {},
): GrantBlock | null {
  if (managesRoles(actor)) return null;
  if (target.id === actor.userId) return opts.roles ? { reason: 'OWN_ROLES' } : null;
  const keys = [...(target.permissions ?? [])].sort();
  const lacking = keys.find((k) => !holds(actor, k));
  if (lacking) return { reason: 'PERMISSION', permission: lacking };
  const per = target.scopesByPermission;
  // Without per-permission scopes (older server) the target's broadest scope stands for every permission.
  return escalation(actor, keys, (k) => (per ? (per[k] ?? OWN_GRANT) : grantOf(target.dataScope, null)));
}

/**
 * What a person stops seeing when their roles change (DATA_SCOPE_RULES §4): nothing when every scope they had is inside
 * one of the new ones; otherwise the broadest before and after, for the warning. Reporting line → territory loses the
 * reporting line (different groups of people); a smaller depth loses the levels below it. No roles left = OWN.
 */
export function scopeLoss(before: readonly ScopeGrant[], after: readonly ScopeGrant[]): { from: ScopeGrant; to: ScopeGrant } | null {
  const next = after.length ? after : [OWN_GRANT];
  if (before.every((g) => next.some((n) => grantWithin(g, n)))) return null;
  return { from: broadestGrant(before) ?? OWN_GRANT, to: broadestGrant(next) ?? OWN_GRANT };
}
