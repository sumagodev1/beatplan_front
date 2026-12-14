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

