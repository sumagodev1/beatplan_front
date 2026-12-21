/**
 * Mock mode (UI review M1): the sample-data persona's permissions as the in-browser server computes them (the Phase 8
 * catalogue renames `bpl.plan.*` → `plan.*` and the implied planning grants), so the page gate agrees with the menu
 * the mock `/me/navigation` returns. Registered by the RBAC mock; live mode never uses it. Feature mocks install
 * lazily and add grants later, so a change bumps an epoch the permission hook listens to.
 */
import { useSyncExternalStore } from 'react';

export type PersonaPermissions = (tenantId: string, userId: string) => readonly string[] | null;
let resolver: PersonaPermissions | null = null;
let epoch = 0;
const listeners = new Set<() => void>();
/** Tells the permission hook that the mock grants changed (resolver set, implied / template grants added). */
export function bumpPersonaPermissions() {
  epoch++;
  for (const l of listeners) l();
}
export function setPersonaPermissions(r: PersonaPermissions | null) {
  resolver = r;
  bumpPersonaPermissions();
}
export function personaPermissions(tenantId: string, userId: string): readonly string[] | null {
  try {
    return resolver ? resolver(tenantId, userId) : null;
  } catch {
    return null;
  }
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const usePersonaPermissionsEpoch = () => useSyncExternalStore(subscribe, () => epoch, () => epoch);
