/** Pure routing decisions for the auth guards (unit-tested). */
export type GuardDecision = 'allow' | 'wait' | 'redirect';

export function guardDecision(status: 'loading' | 'authenticated' | 'anonymous', demo: boolean, channelOk = true): GuardDecision {
  if (status === 'authenticated' && channelOk) return 'allow';
  if (demo) return 'allow';
  if (status === 'loading') return 'wait';
  return 'redirect';
}

export function loginRedirect(loginPath: string, pathname: string, search: string): string {
  return `${loginPath}?next=${encodeURIComponent(pathname + search)}`;
}


type RealmStatus = 'loading' | 'authenticated' | 'anonymous';
/**
 * Where "/" goes. Mock / demo mode: the demo launcher (sample data). Live mode: never a launcher — a signed-in tenant
 * user goes to their home portal, a signed-in platform user to the console, anyone else to the organization sign-in;
 * while a session is being restored, wait.
 */
export function rootDecision(mode: 'mock' | 'live', tenant: { status: RealmStatus; home: string }, platform: { status: RealmStatus }): 'demo' | 'wait' | string {
  if (mode !== 'live') return 'demo';
  if (tenant.status === 'authenticated') return tenant.home;
  if (platform.status === 'authenticated') return '/sa';
  if (tenant.status === 'loading' || platform.status === 'loading') return 'wait';
  return '/login';
}
