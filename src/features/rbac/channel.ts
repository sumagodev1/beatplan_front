/**
 * Login channel calculation (BUILD_GUIDE F.6, PHASE4_CONTRACT §2). One pure function with the backend's semantics; the
 * role editor uses it to show the *live* calculated channel while permissions are being edited (the server
 * recalculates on save and is the source of truth).
 *
 *  - any PLATFORM permission ⇒ WEB (always, nothing else)
 *  - else the union: WEB-only ⇒ web, MOBILE-only ⇒ mobile, BOTH ⇒ web + mobile
 *  - no permission ⇒ NONE
 *  - unselectable permissions (module not enabled) are ignored: they never add a channel
 */
export type PermissionChannel = 'WEB' | 'MOBILE' | 'BOTH' | 'PLATFORM';
export type RoleChannel = 'WEB' | 'MOBILE' | 'BOTH' | 'NONE';
export type LoginChannel = 'WEB' | 'MOBILE';

export interface ChannelInput {
  channel: PermissionChannel;
  /** false = the organization does not have the module: ignored. Default true. */
  selectable?: boolean;
}

export function channelOf(permissions: Iterable<ChannelInput>): RoleChannel {
  let web = false;
  let mobile = false;
  for (const p of permissions) {
    if (p.selectable === false) continue;
    if (p.channel === 'PLATFORM') return 'WEB';
    if (p.channel === 'WEB' || p.channel === 'BOTH') web = true;
    if (p.channel === 'MOBILE' || p.channel === 'BOTH') mobile = true;
  }
  return fromSet(web, mobile);
}

function fromSet(web: boolean, mobile: boolean): RoleChannel {
  if (web && mobile) return 'BOTH';
  if (web) return 'WEB';
  if (mobile) return 'MOBILE';
  return 'NONE';
}

/** The login channels a role channel grants. */
export function channelsIn(c: RoleChannel | null | undefined): LoginChannel[] {
  if (c === 'BOTH') return ['WEB', 'MOBILE'];
  if (c === 'WEB' || c === 'MOBILE') return [c];
  return [];
}

/** User channels = union of the confirmed channels of their granting roles (ACTIVE and RECONFIRMATION_REQUIRED). */
export function unionChannels(channels: (RoleChannel | null | undefined)[]): LoginChannel[] {
  const set = new Set(channels.flatMap(channelsIn));
  return (['WEB', 'MOBILE'] as const).filter((c) => set.has(c));
}

/** Channel of a set of permission keys, given the catalogue's channel per key (unknown keys are ignored). */
export function channelOfKeys(keys: Iterable<string>, catalogue: ReadonlyMap<string, ChannelInput>): RoleChannel {
  const list: ChannelInput[] = [];
  for (const k of keys) {
    const p = catalogue.get(k);
    if (p) list.push(p);
  }
  return channelOf(list);
}

/**
 * Channel a role actually grants (Phase 4 review): its confirmed channel ∩ the channel its permissions calculate to now.
 * Removing permissions (or a module) narrows it at once; widening waits for the confirmation.
 */
export function grantedChannel(confirmed: RoleChannel | null | undefined, calculated: RoleChannel): RoleChannel {
  const c = channelsIn(confirmed);
  const k = new Set(channelsIn(calculated));
  const both = c.filter((x) => k.has(x));
  return both.length === 2 ? 'BOTH' : (both[0] ?? 'NONE');
}

/** What confirming `to` instead of `from` changes: login channels added and removed. */
export function channelDelta(from: RoleChannel | null | undefined, to: RoleChannel): { added: LoginChannel[]; removed: LoginChannel[] } {
  const a = new Set(channelsIn(from));
  const b = new Set(channelsIn(to));
  return { added: [...b].filter((c) => !a.has(c)), removed: [...a].filter((c) => !b.has(c)) };
}

export type RoleStatus = 'DRAFT' | 'PENDING_CHANNEL_CONFIRMATION' | 'ACTIVE' | 'RECONFIRMATION_REQUIRED' | 'INACTIVE';
export const ROLE_STATUSES: readonly RoleStatus[] = ['DRAFT', 'PENDING_CHANNEL_CONFIRMATION', 'ACTIVE', 'RECONFIRMATION_REQUIRED', 'INACTIVE'];

/** Roles in these states grant their permissions and their confirmed channel (§3). */
export function roleGrants(status: RoleStatus): boolean {
  return status === 'ACTIVE' || status === 'RECONFIRMATION_REQUIRED';
}

/** The channel confirmation step is offered when the calculated channel is not yet the confirmed one. */
export function needsConfirmation(role: { status: RoleStatus; calculatedChannel: RoleChannel; confirmedChannel: RoleChannel | null }): boolean {
  return (role.status === 'PENDING_CHANNEL_CONFIRMATION' || role.status === 'RECONFIRMATION_REQUIRED') && role.calculatedChannel !== 'NONE';
}

export type DataScope = 'OWN' | 'REPORTING_SUBTREE' | 'TERRITORY_SUBTREE' | 'ORG';
export const DATA_SCOPES: readonly DataScope[] = ['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG'];
export const SCOPE_RANK: Record<DataScope, number> = { OWN: 0, REPORTING_SUBTREE: 1, TERRITORY_SUBTREE: 2, ORG: 3 };

/** Effective scope = broadest of the user's granting roles (ORG > TERRITORY_SUBTREE > REPORTING_SUBTREE > OWN, §5). */
export function broadestScope(scopes: DataScope[]): DataScope {
  let best: DataScope = 'OWN';
  for (const s of scopes) if (SCOPE_RANK[s] > SCOPE_RANK[best]) best = s;
  return best;
}

/** Is scope `a` broader than `b`? (the server's SCOPE_BREADTH; unknown scopes count as broadest). */
export function scopeBroader(a: string, b: string): boolean {
  return (SCOPE_RANK[a as DataScope] ?? 99) > (SCOPE_RANK[b as DataScope] ?? 99);
}
