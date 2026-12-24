/**
 * Approvals nav badge (UI review M10, code review M8): the number of requests waiting for me (`mine`, delegated
 * included), from `GET /approvals/inbox/count` (§11.10.3, one aggregate query). A server without the count endpoint
 * (404) falls back to one page of box "mine" (box "delegated" is a subset of it). Only for people
 * who may read the inbox (`approval.inbox.view`) in an organization with the approvals module (the caller passes
 * `enabled`). Refreshed after every decision (`bumpApprovalsBadge`), on focus and every two minutes.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ApiError } from '@/api/errors';
import { approvalsApi } from '@/features/studio/api';
import { useSession } from '@/store/session';

const useBadgeEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));
export function bumpApprovalsBadge() {
  useBadgeEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
}

const LIMIT = 100;
let noCountEndpoint = false;
export async function inboxBadgeCount(): Promise<number> {
  if (!noCountEndpoint) {
    try {
      return (await approvalsApi.inboxCount()).mine;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      noCountEndpoint = true;
    }
  }
  const mine = await approvalsApi.inbox({ box: 'mine' }, null, LIMIT);
  const n = mine.items.filter((r) => r.status === 'PENDING').length;
  // more than one page: show "99+" (the badge caps there anyway)
  return mine.hasMore ? Math.max(n, LIMIT) : n;
}

/** Pending approvals for me; null while unknown or when the inbox is not mine to read. */
export function useApprovalsInboxCount(enabled: boolean): number | null {
  const epoch = useBadgeEpoch((s) => s.epoch);
  const tenantId = useSession((s) => s.tenantId);
  const userId = useSession((s) => s.userId);
  const [n, setN] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const again = () => setTick((x) => x + 1);
    const timer = window.setInterval(again, 120_000);
    window.addEventListener('focus', again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !userId) return;
    let live = true;
    inboxBadgeCount().then(
      (c) => live && setN(c),
      () => live && setN(null),
    );
    return () => {
      live = false;
    };
  }, [enabled, epoch, tick, tenantId, userId]);
  return enabled ? n : null;
}
