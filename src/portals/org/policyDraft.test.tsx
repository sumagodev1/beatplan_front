/** Settings typed for one role or person and not saved never stand in those of the next one (review P1; Back does that). */
import { useEffect, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';

const none = { data: undefined, error: null, loading: false, reload: () => undefined };
const layer = vi.hoisted(() => ({ on: true }));
vi.mock('@/features/rbac/PolicyEditor', () => {
  const Draft = () => {
    const [v, setV] = useState('');
    return <input aria-label="draft" value={v} onChange={(e) => setV(e.target.value)} />;
  };
  return { PolicyEditor: Draft, LayerOffNotice: Draft };
});
vi.mock('@/features/rbac/hooks', async (o) => ({
  ...(await o<object>()),
  useOverrideLayer: () => layer.on,
  useOrgPolicy: () => none,
  useCatalogue: () => none,
  useRoles: () => none,
  useRoleNames: () => new Map(),
  usePolicyFields: () => [],
}));
vi.mock('@/features/rbac/api', async (o) => {
  const base = (id: string) => ({ id, name: `Name ${id}`, status: 'ACTIVE', dataScope: 'ORG', version: 1, permissionKeys: [], permissions: [], roles: [], channels: [] });
  const role = async (id: string) => ({ ...base(id), key: id, calculatedChannel: 'WEB', confirmedChannel: 'WEB', isSystem: false, policyPriority: 0, permissionCount: 0, userCount: 0, updatedAt: '2026-12-31T00:00:00Z' });
  const user = async (id: string) => ({ ...base(id), employeeCode: id, mobile: '', reportsTo: null });
  return { ...(await o<object>()), rbacApi: { role, user, effectivePolicy: () => new Promise(() => undefined), rolePolicy: async () => ({ policy: {}, version: 1 }), userPolicy: async () => ({ policy: {}, version: 1 }) } };
});
const { default: RoleEditorPage } = await import('./RoleEditor');
const { default: UserDetailPage } = await import('./UserDetail');

let go: (to: string) => void = () => undefined;
const remember = (nav: ReturnType<typeof useNavigate>) => {
  go = (to) => void nav(to);
};
const Nav = () => {
  const nav = useNavigate();
  useEffect(() => remember(nav), [nav]);
  return null;
};

it.each([
  ['role', '/org/roles', true],
  ['role, overrides switched off', '/org/roles', false],
  ['person', '/org/users', true],
  ['person, overrides switched off', '/org/users', false],
])('%s', async (_what, base, on) => {
  layer.on = on;
  render(
    <MemoryRouter initialEntries={[`${base}/A?tab=policy`]}>
      <Nav />
      <Routes>
        <Route path="/org/roles/:roleId" element={<RoleEditorPage />} />
        <Route path="/org/users/:userId" element={<UserDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText('draft'), { target: { value: 'for A' } });
  act(() => go(`${base}/B?tab=policy`));
  await screen.findByRole('heading', { level: 1, name: /Name B/ });
  expect(screen.getByLabelText('draft')).toHaveValue('');
});
