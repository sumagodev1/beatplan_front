/**
 * §13.B7a-3: a person's effective device limit in words — the number that applies (the smaller of the policy value and
 * the plan's limit) and where it comes from (organization, role, the person, the platform default; the role is never
 * named: seeing a device does not mean seeing the roles).
 */
import { t, tn, type MessageKey } from '@/i18n';
import type { DeviceLimit } from '@/auth/schemas';

/** "The policy (role) allows 3, the plan 2: the smaller one applies." */
export function deviceLimitWhy(l: DeviceLimit): string {
  const source = t(`p11.device.source.${l.policySource}` as MessageKey);
  return l.entitlementLimit === null ? t('p11.device.whyNoPlan', { policy: l.policyLimit, source }) : t('p11.device.why', { policy: l.policyLimit, source, plan: l.entitlementLimit });
}

/** The limit of a device row's person: "Up to 2", with the reason as its title and for screen readers. */
export function DeviceLimitCell({ limit }: { limit: DeviceLimit | null | undefined }) {
  if (!limit) return <span className="text-ink-3">—</span>;
  const why = deviceLimitWhy(limit);
  return (
    <span title={why} data-testid="device-limit">
      <span className="tabular">{tn('p11.device.upTo', limit.maxDevices, { n: limit.maxDevices })}</span>
      <span className="sr-only">. {why}</span>
    </span>
  );
}

/** The employee detail: "1 of 2 active devices" and the reason below. */
export function DeviceUseValue({ limit }: { limit: (DeviceLimit & { activeDevices: number }) | null | undefined }) {
  if (!limit) return <>—</>;
  return (
    <span className="block" data-testid="employee-device-limit">
      <span className="tabular">{tn('p11.device.activeOf', limit.maxDevices, { active: limit.activeDevices, n: limit.maxDevices })}</span>
      <span className="block text-xs text-ink-3">{deviceLimitWhy(limit)}</span>
    </span>
  );
}
