import { lazy, Suspense } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { PortalShell } from '@/components/layout/PortalShell';
import { Screen, ScreenLoader } from '@/components/layout/Screen';
import { ConfirmHost, Toaster } from '@/components/ui';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, SA_ROUTES, type ScreenRoute } from '@/app/screens';
import Landing from '@/portals/public/Landing';
import OrgLogin from '@/portals/public/auth/OrgLogin';
import PlatformLogin from '@/portals/public/auth/PlatformLogin';
import OrgForgotPassword from '@/portals/public/auth/OrgForgotPassword';
import PlatformForgotPassword from '@/portals/public/auth/PlatformForgotPassword';
import PlatformResetPassword from '@/portals/public/auth/PlatformResetPassword';
import { RequirePlatformSession, RequirePortal, RequireTenantSession } from '@/auth/guards';
import NotFound from '@/portals/public/NotFound';
import NoOrganization from '@/portals/public/NoOrganization';
import { useEnsureTenant } from '@/hooks';
import { usePlatform } from '@/store/platform';

const MobileApp = lazy(() => import('@/portals/mobile/MobileApp'));

function children(routes: ScreenRoute[], suffix: string) {
  return routes.map((r) => (r.path === '' ? { index: true, element: <Screen Component={r.Component} title={r.title} suffix={suffix} /> } : { path: r.path, element: <Screen Component={r.Component} title={r.title} suffix={suffix} /> }));
}

/** Organization, manager and employee portals need an organization; after a clean start there is none yet. */
function RequireTenant() {
  const exists = useEnsureTenant();
  const count = usePlatform((s) => s.tenants.length);
  if (!count) return <NoOrganization />;
  return exists ? <Outlet /> : <ScreenLoader />;
}

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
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
      <Suspense fallback={<ScreenLoader />}>
        <MobileApp />
      </Suspense>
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
