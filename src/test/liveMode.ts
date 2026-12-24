/**
 * Live mode for a test (VITE_API_MODE=live as seen by the screens): the API mode, the signed-in organization and person
 * as /auth/me gives them, and the server's permissions. The caller stubs the API calls the screen makes with answers that
 * differ from the browser sample data, so a screen that still reads the sample data fails.
 */
import { apiConfig } from '@/api';
import { tenantAuth, type TenantMe } from '@/auth';
import { useServerAuthz } from '@/store/serverMe';
import { clearLiveSession, liveTenantOf, setLiveSession } from '@/store/liveTenant';
import { useSession } from '@/store/session';

export const LIVE_ME: TenantMe = {
  user: { id: '7b0c0a4e-0000-4000-8000-000000000001', name: 'Kavya Live', mobile: '9000000001', email: 'kavya@live.test', employeeCode: 'LV-0042' },
  tenant: {
    id: '7b0c0a4e-0000-4000-8000-0000000000aa',
    name: 'Live Org Ltd',
    orgCode: 'LIVEORG',
    status: 'ACTIVE',
    timezone: 'Asia/Kolkata',
    formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en-IN', language: 'en', distanceUnit: 'KM', weekStart: 1 },
  },
  channels: ['WEB'],
  roles: [{ key: 'REGIONAL_LEAD', name: 'Regional lead' }],
  permissions: [],
  dataScope: 'OWN',
  authzVersion: 1,
};

export function enterLiveMode(permissions: string[], me: Partial<TenantMe> = {}): TenantMe {
  const full = { ...LIVE_ME, ...me, permissions } as TenantMe;
  apiConfig.mode = 'live';
  setLiveSession(liveTenantOf(full.tenant), { id: full.user.id, name: full.user.name, mobile: full.user.mobile, email: full.user.email, employeeCode: full.user.employeeCode, roles: full.roles });
  useSession.setState({ tenantId: full.tenant.id, userId: full.user.id });
  useServerAuthz.setState({ authz: { userId: full.user.id, permissions, dataScope: full.dataScope, channels: full.channels } });
  tenantAuth.store.setState({ status: 'authenticated', user: full });
  return full;
}

export function leaveLiveMode() {
  apiConfig.mode = 'mock';
  clearLiveSession();
  useServerAuthz.setState({ authz: null });
  tenantAuth.store.setState({ status: 'anonymous', user: null });
}
