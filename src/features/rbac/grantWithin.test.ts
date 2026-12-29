/**
 * DATA_SCOPE_RULES §4 (beatplan_back 6c7ea96 `grantWithin`): a right is given only inside one's own scope. The table of
 * §4, the role blocks built on it, and the words of the server's refusal.
 */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { platformErrorView } from '@/features/platform/errors';
import { grantOf, grantWithin } from './channel';
import { roleGrantBlock, userManageBlock } from './grants';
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
