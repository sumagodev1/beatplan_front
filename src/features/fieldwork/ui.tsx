/**
 * Shared pieces of the Phase 9 web screens: the permission view of ./perms, organization formats (dates, times,
 * distances, money from Phases 7 / 8), flag / code badges, the portal paths and a page shell with the error / denied
 * states. Codes (flags, states, kinds) are shown through i18n when the app knows them, else as the server sent them.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { getLocale, hasMessage, t, type MessageKey } from '@/i18n';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { apiConfig } from '@/api';
import { tenantAuth } from '@/auth';
import { useSession } from '@/store/session';
import { Badge } from '@/components/ui';
import { labelOf } from '@/features/studio/hooks';
import { knownLeaveStartMonth, rememberLeaveStartMonth } from '@/lib/leaveYear';
import { usePlanFormat } from '@/features/planning/ui';
import type { Tone } from '@/types';
import { useOrgPolicy } from '@/features/rbac/hooks';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import { PERMS9, type Perm9 } from './perms';

export type P9Perms = Record<Perm9, boolean>;
/** What the caller may do (any-of sets of ./perms); the server stays the judge of every call. */
export function useP9(): P9Perms {
  const p = usePerms();
  return useMemo(() => Object.fromEntries(Object.entries(PERMS9).map(([k, keys]) => [k, keys.some((x) => p.has(x))])) as P9Perms, [p]);
}

/** A code in words: `p9.<ns>.<CODE>` when the app knows it, else the code itself. */
/** Words of a server code; the server sends some codes in lower case (`denied`, `sync` — UI review L11), so the upper-case key is tried too. */
export const codeWord = (ns: string, code: string | null | undefined) => {
  if (!code) return '—';
  for (const c of [code, code.toUpperCase()]) if (hasMessage(`p9.${ns}.${c}`)) return t(`p9.${ns}.${c}` as MessageKey);
  // a flag this build does not know yet reads like on the phone (P10-I18N1), never as a code
  if (ns === 'flag') return t('p10.flag.unknown');
  return code.replace(/_/g, ' ').toLowerCase();
};

/**
 * Review flags the server writes (beatplan_back da0d2bb), by record. Each has a `p9.flag.<CODE>` label (test
 * `flagLabels.test.ts`, which also scans the backend source when BACKEND_SRC is set); the filters offer these lists.
 */
export const VISIT_FLAGS = [
  'OUT_OF_RADIUS',
  'NO_FIX',
  'NO_CUSTOMER_LOCATION',
  'EVIDENCE_MISSING',
  'EVIDENCE_PENDING_UPLOAD',
  'MOCK_LOCATION',
  'LOW_ACCURACY',
  'SHORT_DURATION',
  'BEFORE_FIELD_WORK',
  'NO_ATTENDANCE',
  'UNPLANNED_PENDING_APPROVAL',
  'UNPLANNED_REJECTED',
  'CLOCK_SKEW',
  'OFFLINE',
  'NO_DEVICE_TIME',
] as const;
export const ATTENDANCE_FLAGS = [
  'OUTSIDE_GEOFENCE',
  'MOCK_LOCATION',
  'LOW_ACCURACY',
  'SELFIE_MISSING',
  'EVIDENCE_MISSING',
  'EVIDENCE_PENDING_UPLOAD',
  'AUTO_CHECKOUT',
  'AUTO_CHECKOUT_CAPPED',
  'CORRECTED',
  'CLOCK_SKEW',
  'OFFLINE',
  'NO_DEVICE_TIME',
] as const;
/** Team live board (not filterable there: the board shows everyone in scope). */
export const LIVE_FLAGS = ['NOT_CHECKED_IN', 'LATE', 'OFFLINE', 'GPS_OFF', 'MOCK_LOCATION', 'TASKS_OVERDUE', 'EXCEPTIONS_OPEN'] as const;
/** Photo checks and follow-up notes (shown where the record shows its flags). */
export const OTHER_FLAGS = ['DUPLICATE_HASH', 'EXIF_TIME_MISMATCH', 'EXIF_LOCATION_MISMATCH', 'FOLLOW_UP_DATE_ADJUSTED'] as const;
export const SERVER_FLAGS: readonly string[] = [...new Set<string>([...VISIT_FLAGS, ...ATTENDANCE_FLAGS, ...LIVE_FLAGS, ...OTHER_FLAGS])];

/** Dates / times / distance in the organization's formats + numbers and money (Phase 8), minutes in words. */
export function useFieldFormat() {
  const base = usePlanFormat();
  return useMemo(
    () => ({
      ...base,
      minutes: (m: number | null | undefined) => {
        if (m === null || m === undefined) return '—';
        const h = Math.floor(m / 60);
        const r = Math.round(m % 60);
        return h ? t('p9.fmt.hm', { h, m: String(r).padStart(2, '0') }) : t('p9.fmt.m', { m: r });
      },
      km: (v: number | null | undefined) => (v === null || v === undefined ? '—' : base.distance(v * 1000)),
      meters: (v: number | null | undefined) => (v === null || v === undefined ? '—' : base.distance(v)),
    }),
    [base],
  );
}
export type FieldFormat = ReturnType<typeof useFieldFormat>;
/** Weekday (short) and day of month of an org date, in the user's language (review UI M2). */
export function dayHead(date: string): { weekday: string; day: string } {
  const at = new Date(`${date}T12:00:00Z`);
  let weekday = '';
  try {
    weekday = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', timeZone: 'UTC' }).format(at);
  } catch {
    weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(at);
  }
  return { weekday, day: String(Number(date.slice(8, 10))) };
}

/** Flag tone: problems red, warnings amber, information neutral. */
const FLAG_TONE: Record<string, Tone> = {
  MOCK_LOCATION: 'red',
  OUT_OF_RADIUS: 'amber',
  NO_FIX: 'amber',
  OUTSIDE_GEOFENCE: 'amber',
  EVIDENCE_MISSING: 'red',
  UNPLANNED_REJECTED: 'red',
  LOW_ACCURACY: 'amber',
  SHORT_DURATION: 'amber',
  CLOCK_SKEW: 'amber',
  EVIDENCE_PENDING_UPLOAD: 'sky',
  UNPLANNED_PENDING_APPROVAL: 'violet',
  CORRECTED: 'teal',
  AUTO_CHECKOUT: 'amber',
  AUTO_CHECKOUT_CAPPED: 'amber',
  LATE: 'amber',
  BEFORE_FIELD_WORK: 'amber',
  NO_ATTENDANCE: 'amber',
  SELFIE_MISSING: 'red',
  NO_DEVICE_TIME: 'amber',
  DUPLICATE_HASH: 'amber',
  EXIF_TIME_MISMATCH: 'amber',
  EXIF_LOCATION_MISMATCH: 'amber',
};
export function FlagBadges({ flags, max = 4, testId }: { flags: readonly string[]; max?: number; testId?: string }) {
  if (!flags.length) return <span className="text-ink-3">—</span>;
  const shown = flags.slice(0, max);
  return (
    <span className="flex flex-wrap gap-1" data-testid={testId}>
      {shown.map((f) => (
        <Badge key={f} tone={FLAG_TONE[f] ?? 'neutral'}>
          {codeWord('flag', f)}
        </Badge>
      ))}
      {flags.length > max && <Badge tone="neutral">+{flags.length - max}</Badge>}
    </span>
  );
}

/** Workflow category → tone (states are tenant data; the category is the engine's fixed vocabulary). */
export const categoryTone = (category: string | null | undefined): Tone => (category === 'DONE' ? 'green' : category === 'CANCELLED' ? 'red' : category === 'IN_PROGRESS' ? 'blue' : 'neutral');
export function StateLabel({ code, labels, category, testId }: { code: string; labels?: Record<string, unknown> | null; category?: string | null; testId?: string }) {
  return (
    <span className="inline-flex" data-testid={testId} data-state={code}>
      <Badge tone={categoryTone(category)} dot>
        {labelOf(labels as never, code)}
      </Badge>
    </span>
  );
}
/** PENDING / APPROVED / REJECTED / CANCELLED request states (leave, corrections). */
export const requestTone = (s: string): Tone => (s === 'APPROVED' ? 'green' : s === 'REJECTED' ? 'red' : s === 'CANCELLED' ? 'neutral' : 'amber');

/** Where the Phase 9 screens live in each web portal (links stay inside the portal the user is in). */
export interface P9Paths {
  portal: 'ORG' | 'MANAGER' | 'EMPLOYEE';
  visits: string;
  visit: (id: string) => string;
  tasks: string;
  attendance: string;
  leave: string;
  tracking: string;
  expenses: string;
  notifications: string;
  exceptions: string;
  /** The approvals inbox of the portal (null in the employee portal). */
  approvals: string | null;
  /** Records of studio entities (`<records>/<entityKey>`); null where the portal has no records screen. */
  records: string | null;
}
const ORG: P9Paths = {
  portal: 'ORG',
  visits: '/org/visits',
  visit: (id) => `/org/visits/${id}`,
  tasks: '/org/tasks',
  attendance: '/org/attendance',
  leave: '/org/leave',
  tracking: '/org/tracking',
  expenses: '/org/expenses',
  notifications: '/org/notifications',
  exceptions: '/org/exceptions',
  approvals: '/org/approvals',
  records: '/org/records',
};
const MGR: P9Paths = {
  portal: 'MANAGER',
  visits: '/mgr/visits',
  visit: (id) => `/mgr/visits/${id}`,
  tasks: '/mgr/tasks',
  attendance: '/mgr/attendance',
  leave: '/mgr/leave',
  tracking: '/mgr/location',
  expenses: '/mgr/expenses',
  notifications: '/mgr/notifications',
  exceptions: '/mgr/exceptions',
  approvals: '/mgr/approvals',
  records: '/mgr/records',
};
const ME: P9Paths = {
  portal: 'EMPLOYEE',
  visits: '/me/visits',
  visit: (id) => `/me/visits/${id}`,
  tasks: '/me/tasks',
  attendance: '/me/attendance',
  leave: '/me/leave',
  tracking: '/me',
  expenses: '/me/expenses',
  notifications: '/me/notifications',
  exceptions: '/me/beat-plan',
  approvals: null,
  records: null,
};
export function useP9Paths(): P9Paths {
  const { pathname } = useLocation();
  return pathname.startsWith('/mgr') ? MGR : pathname.startsWith('/me') ? ME : ORG;
}

/** A small figure tile (monitor summaries). */
export function Tile({ label, value, tone, testId, onClick, active }: { label: string; value: ReactNode; tone?: Tone; testId?: string; onClick?: () => void; active?: boolean }) {
  const cls = `rounded-xl border px-3 py-2 text-left ${active ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line'} bg-surface`;
  const inner = (
    <>
      <span className="block text-xs text-ink-3">{label}</span>
      <span className={`block text-xl font-semibold ${tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-800' : tone === 'green' ? 'text-emerald-800' : 'text-ink-1'}`}>{value}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={`${cls} hover:border-brand-600`} onClick={onClick} aria-pressed={active} data-testid={testId}>
      {inner}
    </button>
  ) : (
    <div className={cls} data-testid={testId}>
      {inner}
    </div>
  );
}

/** `useAsync` whose answer the screen may replace with a write's answer (until the next load). */
export function useData<T>(fn: (() => Promise<T>) | null, deps: unknown[]) {
  const res = useAsync(fn, deps);
  const [local, setLocal] = useState<{ base: T | undefined; value: T } | null>(null);
  const data = local && local.base === res.data ? local.value : res.data;
  return { ...res, data, setData: (value: T) => setLocal({ base: res.data, value }) };
}

/** Status filter options from a workflow's states (`WorkflowStateList`; one per code across versions in use). */
export function useWorkflowStateOptions(fetch: () => Promise<{ code: string; labels: unknown }[]>): { value: string; label: string }[] {
  const res = useAsync(fetch, []);
  return useMemo(() => {
    const seen = new Set<string>();
    return (res.data ?? []).filter((x) => !seen.has(x.code) && Boolean(seen.add(x.code))).map((x) => ({ value: x.code, label: labelOf(x.labels as never, x.code) }));
  }, [res.data]);
}

/**
 * Review L3: one history line — what happened (the workflow action's label when the server still offers it, else
 * the entry kind) and the state it led to (the workflow state's label), never raw codes.
 */
export function historyTitle(
  h: { kind: string; action: string | null; toState: string | null; actorName: string | null },
  ns: 'taskHistory' | 'claimHistory',
  stateLabel: (code: string) => string,
  actionLabel: (code: string) => string | null,
): string {
  const what = (h.kind === 'TRANSITION' && h.action ? actionLabel(h.action) : null) ?? codeWord(ns, h.kind);
  return `${h.actorName ?? t('p9.system')} · ${what}${h.kind === 'TRANSITION' && h.toState ? ` → ${stateLabel(h.toState)}` : ''}`;
}
/** Label lookup over a workflow's states (one entry per code). */
export function useStateLabel(fetch: () => Promise<{ code: string; labels: unknown }[]>): (code: string) => string {
  const options = useWorkflowStateOptions(fetch);
  return useMemo(() => {
    const m = new Map(options.map((o) => [o.value, o.label]));
    return (code: string) => m.get(code) ?? code;
  }, [options]);
}

/**
 * §11.12: one effective organization policy value (`section.field`, e.g. `task.defaultDueTime`) from GET /admin/policies
 * when the caller may read it (org.profile.view); else — or while it loads — the platform default from the seed.
 * The server stays the judge (it applies the policy, including role / employee overrides).
 */
export function usePolicyValue<T>(path: string): T | undefined {
  const p = usePerms();
  const readable = p.has('org.profile.view');
  const res = useOrgPolicy(readable);
  const [section, field] = path.split('.');
  const v = res.data?.effective?.[section]?.[field];
  return (v === undefined || v === null ? SERVER_SEED.policyFields.find((f) => f.path === path)?.default : v) as T | undefined;
}

/**
 * Review of 83b947a S5: the leave year's start month only when it is really known — the organization policy readable
 * and loaded, else what `GET /me/leave` said (remembered) — never the seed default standing in for it.
 */
export function useLeaveStartMonth(): number | null {
  const p = usePerms();
  const readable = p.has('org.profile.view');
  const res = useOrgPolicy(readable);
  if (readable && res.data) {
    const v = res.data.effective?.leave?.yearStartMonth;
    const m = typeof v === 'number' ? v : Number(SERVER_SEED.policyFields.find((f) => f.path === 'leave.yearStartMonth')?.default ?? 1);
    rememberLeaveStartMonth(m);
    return m;
  }
  return knownLeaveStartMonth();
}

/** A server error's code, details and field issues (VALIDATION_FAILED details are a list of issues). */
export function errorFacts(e: unknown): { code: string | null; details: Record<string, unknown>; issues: { path?: string; code?: string; params?: Record<string, unknown> }[] } {
  const x = e && typeof e === 'object' ? (e as { code?: unknown; details?: unknown }) : {};
  const details = x.details;
  return {
    code: typeof x.code === 'string' ? x.code : null,
    details: details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : {},
    issues: Array.isArray(details) ? (details as { path?: string; code?: string; params?: Record<string, unknown> }[]) : [],
  };
}

/** The signed-in person (the tenant session; in mock mode the acting persona). */
export function useMyUserId(): string | null {
  const fromToken = tenantAuth.use((s) => s.user?.user.id ?? null);
  const persona = useSession((s) => s.userId);
  // Review L11: the acting persona is a mock-mode stand-in only; live mode has the token's user or nobody.
  return fromToken ?? (apiConfig.mode === 'mock' ? persona || null : null);
}
