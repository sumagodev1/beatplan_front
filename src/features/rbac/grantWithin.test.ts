/**
 * DATA_SCOPE_RULES §4 (beatplan_back 6c7ea96 `grantWithin`): a right is given only inside one's own scope. The table of
 * §4, the role blocks built on it, and the words of the server's refusal.
 */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { platformErrorView } from '@/features/platform/errors';
import { grantOf, grantWithin, intersectGrants } from './channel';
import { roleGrantBlock, scopeLoss, userManageBlock } from './grants';
import { grantBlockText } from './UserAccess';

const g = grantOf;
describe('grantWithin (§4 table)', () => {
  it.each([
    ['OWN', 'OWN', true],
    ['OWN', 'REPORTING_SUBTREE', true],
    ['OWN', 'TERRITORY_SUBTREE', true],
    ['REPORTING_SUBTREE', 'OWN', false],
    ['REPORTING_SUBTREE', 'REPORTING_SUBTREE', true],
    ['REPORTING_SUBTREE', 'TERRITORY_SUBTREE', false],
    ['TERRITORY_SUBTREE', 'REPORTING_SUBTREE', false],
    ['TERRITORY_SUBTREE', 'TERRITORY_SUBTREE', true],
    ['ORG', 'TERRITORY_SUBTREE', false],
    ['ORG', 'ORG', true],
    ['TERRITORY_SUBTREE', 'ORG', true],
    ['REPORTING_SUBTREE', 'ORG', true],
  ])('%s inside %s: %s', (wanted, own, inside) => expect(grantWithin(g(wanted, null), g(own, null))).toBe(inside));
  it('depth: the same or a smaller depth of one kind; unlimited is not inside a limited one', () => {
    expect(grantWithin(g('REPORTING_SUBTREE', 2), g('REPORTING_SUBTREE', 3))).toBe(true);
    expect(grantWithin(g('REPORTING_SUBTREE', 3), g('REPORTING_SUBTREE', 3))).toBe(true);
    expect(grantWithin(g('REPORTING_SUBTREE', 4), g('REPORTING_SUBTREE', 3))).toBe(false);
    expect(grantWithin(g('REPORTING_SUBTREE', null), g('REPORTING_SUBTREE', 3))).toBe(false);
    expect(grantWithin(g('TERRITORY_SUBTREE', 1), g('REPORTING_SUBTREE', null))).toBe(false);
  });
  it('unknown scopes are not inside (an older or newer server)', () => {
    expect(grantWithin(g('TEAM', null), g('REPORTING_SUBTREE', null))).toBe(false);
    expect(grantWithin(g('TEAM', null), g('ORG', null))).toBe(true);
  });
});

describe('giving roles', () => {
  const actor = { userId: 'me', permissions: ['employee.record.view'], dataScope: 'TERRITORY_SUBTREE', scopes: { 'employee.record.view': g('TERRITORY_SUBTREE', null) } };
  it('somebody with a territory cannot give the reporting line, and is told why in words', () => {
    const b = roleGrantBlock(actor, { permissionKeys: ['employee.record.view'], dataScope: 'REPORTING_SUBTREE' });
    expect(b).toEqual({
      reason: 'SCOPE_ESCALATION',
      dataScope: 'REPORTING_SUBTREE',
      scopeMaxDepth: null,
      scopedPermission: 'employee.record.view',
      ownDataScope: 'TERRITORY_SUBTREE',
      ownScopeMaxDepth: null,
    });
    expect(grantBlockText(b!, 'role')).toMatch(/^You cannot give this role: for “.+” it sees Reporting team, you see Territory, and the one does not contain the other\.$/);
    expect(roleGrantBlock(actor, { permissionKeys: ['employee.record.view'], dataScope: 'OWN' })).toBeNull();
    expect(roleGrantBlock(actor, { permissionKeys: ['employee.record.view'], dataScope: 'TERRITORY_SUBTREE', scopeMaxDepth: 2 })).toBeNull();
  });
  it('a person of the reporting line cannot be changed by somebody with a territory', () => {
    const b = userManageBlock(actor, { id: 'x', permissions: ['employee.record.view'], dataScope: 'REPORTING_SUBTREE', scopesByPermission: { 'employee.record.view': g('REPORTING_SUBTREE', 1) } });
    expect(b).toMatchObject({ reason: 'SCOPE_ESCALATION', ownDataScope: 'TERRITORY_SUBTREE' });
    expect(grantBlockText(b!, 'user')).toMatch(/does not contain the other, so you cannot change them\.$/);
  });
  it('the server refusal with ownDataScope is said the same way; without it as before', () => {
    const v = platformErrorView(
      new ApiError({
        code: 'FORBIDDEN',
        message: 'x',
        status: 403,
        details: { reason: 'SCOPE_ESCALATION', scopedPermission: 'employee.record.view', dataScope: 'REPORTING_SUBTREE', scopeMaxDepth: 2, ownDataScope: 'TERRITORY_SUBTREE', ownScopeMaxDepth: null },
      }),
    );
    expect(v.message).toBe(
      'You can only give roles and change people inside what you see. This one sees Reporting team, 2 levels down; you see Territory, and the one does not contain the other. Ask an admin who can manage roles.',
    );
    const old = platformErrorView(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { reason: 'SCOPE_ESCALATION', dataScope: 'ORG' } }));
    expect(old.message).toMatch(/This one sees: Whole organization/);
  });
});

describe('what a person loses when their roles change (warned before saving)', () => {
  it('reporting line → territory loses the reporting line, although the territory sorts after it', () => {
    expect(scopeLoss([g('REPORTING_SUBTREE', null)], [g('TERRITORY_SUBTREE', null)])).toEqual({ from: g('REPORTING_SUBTREE', null), to: g('TERRITORY_SUBTREE', null) });
  });
  it('a smaller depth loses the levels below it; a larger one or ORG loses nothing', () => {
    expect(scopeLoss([g('REPORTING_SUBTREE', 3)], [g('REPORTING_SUBTREE', 1)])).toMatchObject({ to: g('REPORTING_SUBTREE', 1) });
    expect(scopeLoss([g('REPORTING_SUBTREE', 1)], [g('REPORTING_SUBTREE', 3)])).toBeNull();
    expect(scopeLoss([g('REPORTING_SUBTREE', null), g('TERRITORY_SUBTREE', null)], [g('ORG', null)])).toBeNull();
  });
  it('two kinds before and one after: the other kind is lost', () => {
    expect(scopeLoss([g('REPORTING_SUBTREE', null), g('TERRITORY_SUBTREE', null)], [g('TERRITORY_SUBTREE', null), g('OWN', null)])).not.toBeNull();
    expect(scopeLoss([g('REPORTING_SUBTREE', null), g('TERRITORY_SUBTREE', null)], [g('TERRITORY_SUBTREE', null), g('REPORTING_SUBTREE', 2)])).not.toBeNull();
  });
  it('no roles left = only their own records', () => {
    expect(scopeLoss([g('OWN', null)], [])).toBeNull();
    expect(scopeLoss([g('TERRITORY_SUBTREE', 2)], [])).toEqual({ from: g('TERRITORY_SUBTREE', 2), to: g('OWN', null) });
  });
});

describe('the same answer as the server for every pair of scopes and depths', () => {
  // beatplan_back 6c7ea96 src/rbac/scope.ts, written out: ORG holds all, OWN is inside all, otherwise same kind and no deeper.
  const BREADTH: Record<string, number> = { OWN: 0, REPORTING_SUBTREE: 1, TERRITORY_SUBTREE: 2, ORG: 3 };
  const depth = (x: { maxDepth: number | null }) => x.maxDepth ?? Number.POSITIVE_INFINITY;
  const server = (w: ScopeGrantT, o: ScopeGrantT) =>
    o.dataScope === 'ORG' || w.dataScope === 'OWN' || (w.dataScope === o.dataScope && !(BREADTH[w.dataScope] - BREADTH[o.dataScope] > 0 || depth(w) > depth(o)));
  type ScopeGrantT = ReturnType<typeof g>;
  const scopes = Object.keys(BREADTH);
  const depths = [null, 1, 2, 5];
  it('256 pairs', () => {
    let n = 0;
    for (const a of scopes)
      for (const da of depths)
        for (const b of scopes)
          for (const db of depths) {
            expect([a, da, b, db, grantWithin(g(a, da), g(b, db))]).toEqual([a, da, b, db, server(g(a, da), g(b, db))]);
            n++;
          }
    expect(n).toBe(256);
  });
});

describe('an action that needs several rights: a record must be inside every grant (server intersectGrants)', () => {
  it('the reporting line and the territory both stay; ORG drops out next to them', () => {
    expect(intersectGrants([g('REPORTING_SUBTREE', null), g('TERRITORY_SUBTREE', 2), g('ORG', null)])).toEqual([g('REPORTING_SUBTREE', null), g('TERRITORY_SUBTREE', 2)]);
  });
  it('of one kind the smaller depth; OWN alone answers; nothing = OWN', () => {
    expect(intersectGrants([g('REPORTING_SUBTREE', null), g('REPORTING_SUBTREE', 1)])).toEqual([g('REPORTING_SUBTREE', 1)]);
    expect(intersectGrants([g('TERRITORY_SUBTREE', null), g('OWN', null)])).toEqual([g('OWN', null)]);
    expect(intersectGrants([g('ORG', null), g('ORG', null)])).toEqual([g('ORG', null)]);
    expect(intersectGrants([])).toEqual([g('OWN', null)]);
  });
});
