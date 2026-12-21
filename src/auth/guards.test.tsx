import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { useSession } from '@/store/session';
import { RequirePlatformSession, RequirePortal, RequireTenantSession } from './guards';
import { platformAuth, tenantAuth } from './index';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { element: <RequirePlatformSession />, children: [{ path: '/sa/*', element: <div>platform console</div> }] },
      {
        element: <RequireTenantSession />,
        children: [
          { path: '/org/*', element: <RequirePortal portal="ORG"><div>org portal</div></RequirePortal> },
          { path: '/mgr/*', element: <RequirePortal portal="MANAGER"><div>manager portal</div></RequirePortal> },
        ],
      },
      { path: '/login', element: <Where /> },
      { path: '/sa/login', element: <Where /> },
    ],
    { initialEntries: [path] },
  );
  return render(<RouterProvider router={router} />);
}

describe('guard components', () => {
  it('redirect to the right login page with the deep link when signed out', () => {
    useSession.setState({ webSignedIn: false });
    renderAt('/org/devices?tab=sessions');
    expect(screen.getByTestId('where').textContent).toBe('/login?next=%2Forg%2Fdevices%3Ftab%3Dsessions');
  });

  it('a tenant session does not open /sa', () => {
    useSession.setState({ webSignedIn: false });
    tenantAuth.store.setState({ status: 'authenticated', user: { user: { id: 'u', name: 'U' }, tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE', formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 1 } }, channels: ['WEB'], roles: [{ key: 'ORG_ADMIN', name: 'Org admin' }], permissions: ['portal.org.access'], dataScope: 'ORG', authzVersion: 1 } });
    renderAt('/org');
    expect(screen.getByText('org portal')).toBeInTheDocument();
    renderAt('/sa/tenants');
    expect(screen.getByTestId('where').textContent).toBe('/sa/login?next=%2Fsa%2Ftenants');
    tenantAuth.store.setState({ status: 'anonymous', user: null });
  });

  it('a manager session never opens the organization portal (redirect to the own home)', () => {
    useSession.setState({ webSignedIn: true }); // even with the mock persona flow on, the real session decides
    tenantAuth.store.setState({ status: 'authenticated', user: { user: { id: 'u', name: 'U' }, tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE', formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 1 } }, channels: ['WEB', 'MOBILE'], roles: [{ key: 'MANAGER', name: 'Manager' }], permissions: ['portal.manager.access', 'portal.employee.access'], dataScope: 'REPORTING_SUBTREE', authzVersion: 1 } });
    renderAt('/org/devices');
    expect(screen.getByText('manager portal')).toBeInTheDocument();
    expect(screen.queryByText('org portal')).toBeNull();
    tenantAuth.store.setState({ status: 'anonymous', user: null });
  });

  it('a platform session opens /sa; mock-mode persona access opens both', () => {
    useSession.setState({ webSignedIn: false });
    platformAuth.store.setState({ status: 'authenticated', user: { id: 'pu_1', name: 'P', email: 'p@x', roles: [] } });
    renderAt('/sa');
    expect(screen.getByText('platform console')).toBeInTheDocument();
    platformAuth.store.setState({ status: 'anonymous', user: null });
    useSession.setState({ webSignedIn: true });
    renderAt('/org');
    expect(screen.getByText('org portal')).toBeInTheDocument();
  });

  it('shows a loader while the session is being restored', () => {
    useSession.setState({ webSignedIn: false });
    tenantAuth.store.setState({ status: 'loading' });
    const { container } = renderAt('/org');
    expect(container.querySelector('.animate-spin')).not.toBeNull();
    tenantAuth.store.setState({ status: 'anonymous' });
  });
});
