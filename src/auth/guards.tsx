/**
 * Route guards (PHASE2_CONTRACT §5): `/sa/*` needs a platform session; `/org`, `/mgr`, `/me` need a
 * tenant session with the WEB channel, and the portal must be one the signed-in user's roles open
 * (the portal permissions of `/auth/me` — a manager never gets the organization portal). In mock mode the sample-data
 * persona flow (hub, persona switcher, `webSignedIn`) still opens the portals when there is no server session.
 */
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useSession } from '@/store/session';
import { ScreenLoader } from '@/components/layout/Screen';
import { canOpenPortal, demoAccessAllowed, platformAuth, tenantAuth, tenantHome, type TenantPortal } from './index';
import { guardDecision, loginRedirect, rootDecision } from './routing';
import { apiConfig } from '@/api';

export function RequirePlatformSession() {
  const status = platformAuth.use((s) => s.status);
  const demo = demoAccessAllowed(useSession((s) => s.webSignedIn));
  const loc = useLocation();
  const d = guardDecision(status, demo);
  if (d === 'allow') return <Outlet />;
  if (d === 'wait') return <ScreenLoader />;
  return <Navigate to={loginRedirect('/sa/login', loc.pathname, loc.search)} replace />;
}

export function RequireTenantSession() {
  const status = tenantAuth.use((s) => s.status);
  const channelOk = tenantAuth.use((s) => s.user?.channels.includes('WEB') ?? false);
  const demo = demoAccessAllowed(useSession((s) => s.webSignedIn));
  const loc = useLocation();
  const d = guardDecision(status, demo, channelOk);
  if (d === 'allow') return <Outlet />;
  if (d === 'wait') return <ScreenLoader />;
  return <Navigate to={loginRedirect('/login', loc.pathname, loc.search)} replace />;
}

/**
 * A real tenant session opens only the portals its roles grant; any other portal redirects to the user's own home.
 * Without a server session (mock-mode persona flow) the portal's own permission check decides, as before.
 */
export function RequirePortal({ portal, children }: { portal: TenantPortal; children: ReactNode }) {
  const status = tenantAuth.use((s) => s.status);
  const user = tenantAuth.use((s) => s.user);
  if (status === 'authenticated' && user && !canOpenPortal(user, portal)) return <Navigate to={tenantHome(user)} replace />;
  return <>{children}</>;
}

/** "/" — the demo launcher in mock mode only; live mode goes to the user's home or the organization sign-in. */
export function RootRoute({ demo }: { demo: ReactNode }) {
  const tStatus = tenantAuth.use((s) => s.status);
  const user = tenantAuth.use((s) => s.user);
  const pStatus = platformAuth.use((s) => s.status);
  const d = rootDecision(apiConfig.mode, { status: tStatus, home: tenantHome(user) }, { status: pStatus });
  if (d === 'demo') return <>{demo}</>;
  if (d === 'wait') return <ScreenLoader />;
  return <Navigate to={d} replace />;
}

/** Sample-data screens (the mobile web demo): mock mode only; live mode sends people to the sign-in. */
export function MockOnly({ children }: { children: ReactNode }) {
  if (apiConfig.mode === 'live') return <Navigate to="/login" replace />;
  return <>{children}</>;
}
