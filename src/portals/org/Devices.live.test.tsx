/**
 * The devices page in live mode (review of eeab479, item 1): the device limit is the organization's, read from the
 * server, never the sample workspace's default. The server's answers here differ from the sample data on purpose.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { rbacApi } from '@/features/rbac/api';
import { orgAdminApi } from '@/features/platform/api';
import { securityApi } from '@/features/security/api';
import { enterLiveMode, leaveLiveMode } from '@/test/liveMode';
import DevicesPage from './Devices';

const policy = (max: number) => ({
  policy: { device: { maxDevicesPerUser: max } },
  effective: { device: { maxDevicesPerUser: max } },
  sources: { 'device.maxDevicesPerUser': 'ORG' },
  fields: [],
  version: 4,
});
const entitlements = (limit: number | null) => ({
  tenantId: 't',
  planKey: 'growth',
  subscriptionStatus: 'ACTIVE',
  subscriptionActive: true,
  entitlementVersion: 1,
  modules: [],
  items: [{ key: 'max_devices_per_user', kind: 'LIMIT', enabled: true, limit, used: null, source: 'PLAN' }],
  overrides: [],
  levelQuotas: [],
  usage: { activeUsers: 1, totalUsers: 1, hierarchyDepthUsed: 1, maxDevicesOfOneUser: 1, storageGb: 0 },
});

beforeEach(() => {
  enterLiveMode(['device.record.view', 'org.profile.view']);
  vi.spyOn(securityApi, 'devices').mockResolvedValue({ rows: [], page: 1, hasMore: false, total: 0 } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  leaveLiveMode();
});

const card = async () => within((await screen.findByText('Device-binding policy')).closest('section, div[class*="rounded"]') as HTMLElement);

describe('devices page, live mode', () => {
  it('shows the organization setting and the plan limit from the server (sample default would be 1)', async () => {
    vi.spyOn(rbacApi, 'orgPolicy').mockResolvedValue(policy(4) as never);
    vi.spyOn(orgAdminApi, 'entitlements').mockResolvedValue(entitlements(3) as never);
    render(
      <MemoryRouter>
        <DevicesPage />
      </MemoryRouter>,
    );
    const c = await card();
    expect(await c.findByTestId('devices-policy-org')).toHaveProperty('textContent', '4');
    expect(c.getByTestId('devices-policy-plan').textContent).toBe('3');
  });
  it('without the right to read the policy the value is not shown at all', async () => {
    vi.spyOn(rbacApi, 'orgPolicy').mockRejectedValue(new ApiError({ status: 403, code: 'FORBIDDEN', message: 'no' }));
    vi.spyOn(orgAdminApi, 'entitlements').mockRejectedValue(new ApiError({ status: 403, code: 'FORBIDDEN', message: 'no' }));
    render(
      <MemoryRouter>
        <DevicesPage />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Devices' });
    expect(screen.queryByTestId('devices-policy-org')).toBeNull();
    expect(screen.queryByText(/Devices per/)).toBeNull();
  });
  it('a plan limit that cannot be loaded says so instead of "the smaller of the two applies", and can be loaded again', async () => {
    vi.spyOn(rbacApi, 'orgPolicy').mockResolvedValue(policy(4) as never);
    const ent = vi
      .spyOn(orgAdminApi, 'entitlements')
      .mockRejectedValueOnce(new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'x' }))
      .mockResolvedValue(entitlements(2) as never);
    render(
      <MemoryRouter>
        <DevicesPage />
      </MemoryRouter>,
    );
    const c = await card();
    expect(await c.findByTestId('devices-policy-plan-error')).toBeTruthy();
    expect(c.queryByText(/The smaller of the two applies/)).toBeNull();
    fireEvent.click(c.getByRole('button', { name: /try again/i }));
    expect((await c.findByTestId('devices-policy-plan')).textContent).toBe('2');
    expect(c.getByText(/The smaller of the two applies/)).toBeTruthy();
    expect(ent).toHaveBeenCalledTimes(2);
  });
  it('a plan without a device limit item: no "smaller of the two"', async () => {
    vi.spyOn(rbacApi, 'orgPolicy').mockResolvedValue(policy(4) as never);
    vi.spyOn(orgAdminApi, 'entitlements').mockResolvedValue({ ...entitlements(2), items: [] } as never);
    render(
      <MemoryRouter>
        <DevicesPage />
      </MemoryRouter>,
    );
    const c = await card();
    await c.findByTestId('devices-policy-org');
    await c.findByText(/A role or a single person can have a setting of its own/);
    expect(c.queryByText(/The smaller of the two applies/)).toBeNull();
  });
});
