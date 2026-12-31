/**
 * The bell goes from one organization to the next without leaving the page (review T1): nothing of the one before may
 * stand beside the name of the new one, least of all a button that sends its plan or cycle.
 */
import { useEffect } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { t } from '@/i18n';

const api = vi.hoisted(() => ({ tenant: vi.fn(), subscription: vi.fn(), subscriptionHistory: vi.fn(), renew: vi.fn(), supportGrants: vi.fn(), grantSupport: vi.fn() }));
vi.mock('@/features/platform/api', async (o) => ({ ...(await o<object>()), platformApi: new Proxy(api as Record<string, unknown>, { get: (x, k: string) => x[k] ?? (async () => []) }) }));
vi.mock('@/features/platform/ui', async (o) => {
  const { Button } = await import('@/components/ui');
  return { ...(await o<object>()), useCanWritePlatform: () => true, WriteButton: Button };
});
import TenantDetailPage from './TenantDetail';
import { SupportPanel } from '@/features/platform/tenant/Support';

const org = (id: string) => ({ id, name: `Org ${id}`, code: id, industry: null, timezone: 'Asia/Kolkata', status: 'ACTIVE', configVersion: 1, maxHierarchyLevels: 5, subscription: null });
const subscription = (plan: string) => ({
  current: {
    planKey: plan, planName: `Plan ${plan}`, billingCycle: 'YEARLY', status: 'ACTIVE', startDate: '2026-01-01', endDate: '2026-12-31', daysToExpiry: 0,
    trialEndsOn: null, levelsBand: 1, paymentStatus: 'PAID', autoRenew: false, scheduledChange: null, currency: 'INR', priceAmount: null,
  },
  addons: [],
  reminderDays: [],
  nextReminderOn: null,
});
const paged = (rows: unknown[]) => ({ rows, page: 1, pageSize: 25, total: rows.length, hasMore: false });
let go: (to: string) => void = () => undefined;
const remember = (nav: ReturnType<typeof useNavigate>) => {
  go = (to) => void nav(to);
};
const Nav = () => {
  const nav = useNavigate();
  useEffect(() => remember(nav), [nav]);
  return null;
};
const show = async () => {
  render(
    <MemoryRouter initialEntries={['/sa/tenants/A?tab=subscription']}>
      <Nav />
      <Routes>
        <Route path="/sa/tenants/:tenantId" element={<TenantDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByTestId('sub-plan')).toHaveTextContent('Plan OF-A');
};

beforeEach(() => {
  vi.resetAllMocks();
  api.tenant.mockImplementation(async (id: string) => org(id));
  api.subscription.mockImplementation(async (id: string) => subscription(`OF-${id}`));
  api.subscriptionHistory.mockResolvedValue(paged([]));
});

it('the next organization, whose subscription fails: its name, the error, no plan and no button of the one before', async () => {
  await show();
  api.subscription.mockRejectedValue(new Error('no'));
  act(() => go('/sa/tenants/B?tab=subscription'));
  expect(screen.queryByRole('heading', { name: 'Org A' })).toBeNull();
  await screen.findByRole('heading', { name: 'Org B' });
  await screen.findByTestId('error-state');
  expect(screen.queryByTestId('sub-plan')).toBeNull();
  expect(screen.queryByRole('button', { name: t('sa.sub.renew') })).toBeNull();
});

it('the next organization itself cannot be loaded: nothing of the one before', async () => {
  await show();
  api.tenant.mockRejectedValue(new Error('no'));
  act(() => go('/sa/tenants/B?tab=subscription'));
  await screen.findByTestId('error-state');
  expect(screen.queryByRole('heading', { name: 'Org A' })).toBeNull();
  expect(screen.queryByTestId('sub-plan')).toBeNull();
});

it('an open dialog of one organization closes with it', async () => {
  await show();
  fireEvent.click(screen.getByRole('button', { name: t('sa.sub.renew') }));
  await screen.findByRole('dialog');
  act(() => go('/sa/tenants/B?tab=subscription'));
  await waitFor(() => expect(screen.getByTestId('sub-plan')).toHaveTextContent('Plan OF-B'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('support access is not offered while the list loads, also right after it was granted (review T2)', async () => {
  api.supportGrants.mockResolvedValue(paged([]));
  api.grantSupport.mockResolvedValue({ expiresAt: '2027-01-01T10:00:00Z' });
  render(
    <MemoryRouter>
      <SupportPanel tenantId="A" />
    </MemoryRouter>,
  );
  const grant = () => screen.getAllByRole('button', { name: t('sa.support.grant') })[0]!;
  expect(grant()).toBeDisabled();
  await waitFor(() => expect(grant()).toBeEnabled());
  fireEvent.click(grant());
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(dialog.querySelector('textarea')!, { target: { value: 'Looking at a sync problem' } });
  api.supportGrants.mockImplementation(() => new Promise(() => undefined));
  fireEvent.click(within(dialog).getByRole('button', { name: t('sa.support.grant') }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.grantSupport).toHaveBeenCalledTimes(1);
  expect(grant()).toBeDisabled();
});
