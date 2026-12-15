/**
 * Pure rules of the role editor: which selected keys can be saved (the server refuses keys of modules the plan lacks —
 * 400 MODULE_NOT_ENABLED — and keys the catalogue no longer lists) and what a save does to the login channel (granted =
 * confirmed ∩ calculated: a narrowing applies at once and signs people out there, a widening waits for confirmation).
 */
import { channelDelta, grantedChannel, type LoginChannel, type RoleChannel } from './channel';

export function saveableKeys(selected: Iterable<string>, catalogue: ReadonlyMap<string, { selectable: boolean }>): { send: string[]; dropped: string[] } {
  const send: string[] = [];
  const dropped: string[] = [];
  for (const k of selected) (catalogue.get(k)?.selectable ? send : dropped).push(k);
  return { send: send.sort(), dropped: dropped.sort() };
}

/** Channels people with the role lose at once (`removed`) and gain only after confirmation (`pending`) when saved. */
export function saveChannelEffect(role: { confirmedChannel: RoleChannel | null; calculatedChannel: RoleChannel }, live: RoleChannel): { removed: LoginChannel[]; pending: LoginChannel[] } {
  const now = grantedChannel(role.confirmedChannel, role.calculatedChannel);
  const after = grantedChannel(role.confirmedChannel, live);
  return { removed: channelDelta(now, after).removed, pending: role.confirmedChannel === null ? [] : channelDelta(role.confirmedChannel, live).added };
}
