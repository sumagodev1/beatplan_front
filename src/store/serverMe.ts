import { create } from 'zustand';

/**
 * The signed-in tenant user's effective authorization from `/auth/me` (PHASE4_CONTRACT §8), mirrored from the tenant
 * realm by src/auth so hooks can read it without importing the auth module (no import cycle). null = no server
 * session (sample-data persona view) or a backend that does not send permissions yet.
 */
export interface ServerAuthz {
  userId: string;
  permissions: string[];
  dataScope?: string;
  /** CR-006: the scope of each effective permission (absent from an older server). */
  scopes?: Record<string, { dataScope: string; maxDepth: number | null }>;
  channels: string[];
  authzVersion?: number;
}

export const useServerAuthz = create<{ authz: ServerAuthz | null }>(() => ({ authz: null }));
