/**
 * Approvals nav badge (UI review M10): the number of requests waiting for me in the approval engine's inbox (boxes
 * "mine" + "delegated"), the same source as the inbox list — in live and mock mode. Refreshed after every decision
 * (`bumpApprovalsBadge`), on focus and every two minutes.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { approvalsApi } from '@/features/studio/api';
import { useSession } from '@/store/session';

const useBadgeEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));
export function bumpApprovalsBadge() {
  useBadgeEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
}

const LIMIT = 100;
async function count(): Promise<number> {
  const [mine, delegated] = await Promise.all([approvalsApi.inbox({ box: 'mine' }, null, LIMIT), approvalsApi.inbox({ box: 'delegated' }, null, LIMIT)]);
  const ids = new Set([...mine.items, ...delegated.items].filter((r) => r.status === 'PENDING').map((r) => r.id));
  // more than one page: show "99+" (the badge caps there anyway)
  return mine.hasMore || delegated.hasMore ? Math.max(ids.size, LIMIT) : ids.size;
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
    count().then(
      (c) => live && setN(c),
      () => live && setN(null),
    );
    return () => {
      live = false;
    };
  }, [enabled, epoch, tick, tenantId, userId]);
  return enabled ? n : null;
}
