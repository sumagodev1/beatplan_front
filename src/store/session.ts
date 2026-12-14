import { create } from 'zustand';
import { loadJSON, scheduleSave } from './persist';

export type PortalKey = 'SUPER_ADMIN' | 'ORG' | 'MANAGER' | 'EMPLOYEE' | 'MOBILE';

export interface SupportContext {
  sessionId: string;
  tenantId: string;
  engineerName: string;
  expiresAt: string;
}

export interface SessionState {
  /** Tenant whose workspace the org / manager / employee portals show. */
  tenantId: string;
  /** Workspace user (employee id) the web portals act as. */
  userId: string;
  /** Super Admin team member. */
  platformUserId: string;
  /** Read-only support access opened from the Super Admin portal. */
  support: SupportContext | null;
  sidebarCollapsed: boolean;
  dismissedBanners: string[];
  /**
   * Sample-data persona access (mock mode only): the hub / persona switcher open portals without a
   * server session. Real sign-in state lives in `src/auth` (platform and tenant realms).
   */
  webSignedIn: boolean;
}

const DEFAULTS: SessionState = {
  tenantId: '',
  userId: '',
  platformUserId: 'pu_1',
  support: null,
  sidebarCollapsed: false,
  dismissedBanners: [],
  // Mock mode keeps the pre-Phase-2 demo default (portals open); live mode needs a real session.
  webSignedIn: String(import.meta.env.VITE_API_MODE ?? '').trim().toLowerCase() !== 'live',
};

export const useSession = create<SessionState>(() => ({ ...DEFAULTS, ...(loadJSON<Partial<SessionState>>('session') ?? {}) }));

useSession.subscribe((s) => scheduleSave('session', () => s, 150));

export const session = {
  get: () => useSession.getState(),
  set: (patch: Partial<SessionState>) => useSession.setState(patch),
  toggleSidebar: () => useSession.setState((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  dismissBanner: (id: string) => useSession.setState((s) => ({ dismissedBanners: [...s.dismissedBanners, id] })),
};

// Dev only: a changed store module must not run side by side with the old one — reload the page instead.
if (import.meta.hot) import.meta.hot.accept(() => window.location.reload());
