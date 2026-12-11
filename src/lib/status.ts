import type { Tone } from '@/types';

/**
 * One status vocabulary for the whole product so a status reads the same everywhere.
 * Status colours are reserved for state (good / warning / serious / critical) and always ship with a label.
 */
const TONE: Record<string, Tone> = {
  // generic lifecycle
  ACTIVE: 'green',
  INACTIVE: 'neutral',
  INVITED: 'sky',
  DISABLED: 'neutral',
  DRAFT: 'neutral',
  PUBLISHED: 'green',
  ARCHIVED: 'neutral',
  // tenant
  TRIAL: 'sky',
  SUSPENDED: 'red',
  EXPIRED: 'amber',
  // approvals & requests
  PENDING: 'amber',
  WAITING: 'neutral',
  SUBMITTED: 'blue',
  APPROVED: 'green',
  REJECTED: 'red',
  RETURNED: 'amber',
  ESCALATED: 'violet',
  SKIPPED: 'neutral',
  CANCELLED: 'neutral',
  PAID: 'teal',
  DUE: 'amber',
  OVERDUE: 'red',
  // plans / visits / tasks
  IN_PROGRESS: 'blue',
  COMPLETED: 'green',
  SCHEDULED: 'sky',
  PLANNED: 'sky',
  VISITED: 'green',
  MISSED: 'red',
  OPEN: 'sky',
  ACCEPTED: 'blue',
  CLOSED: 'green',
  // attendance
  PRESENT: 'green',
  LATE: 'amber',
  HALF_DAY: 'amber',
  ABSENT: 'red',
  ON_LEAVE: 'violet',
  WEEKLY_OFF: 'neutral',
  HOLIDAY: 'neutral',
  MISSED_PUNCH: 'red',
  // customers
  PENDING_VERIFICATION: 'amber',
  // devices
  REVOKED: 'red',
  WIPE_PENDING: 'amber',
  WIPED: 'neutral',
  // live
  LIVE: 'green',
  STALE: 'amber',
  OFFLINE: 'neutral',
  NOT_TRACKING: 'neutral',
  // jobs / integrations
  SUCCESS: 'green',
  FAILED: 'red',
  RETRYING: 'amber',
  CONNECTED: 'green',
  NOT_CONFIGURED: 'neutral',
  ERROR: 'red',
  QUEUED: 'neutral',
  PROCESSING: 'blue',
  READY: 'green',
  COMPLETED_WITH_ERRORS: 'amber',
  // sync
  SYNCED: 'green',
  CONFLICT: 'red',
  // priority
  LOW: 'neutral',
  MEDIUM: 'sky',
  HIGH: 'amber',
  URGENT: 'red',
  CRITICAL: 'red',
  WARNING: 'amber',
  INFO: 'sky',
};

const LABEL: Record<string, string> = {
  IN_PROGRESS: 'In progress',
  HALF_DAY: 'Half day',
  ON_LEAVE: 'On leave',
  WEEKLY_OFF: 'Weekly off',
  MISSED_PUNCH: 'Missed punch',
  PENDING_VERIFICATION: 'Pending verification',
  WIPE_PENDING: 'Wipe pending',
  NOT_TRACKING: 'Not tracking',
  NOT_CONFIGURED: 'Not configured',
  COMPLETED_WITH_ERRORS: 'Completed with errors',
};

export function statusTone(status?: string | null): Tone {
  return (status && TONE[status]) || 'neutral';
}

export function statusLabel(status?: string | null): string {
  if (!status) return '—';
  if (LABEL[status]) return LABEL[status];
  const s = status.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Tailwind classes for a tone (badge-like surfaces). */
export const TONE_CLASS: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  teal: 'bg-teal-50 text-teal-700 ring-teal-200',
};

export const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-slate-400',
  blue: 'bg-blue-500',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  violet: 'bg-violet-500',
  sky: 'bg-sky-500',
  teal: 'bg-teal-500',
};

/** Solid hex per tone, for SVG (maps, workflow designer). */
export const TONE_HEX: Record<Tone, string> = {
  neutral: '#64748b',
  blue: '#2563eb',
  green: '#059669',
  amber: '#d97706',
  red: '#dc2626',
  violet: '#7c3aed',
  sky: '#0284c7',
  teal: '#0d9488',
};
