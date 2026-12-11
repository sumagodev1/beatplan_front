import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router';
import { PortalShell } from '@/components/layout/PortalShell';
import { Screen, ScreenLoader } from '@/components/layout/Screen';
import { ConfirmHost, Toaster } from '@/components/ui';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, SA_ROUTES, type ScreenRoute } from '@/app/screens';
import { useSession } from '@/store/session';
import Landing from '@/portals/public/Landing';
import WebLogin from '@/portals/public/WebLogin';
import NotFound from '@/portals/public/NotFound';
import NoOrganization from '@/portals/public/NoOrganization';
import { useEnsureTenant } from '@/hooks';
import { usePlatform } from '@/store/platform';

const MobileApp = lazy(() => import('@/portals/mobile/MobileApp'));

function children(routes: ScreenRoute[], suffix: string) {
  return routes.map((r) => (r.path === '' ? { index: true, element: <Screen Component={r.Component} title={r.title} suffix={suffix} /> } : { path: r.path, element: <Screen Component={r.Component} title={r.title} suffix={suffix} /> }));
}

function RequireSignIn() {
  const signedIn = useSession((s) => s.webSignedIn);
  return signedIn ? <Outlet /> : <Navigate to="/login" replace />;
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
  { path: '/login', element: <WebLogin /> },
  {
    element: <RequireSignIn />,
    children: [
      { path: '/sa', element: <PortalShell portal="SUPER_ADMIN" />, children: children(SA_ROUTES, 'Sumago Platform') },
      {
        element: <RequireTenant />,
        children: [
          { path: '/org', element: <PortalShell portal="ORG" />, children: children(ORG_ROUTES, 'Org Admin') },
          { path: '/mgr', element: <PortalShell portal="MANAGER" />, children: children(MANAGER_ROUTES, 'Manager') },
          { path: '/me', element: <PortalShell portal="EMPLOYEE" />, children: children(EMPLOYEE_ROUTES, 'Employee') },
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
