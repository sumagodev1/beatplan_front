/**
 * Support access is given to one organization: with another one chosen, nothing of the one before stays, neither its
 * grants and their buttons nor what was typed for it (as M1 of the review of 0809a84).
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { t } from '@/i18n';

const m = vi.hoisted(() => ({ tenants: vi.fn(), grants: vi.fn(), overview: vi.fn(), grant: vi.fn(), revoke: vi.fn() }));
vi.mock('@/features/platform/api', async (o) => ({
  ...(await o<object>()),
  platformApi: { tenants: m.tenants, supportGrants: m.grants, supportOverview: m.overview, grantSupport: m.grant, revokeSupport: m.revoke },
}));
vi.mock('@/features/platform/ui', async (o) => {
  const { Button } = await import('@/components/ui');
  return { ...(await o<object>()), WriteButton: Button, useCanWritePlatform: () => true };
});
// The panel's own button asks platformAuth for the role.
vi.mock('@/auth', async (o) => ({ ...(await o<object>()), platformAuth: { use: (f: (s: object) => unknown) => f({ user: { id: 'sa1', roles: ['SUPER_ADMIN'] } }) } }));
import SupportPage from './Support';

const pageOf = (rows: object[]) => ({ rows, total: rows.length, page: 1, pageSize: 25, hasMore: false });
const g = (id: string, tenantId: string) => ({
  id, tenantId, platformUserId: 'sa1', platformUserName: `User of ${tenantId}`, grantedBy: 'sa1', scope: 'READ_ONLY', reason: 'Help with setup', ticketRef: null,
  startsAt: '2026-12-31T05:00:00Z', expiresAt: '2099-01-01T00:00:00Z', revokedAt: null, revokedByType: null, revokeReason: null, lastUsedAt: null, active: true, createdAt: '2026-12-31T05:00:00Z',
});
const picker = () => screen.getByLabelText(t('p.pickTenant'));
const show = async (tenant: string) => {
  render(
    <MemoryRouter initialEntries={[`/sa/support?tenant=${tenant}`]}>
      <SupportPage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(within(picker()).getAllByRole('option').length).toBeGreaterThan(1));
};

// Offered once the list of the organization is here.
const openGrant = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: t('sa.support.grant') })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: t('sa.support.grant') }));
};

beforeEach(() => {
  vi.resetAllMocks();
  m.tenants.mockResolvedValue(pageOf([{ id: 't1', name: 'One', code: 'ONE' }, { id: 't2', name: 'Two', code: 'TWO' }]));
  m.overview.mockImplementation(() => new Promise(() => undefined));
  m.grants.mockImplementation(async (id: string) => pageOf(id === 't1' ? [g('g1', 't1')] : []));
});

it('another organization loads: the grant of the one before and its button are gone', async () => {
  await show('t1');
  await screen.findByText('User of t1');
  let come: () => void = () => undefined;
  m.grants.mockImplementation(() => new Promise((r) => (come = () => r(pageOf([g('g2', 't2')])))));
  fireEvent.change(picker(), { target: { value: 't2' } });
  await waitFor(() => expect(m.grants).toHaveBeenLastCalledWith('t2', 1));
  expect(screen.queryByText('User of t1')).toBeNull();
  expect(screen.queryByRole('button', { name: t('sa.support.revokeFor', { name: 'User of t1' }) })).toBeNull();
  await act(async () => come());
  fireEvent.click(await screen.findByRole('button', { name: t('sa.support.revokeFor', { name: 'User of t2' }) }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(new RegExp(t('p.reason'))), { target: { value: 'No longer needed' } });
  fireEvent.click(within(dialog).getByRole('button', { name: t('sa.support.revoke') }));
  await waitFor(() => expect(m.revoke.mock.calls).toEqual([['t2', 'g2', 'No longer needed']]));
});

it('what was typed for one organization is not sent for the next one', async () => {
  m.grants.mockResolvedValue(pageOf([]));
  m.grant.mockResolvedValue(g('g9', 't2'));
  await show('t1');
  await openGrant();
  let dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(new RegExp(t('sa.support.ticketRef'))), { target: { value: 'ONE-17' } });
  fireEvent.change(picker(), { target: { value: 't2' } });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(m.grants).toHaveBeenLastCalledWith('t2', 1));
  await openGrant();
  dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(new RegExp(t('p.reason'))), { target: { value: 'Help with the import' } });
  fireEvent.click(within(dialog).getByRole('button', { name: t('sa.support.grant') }));
  await waitFor(() => expect(m.grant.mock.calls).toEqual([['t2', { durationMinutes: 60, reason: 'Help with the import', ticketRef: undefined }]]));
});
