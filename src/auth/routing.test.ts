import { describe, expect, it } from 'vitest';
import { guardDecision, loginRedirect } from './routing';
import { acceptTenantUser, canOpenPortal, demoAccessAllowed, isMockMode, safeNext, tenantHome, tenantPortals } from './index';
import type { TenantMe } from './schemas';

const me = (roles: string[], channels = ['WEB']): TenantMe => ({
  user: { id: 'u', name: 'U' },
  tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE' },
  channels,
  roles: roles.map((key) => ({ key, name: key })),
});

describe('route guards', () => {
  it('allows an authenticated session, waits while restoring and redirects otherwise', () => {
    expect(guardDecision('authenticated', false)).toBe('allow');
    expect(guardDecision('loading', false)).toBe('wait');
    expect(guardDecision('anonymous', false)).toBe('redirect');
  });

  it('a tenant session without the WEB channel does not open the portals', () => {
    expect(guardDecision('authenticated', false, false)).toBe('redirect');
  });

  it('sample-data persona access opens portals in mock mode only', () => {
    expect(isMockMode).toBe(true);
    expect(demoAccessAllowed(true)).toBe(true);
    expect(demoAccessAllowed(false)).toBe(false);
    expect(guardDecision('anonymous', true)).toBe('allow');
  });

  it('builds the login redirect with the deep link', () => {
    expect(loginRedirect('/login', '/org/devices', '?id=d1')).toBe('/login?next=%2Forg%2Fdevices%3Fid%3Dd1');
    expect(loginRedirect('/sa/login', '/sa/tenants', '')).toBe('/sa/login?next=%2Fsa%2Ftenants');
  });

  it('only returns to same-app deep links of the right realm', () => {
    expect(safeNext('/org/devices?id=1', 'tenant')).toBe('/org/devices?id=1');
    expect(safeNext('/me', 'tenant')).toBe('/me');
    expect(safeNext('/sa/tenants', 'tenant')).toBeNull();
    expect(safeNext('/org', 'platform')).toBeNull();
    expect(safeNext('/sa/tenants', 'platform')).toBe('/sa/tenants');
    expect(safeNext('/sa/login', 'platform')).toBeNull();
    expect(safeNext('//evil.example/org', 'tenant')).toBeNull();
    expect(safeNext('https://evil.example', 'tenant')).toBeNull();
    expect(safeNext('/organization', 'tenant')).toBeNull();
    expect(safeNext(null, 'tenant')).toBeNull();
  });

  it('picks the landing portal from role keys and requires WEB', () => {
    expect(tenantHome(me(['ORG_ADMIN']))).toBe('/org');
    expect(tenantHome(me(['MANAGER']))).toBe('/mgr');
    expect(tenantHome(me(['FIELD_EMPLOYEE']))).toBe('/me');
    expect(tenantHome(me(['MANAGER', 'ORG_ADMIN']))).toBe('/org');
    expect(acceptTenantUser(me(['MANAGER'], ['WEB', 'MOBILE']))).toBeNull();
    expect(acceptTenantUser(me(['FIELD_EMPLOYEE'], ['MOBILE']))).toBe('CHANNEL_NOT_ALLOWED');
  });

  it('maps roles to the portals they open (one data map)', () => {
    expect(tenantPortals(me(['ORG_ADMIN']))).toEqual(['ORG']);
    expect(tenantPortals(me(['MANAGER']))).toEqual(['MANAGER', 'EMPLOYEE']);
    expect(canOpenPortal(me(['MANAGER']), 'ORG')).toBe(false);
    expect(canOpenPortal(me(['FIELD_EMPLOYEE']), 'MANAGER')).toBe(false);
    expect(tenantPortals(me(['SOMETHING_ELSE']))).toEqual([]);
  });

  it('Phase 4: portals follow the permissions of /auth/me, not role keys', () => {
    const withPerms = (permissions: string[]) => ({ ...me(['ANY_CUSTOM_ROLE']), permissions, dataScope: 'OWN' as const, authzVersion: 1 });
    expect(tenantPortals(withPerms(['portal.org.access']))).toEqual(['ORG']);
    expect(tenantPortals(withPerms(['portal.manager.access', 'portal.employee.access']))).toEqual(['MANAGER', 'EMPLOYEE']);
    expect(tenantPortals(withPerms(['visit.record.create']))).toEqual([]);
    expect(tenantHome(withPerms(['portal.employee.access']))).toBe('/me');
  });
});
