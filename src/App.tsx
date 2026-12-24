import { Suspense } from 'react';
import { lazyRetry } from '@/lib/lazyRetry';
import { ChunkErrorBoundary } from '@/components/layout/ChunkErrorBoundary';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { PortalShell } from '@/components/layout/PortalShell';
import { LiveNotConnected } from '@/components/layout/LiveNotConnected';
import { apiConfig } from '@/api';
import { Screen, ScreenLoader } from '@/components/layout/Screen';
import { ConfirmHost, Toaster } from '@/components/ui';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, SA_ROUTES, type ScreenRoute } from '@/app/screens';
import Landing from '@/portals/public/Landing';
import OrgLogin from '@/portals/public/auth/OrgLogin';
import PlatformLogin from '@/portals/public/auth/PlatformLogin';
import OrgForgotPassword from '@/portals/public/auth/OrgForgotPassword';
import PlatformForgotPassword from '@/portals/public/auth/PlatformForgotPassword';
import PlatformResetPassword from '@/portals/public/auth/PlatformResetPassword';
import { MockOnly, RequirePlatformSession, RequirePortal, RequireTenantSession, RootRoute } from '@/auth/guards';
import NotFound from '@/portals/public/NotFound';
import NoOrganization from '@/portals/public/NoOrganization';
import { useEnsureTenant } from '@/hooks';
import { usePlatform } from '@/store/platform';

const MobileApp = lazyRetry(() => import('@/portals/mobile/MobileApp'));

function children(routes: ScreenRoute[], suffix: string) {
  // Live mode: screens not yet on the API show a neutral "being connected" state instead of sample records.
  const element = (r: ScreenRoute) => (apiConfig.mode === 'live' && !r.live ? <Screen Component={LiveNotConnected} title={r.title} suffix={suffix} /> : <Screen Component={r.Component} title={r.title} suffix={suffix} />);
  return routes.map((r) => (r.path === '' ? { index: true, element: element(r) } : { path: r.path, element: element(r) }));
}

/** Organization, manager and employee portals need an organization; after a clean start there is none yet. */
function RequireTenant() {
  const exists = useEnsureTenant();
  const count = usePlatform((s) => s.tenants.length);
  // Live mode: the organization comes from the signed-in session (RequireTenantSession), never from sample data.
  if (apiConfig.mode === 'live') return exists ? <Outlet /> : <ScreenLoader />;
  if (!count) return <NoOrganization />;
  return exists ? <Outlet /> : <ScreenLoader />;
}

const router = createBrowserRouter([
  { path: '/', element: <RootRoute demo={<Landing />} /> },
  { path: '/login', element: <OrgLogin /> },
  { path: '/login/forgot', element: <OrgForgotPassword /> },
  { path: '/login/:orgCode', element: <OrgLogin /> },
  { path: '/sa/login', element: <PlatformLogin /> },
  { path: '/sa/forgot-password', element: <PlatformForgotPassword /> },
  { path: '/sa/reset-password', element: <PlatformResetPassword /> },
  {
    element: <RequirePlatformSession />,
    children: [{ path: '/sa', element: <PortalShell portal="SUPER_ADMIN" />, children: children(SA_ROUTES, 'Sumago Platform') }],
  },
  {
    element: <RequireTenantSession />,
    children: [
      {
        element: <RequireTenant />,
        children: [
          { path: '/org', element: <RequirePortal portal="ORG"><PortalShell portal="ORG" /></RequirePortal>, children: children(ORG_ROUTES, 'Org Admin') },
          { path: '/mgr', element: <RequirePortal portal="MANAGER"><PortalShell portal="MANAGER" /></RequirePortal>, children: children(MANAGER_ROUTES, 'Manager') },
          { path: '/me', element: <RequirePortal portal="EMPLOYEE"><PortalShell portal="EMPLOYEE" /></RequirePortal>, children: children(EMPLOYEE_ROUTES, 'Employee') },
        ],
      },
    ],
  },
  {
    path: '/m/*',
    element: (
      <MockOnly>
        <ChunkErrorBoundary>
          <Suspense fallback={<ScreenLoader />}>
            <MobileApp />
          </Suspense>
        </ChunkErrorBoundary>
      </MockOnly>
    ),
  },
  { path: '*', element: <NotFound /> },
]);

export default function App() {
  return (
    <>
      <RouterProvider router={router} />
      <Toaster />
      <ConfirmHost />
    </>
  );
}
