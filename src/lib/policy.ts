/**
 * Cascading policy inheritance (PRD §4.1): Org Default → Role Override → Employee Override.
 * The Effective Policy Viewer shows the resolved value and where it came from.
 */
import { current, isDraft } from 'immer';
import type { PolicyOverride, PolicySettings, Workspace } from '@/types';
import { userRoles } from './rbac';

export const DEFAULT_POLICIES: PolicySettings = {
  gps: { mode: 'PERIODIC', periodicMinutes: 15, liveSeconds: 60, workWindowOnly: true, mockLocationAction: 'FLAG' },
  attendance: {
    selfieRequired: true,
    geofenceRequired: true,
    geofenceAnchor: 'FIRST_CUSTOMER',
    geofenceRadiusM: 300,
    offlineAllowed: false,
    autoCheckoutTime: '22:00',
    lateGraceMin: 15,
    halfDayMinHours: 4,
    fullDayMinHours: 8,
    correctionWindowDays: 7,
  },
  visit: {
    radiusM: 200,
    outOfRadiusAction: 'FLAG',
    allowUnplanned: true,
    unplannedNeedsApproval: false,
    minDurationMin: 5,
    photoRequired: true,
    signatureRequired: false,
    customerOtp: false,
  },
  beat: { approvalRequired: true, lockTime: '18:00', lockDaysBefore: 1, allowAdhoc: true, maxStopsPerDay: 12 },
  device: { maxDevicesPerUser: 1, bindingRequired: true, biometricUnlock: true },
  customer: { onboardingNeedsVerification: true, duplicateRadiusM: 200, fuzzyNameMatch: true },
  notification: { quietHoursStart: '21:00', quietHoursEnd: '07:00', dailyDigestEmail: true },
};

export interface PolicyFieldMeta {
  path: string;
  section: keyof PolicySettings;
  label: string;
  kind: 'bool' | 'number' | 'select' | 'time';
  options?: string[];
  unit?: string;
  min?: number;
  max?: number;
  hint?: string;
}

export const POLICY_SECTIONS: Record<keyof PolicySettings, string> = {
  gps: 'GPS tracking',
  attendance: 'Attendance',
  visit: 'Visits',
  beat: 'Beat plans',
  device: 'Devices',
  customer: 'Customer onboarding',
  notification: 'Notifications',
};

export const POLICY_FIELDS: PolicyFieldMeta[] = [
  { path: 'gps.mode', section: 'gps', label: 'Tracking mode', kind: 'select', options: ['DISABLED', 'CHECKIN_ONLY', 'PERIODIC', 'LIVE', 'GEOFENCE'] },
  { path: 'gps.periodicMinutes', section: 'gps', label: 'Periodic interval', kind: 'number', unit: 'min', min: 5, max: 60 },
  { path: 'gps.liveSeconds', section: 'gps', label: 'Live interval', kind: 'number', unit: 'sec', min: 30, max: 300 },
  { path: 'gps.workWindowOnly', section: 'gps', label: 'Track only inside work window', kind: 'bool', hint: 'Tracking stops immediately at check-out' },
  { path: 'gps.mockLocationAction', section: 'gps', label: 'Mock location detected', kind: 'select', options: ['BLOCK', 'FLAG'] },
  { path: 'attendance.selfieRequired', section: 'attendance', label: 'Selfie at check-in', kind: 'bool' },
  { path: 'attendance.geofenceRequired', section: 'attendance', label: 'Geofence check', kind: 'bool' },
  { path: 'attendance.geofenceAnchor', section: 'attendance', label: 'Geofence anchor', kind: 'select', options: ['OFFICE', 'FIRST_CUSTOMER'] },
  { path: 'attendance.geofenceRadiusM', section: 'attendance', label: 'Geofence radius', kind: 'number', unit: 'm', min: 50, max: 5000 },
  { path: 'attendance.offlineAllowed', section: 'attendance', label: 'Offline attendance', kind: 'bool', hint: 'Default off' },
  { path: 'attendance.autoCheckoutTime', section: 'attendance', label: 'Auto check-out at', kind: 'time' },
  { path: 'attendance.lateGraceMin', section: 'attendance', label: 'Late grace', kind: 'number', unit: 'min', min: 0, max: 120 },
  { path: 'attendance.halfDayMinHours', section: 'attendance', label: 'Half-day below', kind: 'number', unit: 'h', min: 1, max: 8 },
  { path: 'attendance.fullDayMinHours', section: 'attendance', label: 'Full day from', kind: 'number', unit: 'h', min: 4, max: 12 },
  { path: 'attendance.correctionWindowDays', section: 'attendance', label: 'Correction window', kind: 'number', unit: 'days', min: 1, max: 31 },
  { path: 'visit.radiusM', section: 'visit', label: 'Check-in radius', kind: 'number', unit: 'm', min: 25, max: 2000 },
  { path: 'visit.outOfRadiusAction', section: 'visit', label: 'Out of radius', kind: 'select', options: ['BLOCK', 'FLAG'] },
  { path: 'visit.allowUnplanned', section: 'visit', label: 'Allow unplanned visits', kind: 'bool' },
  { path: 'visit.unplannedNeedsApproval', section: 'visit', label: 'Unplanned visits need approval', kind: 'bool' },
  { path: 'visit.minDurationMin', section: 'visit', label: 'Minimum duration', kind: 'number', unit: 'min', min: 0, max: 120 },
  { path: 'visit.photoRequired', section: 'visit', label: 'Photo required', kind: 'bool' },
  { path: 'visit.signatureRequired', section: 'visit', label: 'Customer signature required', kind: 'bool' },
  { path: 'visit.customerOtp', section: 'visit', label: 'Customer OTP confirmation (future)', kind: 'bool' },
  { path: 'beat.approvalRequired', section: 'beat', label: 'Plans need approval', kind: 'bool' },
  { path: 'beat.lockTime', section: 'beat', label: 'Lock time', kind: 'time' },
  { path: 'beat.lockDaysBefore', section: 'beat', label: 'Lock days before start', kind: 'number', unit: 'days', min: 0, max: 7 },
  { path: 'beat.allowAdhoc', section: 'beat', label: 'Allow ad-hoc stops', kind: 'bool' },
  { path: 'beat.maxStopsPerDay', section: 'beat', label: 'Max stops per day', kind: 'number', min: 1, max: 40 },
  { path: 'device.maxDevicesPerUser', section: 'device', label: 'Devices per user', kind: 'number', min: 1, max: 5 },
  { path: 'device.bindingRequired', section: 'device', label: 'Device binding', kind: 'bool' },
  { path: 'device.biometricUnlock', section: 'device', label: 'Biometric unlock', kind: 'bool' },
  { path: 'customer.onboardingNeedsVerification', section: 'customer', label: 'Mobile onboarding needs verification', kind: 'bool' },
  { path: 'customer.duplicateRadiusM', section: 'customer', label: 'Duplicate check radius', kind: 'number', unit: 'm', min: 50, max: 1000 },
  { path: 'customer.fuzzyNameMatch', section: 'customer', label: 'Fuzzy name matching', kind: 'bool' },
  { path: 'notification.quietHoursStart', section: 'notification', label: 'Quiet hours from', kind: 'time' },
  { path: 'notification.quietHoursEnd', section: 'notification', label: 'Quiet hours to', kind: 'time' },
  { path: 'notification.dailyDigestEmail', section: 'notification', label: 'Daily digest email', kind: 'bool' },
];

export function getAt(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

export function setAt(obj: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    cur[keys[i]] = (cur[keys[i]] as Record<string, unknown>) ?? {};
    cur = cur[keys[i]] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
}

export function unsetAt(obj: Record<string, unknown>, path: string) {
  const keys = path.split('.');
  let cur: Record<string, unknown> | undefined = obj;
  for (let i = 0; i < keys.length - 1; i++) cur = cur?.[keys[i]] as Record<string, unknown> | undefined;
  if (cur) delete cur[keys[keys.length - 1]];
}

export function mergePolicy(base: PolicySettings, ...overrides: (PolicyOverride | undefined)[]): PolicySettings {
  const out = structuredClone(isDraft(base) ? current(base) : base) as unknown as Record<string, Record<string, unknown>>;
  for (const o of overrides) {
    if (!o) continue;
    for (const [section, vals] of Object.entries(o)) {
      if (!vals) continue;
      out[section] = { ...out[section], ...(vals as Record<string, unknown>) };
    }
  }
  return out as unknown as PolicySettings;
}

export interface ResolvedPolicy {
  effective: PolicySettings;
  sources: Record<string, { source: 'ORG' | 'ROLE' | 'EMPLOYEE'; label: string }>;
}

export function resolvePolicy(ws: Workspace, userId: string): ResolvedPolicy {
  const emp = ws.employees.find((e) => e.id === userId);
  const roles = userRoles(ws, userId);
  const sources: ResolvedPolicy['sources'] = {};
  for (const f of POLICY_FIELDS) sources[f.path] = { source: 'ORG', label: 'Org default' };
  for (const r of roles) {
    for (const f of POLICY_FIELDS) if (getAt(r.policyOverride, f.path) !== undefined) sources[f.path] = { source: 'ROLE', label: `Role: ${r.name}` };
  }
  for (const f of POLICY_FIELDS) if (getAt(emp?.policyOverride, f.path) !== undefined) sources[f.path] = { source: 'EMPLOYEE', label: 'Employee override' };
  const effective = mergePolicy(ws.policies, ...roles.map((r) => r.policyOverride), emp?.policyOverride);
  return { effective, sources };
}

export function countOverrides(o: PolicyOverride | undefined): number {
  if (!o) return 0;
  return Object.values(o).reduce((n, sec) => n + (sec ? Object.keys(sec).length : 0), 0);
}
