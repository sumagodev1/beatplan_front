import { describe, expect, it } from 'vitest';
import { guardDecision, loginRedirect, rootDecision } from './routing';
import { acceptTenantUser, canOpenPortal, demoAccessAllowed, isMockMode, safeNext, tenantHome, tenantPortals } from './index';
import type { TenantMe } from './schemas';

const me = (roles: string[], channels = ['WEB']): TenantMe => ({
  user: { id: 'u', name: 'U' },
  tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE', formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 1 } },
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

  it('requires WEB; without portal permissions nothing opens (no role-name mapping, audit P4-S9)', () => {
    expect(acceptTenantUser(me(['MANAGER'], ['WEB', 'MOBILE']))).toBeNull();
    expect(acceptTenantUser(me(['FIELD_EMPLOYEE'], ['MOBILE']))).toBe('CHANNEL_NOT_ALLOWED');
    expect(tenantPortals(me(['ORG_ADMIN']))).toEqual([]);
    expect(canOpenPortal(me(['ORG_ADMIN']), 'ORG')).toBe(false);
    expect(tenantHome(me(['ORG_ADMIN']))).toBe('/me');
  });

  it('Phase 4: portals follow the permissions of /auth/me, not role keys', () => {
    const withPerms = (permissions: string[]) => ({ ...me(['ANY_CUSTOM_ROLE']), permissions, dataScope: 'OWN' as const, authzVersion: 1 });
    expect(tenantPortals(withPerms(['portal.org.access']))).toEqual(['ORG']);
    expect(tenantPortals(withPerms(['portal.manager.access', 'portal.employee.access']))).toEqual(['MANAGER', 'EMPLOYEE']);
    expect(tenantPortals(withPerms(['visit.record.create']))).toEqual([]);
    expect(tenantHome(withPerms(['portal.employee.access']))).toBe('/me');
    expect(tenantHome(withPerms(['portal.manager.access', 'portal.org.access']))).toBe('/org');
    expect(canOpenPortal(withPerms(['portal.manager.access']), 'ORG')).toBe(false);
  });
});

describe('root "/" (live mode never shows the demo launcher)', () => {
  const anon = { status: 'anonymous' as const, home: '/me' };
  it('mock mode opens the demo launcher', () => {
    expect(rootDecision('mock', anon, { status: 'anonymous' })).toBe('demo');
    expect(rootDecision('mock', { status: 'authenticated', home: '/org' }, { status: 'anonymous' })).toBe('demo');
  });
  it('live mode: no session → organization sign-in', () => {
    expect(rootDecision('live', anon, { status: 'anonymous' })).toBe('/login');
  });
  it('live mode: a tenant session → that user\'s home portal; a platform session → the console', () => {
    expect(rootDecision('live', { status: 'authenticated', home: '/mgr' }, { status: 'anonymous' })).toBe('/mgr');
    expect(rootDecision('live', { status: 'authenticated', home: '/org' }, { status: 'authenticated' })).toBe('/org');
    expect(rootDecision('live', anon, { status: 'authenticated' })).toBe('/sa');
  });
  it('live mode: waits while a session is restored', () => {
    expect(rootDecision('live', { status: 'loading', home: '/me' }, { status: 'anonymous' })).toBe('wait');
    expect(rootDecision('live', anon, { status: 'loading' })).toBe('wait');
  });
});
