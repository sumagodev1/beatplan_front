import { useEffect, useState } from 'react';
import type { ApprovalRequest, Workspace } from '@/types';
import { currentStep, isStepOverdue, REQUEST_TYPES } from '@/lib/approvals';
import { resolveLink } from '@/hooks';

export type InboxPortal = 'ORG' | 'MANAGER';

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : true));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const h = () => setMatch(mq.matches);
    h();
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [query]);
  return match;
}

/** Deep link to the record behind an approval request (null when the portal has no page for it). */
export function recordLink(ws: Workspace, portal: InboxPortal, req: ApprovalRequest): string | null {
  const id = encodeURIComponent(req.refId);
  if (portal === 'ORG') {
    switch (req.type) {
      case 'CUSTOMER_ONBOARDING':
        return `/org/customers/${id}`;
      case 'BEAT_PLAN':
        return `/org/beat-plans/${id}`;
      case 'ORDER': {
        const rec = ws.records.find((r) => r.id === req.refId);
        return rec ? `/org/records/${rec.entityKey}?id=${id}` : null;
      }
      case 'ATTENDANCE_CORRECTION':
        return `/org/attendance?tab=corrections&id=${id}`;
      default: {
        const base = resolveLink('ORG', REQUEST_TYPES[req.type].link);
        return `${base}${base.includes('?') ? '&' : '?'}id=${id}`;
      }
    }
  }
  switch (req.type) {
    case 'BEAT_PLAN':
      return `/mgr/beat-plans?id=${id}`;
    case 'TASK':
      return `/mgr/tasks?id=${id}`;
    case 'UNPLANNED_VISIT':
      return `/mgr/visits?id=${id}`;
    case 'LEAVE':
    case 'ATTENDANCE_CORRECTION':
      return `/mgr/attendance?id=${id}`;
    default:
      return null;
  }
}

export function isSlaBreached(req: ApprovalRequest): boolean {
  return req.status === 'PENDING' && (isStepOverdue(currentStep(req)) || req.steps.some((s) => s.status === 'ESCALATED'));
}

/** Requests visible to a user in a portal (data scope applied). */
export function approvalUniverse(ws: Workspace, portal: InboxPortal, userId: string, opts: { isOrgAdmin: boolean; scopeIds: Set<string> }): ApprovalRequest[] {
  if (portal === 'ORG' && opts.isOrgAdmin) return ws.approvals;
  return ws.approvals.filter((r) => r.requesterId !== userId && (opts.scopeIds.has(r.requesterId) || r.steps.some((s) => s.approverIds.includes(userId) || s.decisions.some((d) => d.userId === userId))));
}

export function levelText(req: ApprovalRequest): string {
  if (!req.steps.length) return 'Auto-decided';
  if (req.status !== 'PENDING') return `${req.steps.length} level${req.steps.length > 1 ? 's' : ''}`;
  return `Level ${req.currentStep + 1} of ${req.steps.length}`;
}
