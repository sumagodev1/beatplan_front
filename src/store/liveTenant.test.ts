import { afterEach, describe, expect, it } from 'vitest';
import { clearLiveSession, liveTenantById, liveTenantOf, liveWorkspace, setLiveSession } from './liveTenant';

describe('live organization frame (VITE_API_MODE=live)', () => {
  afterEach(() => clearLiveSession());

  it('builds the tenant from the server identity with its branding', () => {
    const t = liveTenantOf({ id: 't1', name: 'Demo Pharma Ltd', orgCode: 'DEMO', status: 'ACTIVE' }, { primaryColor: '#123456', appName: 'Demo Field' });
    expect(t).toMatchObject({ id: 't1', code: 'DEMO', name: 'Demo Pharma Ltd', status: 'ACTIVE' });
    expect(t.branding).toMatchObject({ appName: 'Demo Field', logoText: 'DP', primary: '#123456' });
  });

  it('the workspace frame holds no sample records, only the signed-in person', () => {
    const t = liveTenantOf({ id: 't1', name: 'Demo', orgCode: 'DEMO', status: 'ACTIVE' });
    setLiveSession(t, { id: 'u1', name: 'Asha Admin', email: 'asha@example.test', roles: [{ key: 'ORG_ADMIN', name: 'Org Admin' }] });
    expect(liveTenantById('t1')).toMatchObject({ id: 't1', code: 'DEMO' });
    expect(liveTenantById('other')).toBeUndefined();
    const ws = liveWorkspace(t);
    for (const k of ['roles', 'customers', 'visits', 'tasks', 'approvals', 'notifications', 'nodes', 'entities', 'devices', 'attendance', 'claims'] as const) expect(ws[k], k).toEqual([]);
    expect(ws.employees.map((e) => [e.id, e.fullName])).toEqual([['u1', 'Asha Admin']]);
    expect(ws.terminology.customer).toBeTruthy();
  });
});

