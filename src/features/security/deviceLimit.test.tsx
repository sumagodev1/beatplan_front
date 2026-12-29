/** §13.B7a-3: the effective device limit in words (devices list and employee detail). */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DeviceLimitCell, DeviceUseValue, deviceLimitWhy } from './DeviceLimit';

afterEach(cleanup);

describe('device limit', () => {
  it('names the smaller one and where the policy value comes from, never the role', () => {
    expect(deviceLimitWhy({ maxDevices: 2, policyLimit: 3, entitlementLimit: 2, policySource: 'ROLE' })).toBe('The setting of a role allows 3, the plan 2: the smaller one applies.');
    expect(deviceLimitWhy({ maxDevices: 1, policyLimit: 1, entitlementLimit: null, policySource: 'DEFAULT' })).toBe('The platform default allows 1; the plan sets no limit.');
  });
  it('a device row says "Up to n" with the reason; an older server without the limit shows a dash', () => {
    render(<DeviceLimitCell limit={{ maxDevices: 1, policyLimit: 2, entitlementLimit: 1, policySource: 'ORG' }} />);
    expect(screen.getByTestId('device-limit')).toHaveTextContent('Up to 1 device. The organization setting allows 2, the plan 1');
    cleanup();
    render(<DeviceLimitCell limit={undefined} />);
    expect(screen.queryByTestId('device-limit')).toBeNull();
  });
  it('the employee detail says how many are active of how many', () => {
    render(<DeviceUseValue limit={{ maxDevices: 2, policyLimit: 2, entitlementLimit: null, policySource: 'USER', activeDevices: 1 }} />);
    expect(screen.getByTestId('employee-device-limit')).toHaveTextContent('1 of 2 devices active');
    expect(screen.getByTestId('employee-device-limit')).toHaveTextContent('The setting for this person allows 2; the plan sets no limit.');
  });
});
