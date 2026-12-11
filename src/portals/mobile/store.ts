/**
 * Mobile-only state of the field-app prototype: signed-in mobile user, lock/biometric settings,
 * simulated device conditions (offline, GPS position, mock location, installed app version),
 * the offline outbox (sync queue) and sync conflicts. Persisted locally like the rest of the demo.
 */
import { create } from 'zustand';
import type { ExpenseItem } from '@/types';
import { loadJSON, saveJSON, scheduleSave } from '@/store/persist';
import type { MobileAction } from './actions';

export type QueueStatus = 'PENDING' | 'FAILED' | 'CONFLICT' | 'SYNCED';

export interface QueueItem {
  id: string;
  action: MobileAction;
  label: string;
  createdAt: string;
  status: QueueStatus;
  attempts: number;
  error?: string;
  syncedAt?: string;
}

export type ConflictChoice = 'MINE' | 'SERVER' | 'MERGE';

export interface ConflictField {
  key: string;
  label: string;
  base: string;
  mine: string;
  server: string;
  choice: ConflictChoice;
  merged: string;
}

export interface SyncConflict {
  id: string;
  queueItemId: string;
  kind: 'FIELDS' | 'REASSIGNED';
  entityLabel: string;
  recordLabel: string;
  recordId: string;
  detectedAt: string;
  note: string;
  fields: ConflictField[];
}

export interface VisitDraft {
  formKey?: string;
  values: Record<string, unknown>;
  photos: string[];
  signature: string;
  outcome: string;
  notes: string;
  orderValue: number | null;
  followUp: { enabled: boolean; date: string; note: string };
  jointWithUserId: string;
  otp: string;
}

export interface MobileState {
  tenantId: string | null;
  userId: string | null;
  signedIn: boolean;
  /** Set once the user has answered the "enable biometrics?" prompt. */
  biometricAsked: boolean;
  biometricEnabled: boolean;
  locked: boolean;
  pin: string;
  platform: 'ANDROID' | 'IOS';
  /** Simulated installed app version (null = same as the bound device's version). */
  installedVersion: string | null;
  offline: boolean;
  queue: QueueItem[];
  conflicts: SyncConflict[];
  lastSyncAt: string | null;
  /** Simulated GPS fix relative to the target (customer / geofence anchor). */
  simPosition: 'NEAR' | 'FAR';
  mockLocation: boolean;
  visitDrafts: Record<string, VisitDraft>;
  expenseDraft: ExpenseItem[];
  prefillOrgCode: string;
  dismissedBanners: string[];
  softUpdateDismissed: string | null;
  demoPanelOpen: boolean;
}

const DEFAULTS: MobileState = {
  tenantId: null,
  userId: null,
  signedIn: false,
  biometricAsked: false,
  biometricEnabled: false,
  locked: false,
  pin: '1234',
  platform: 'ANDROID',
  installedVersion: null,
  offline: false,
  queue: [],
  conflicts: [],
  lastSyncAt: null,
  simPosition: 'NEAR',
  mockLocation: false,
  visitDrafts: {},
  expenseDraft: [],
  prefillOrgCode: '',
  dismissedBanners: [],
  softUpdateDismissed: null,
  demoPanelOpen: false,
};

function boot(): MobileState {
  const saved = loadJSON<Partial<MobileState>>('mobile') ?? {};
  const s = { ...DEFAULTS, ...saved };
  // Simulate a cold start: an app with biometric unlock opens locked.
  if (s.signedIn && s.biometricEnabled) s.locked = true;
  return s;
}

export const useMobile = create<MobileState>(() => boot());

useMobile.subscribe((s) => scheduleSave('mobile', () => s, 200));

export const mobile = {
  get: () => useMobile.getState(),
  set: (patch: Partial<MobileState> | ((s: MobileState) => Partial<MobileState>)) => useMobile.setState(patch),
  /** Persist immediately (used before a full page navigation in tests). */
  flush: () => saveJSON('mobile', useMobile.getState()),
  signOut: () =>
    useMobile.setState({
      signedIn: false,
      userId: null,
      locked: false,
      // biometric unlock is tied to the signed-in account on this device
      biometricAsked: false,
      biometricEnabled: false,
      visitDrafts: {},
      expenseDraft: [],
    }),
};

export const emptyVisitDraft = (): VisitDraft => ({
  values: {},
  photos: [],
  signature: '',
  outcome: '',
  notes: '',
  orderValue: null,
  followUp: { enabled: false, date: '', note: '' },
  jointWithUserId: '',
  otp: '',
});
