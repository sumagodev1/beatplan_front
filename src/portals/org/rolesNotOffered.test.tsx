/**
 * Creating a person: roles the caller may not give are not offered, and the dialog says how many and why — apart for a
 * scope outside the caller's own (DATA_SCOPE_RULES §4) and for rights the caller does not hold.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { orgAdminApi } from '@/features/platform/api';
import { rbacApi } from '@/features/rbac/api';
import { invalidateRbacCache } from '@/features/rbac/hooks';
import { useServerAuthz } from '@/store/serverMe';
import { enterLiveMode, leaveLiveMode } from '@/test/liveMode';
import OrgUsersPage from './Users';

const PERMS = ['employee.record.view', 'employee.record.create', 'role.record.view'];
const VIEW = ['employee.record.view'];
const ROLES = [
  { key: 'FIELD', name: 'Field rep', dataScope: 'OWN', keys: VIEW },
  { key: 'AREA', name: 'Area lead', dataScope: 'TERRITORY_SUBTREE', keys: VIEW },
  { key: 'TEAM', name: 'Team lead', dataScope: 'REPORTING_SUBTREE', keys: VIEW },
  { key: 'AUDIT', name: 'Auditor', dataScope: 'OWN', keys: [...VIEW, 'audit.log.view'] },
];

/** The caller sees people down their reporting line (per-permission scopes from /auth/me). */
function signIn(scope: string) {
  const me = enterLiveMode(PERMS);
  useServerAuthz.setState({
    authz: {
      userId: me.user.id,
      permissions: PERMS,
      dataScope: scope,
      scopes: Object.fromEntries(PERMS.map((k) => [k, { dataScope: scope, maxDepth: null }])),
      channels: ['WEB'],
      authzVersion: 1,
    },
  });
}

beforeEach(() => {
  invalidateRbacCache();
  vi.spyOn(orgAdminApi, 'users').mockResolvedValue({ rows: [], page: 1, hasMore: false, total: 0 } as never);
  vi.spyOn(orgAdminApi, 'entitlements').mockResolvedValue({ items: [] } as never);
  vi.spyOn(orgAdminApi, 'roles').mockResolvedValue(ROLES.map((r, i) => ({ id: `r${i}`, key: r.key, name: r.name, status: 'ACTIVE' })) as never);
  vi.spyOn(rbacApi, 'roles').mockResolvedValue(
    ROLES.map((r, i) => ({ id: `r${i}`, key: r.key, name: r.name, status: 'ACTIVE', dataScope: r.dataScope, scopeMaxDepth: null, calculatedChannel: 'WEB', confirmedChannel: 'WEB' })) as never,
  );
  vi.spyOn(rbacApi, 'matrix').mockResolvedValue({
    permissions: [...VIEW, 'audit.log.view'],
    roles: ROLES.map((r, i) => ({ id: `r${i}`, key: r.key, name: r.name, status: 'ACTIVE', permissionKeys: r.keys })),
  } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  invalidateRbacCache();
  leaveLiveMode();
});

const openDialog = async () => {
  render(
    <MemoryRouter>
      <OrgUsersPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Add user' }));
  return screen.findByRole('dialog');
};

describe('creating a person: roles outside the caller’s scope', () => {
  it('offers only the roles inside the caller’s scope and says how many are not offered and why', async () => {
    signIn('REPORTING_SUBTREE');
    await openDialog();
    expect((await screen.findByTestId('roles-not-offered')).textContent).toBe('1 role is not offered: it would let the person see people or records outside what you see.');
    fireEvent.click(screen.getByText('Choose roles'));
    expect(screen.getByText('Field rep')).toBeTruthy();
    expect(screen.getByText('Team lead')).toBeTruthy();
    expect(screen.queryByText('Area lead')).toBeNull();
    expect(screen.queryByText('Auditor')).toBeNull();
    expect(screen.getByTestId('roles-not-offered-right').textContent).toBe('1 role is not offered: it has rights you do not hold yourself.');
  });

  it('counts every role left out (plural)', async () => {
    signIn('OWN');
    await openDialog();
    expect((await screen.findByTestId('roles-not-offered')).textContent).toMatch(/^2 roles are not offered/);
  });

  it('a role refused only for a right is not counted as a scope refusal', async () => {
    signIn('ORG');
    await openDialog();
    expect((await screen.findByTestId('roles-not-offered-right')).textContent).toMatch(/^1 role is not offered: it has rights/);
    expect(screen.queryByTestId('roles-not-offered')).toBeNull();
  });

  it('says nothing when every role is offered', async () => {
    signIn('ORG');
    vi.mocked(rbacApi.matrix).mockResolvedValue({
      permissions: VIEW,
      roles: ROLES.filter((r) => r.key !== 'AUDIT').map((r, i) => ({ id: `r${i}`, key: r.key, name: r.name, status: 'ACTIVE', permissionKeys: r.keys })),
    } as never);
    vi.mocked(orgAdminApi.roles).mockResolvedValue(ROLES.filter((r) => r.key !== 'AUDIT').map((r, i) => ({ id: `r${i}`, key: r.key, name: r.name, status: 'ACTIVE' })) as never);
    await openDialog();
    await screen.findByText('Choose roles');
    expect(screen.queryByTestId('roles-not-offered')).toBeNull();
    expect(screen.queryByTestId('roles-not-offered-right')).toBeNull();
  });
});
