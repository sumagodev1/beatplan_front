/** Sessions, devices and login history (PHASE2_CONTRACT §2–§4) through the session-aware clients. */
import { fmtSeconds, hasMessage, t } from '@/i18n';
import type { Pagination } from '@/api';
import { authErrorView, deviceListSchema, deviceSchema, loginHistoryListSchema, platformAuth, sessionListSchema, tenantAuth, type DeviceInfo, type LoginHistoryEntry } from '@/auth';

export const DEVICE_PAGE_SIZE = 50;
export const HISTORY_PAGE_SIZE = 50;

/** One page of a page-numbered admin list with the server's pagination meta (PHASE2_CONTRACT §4). */
export interface PagedList<T> {
  rows: T[];
  page: number;
  hasMore: boolean;
  /** Total rows matching the filter, when the server sends it. */
  total?: number;
}

function paged<T>(rows: T[], pagination: Pagination | undefined, page: number, pageSize: number): PagedList<T> {
  // Older servers without pagination meta: a full page means there may be more.
  return { rows, page, hasMore: pagination?.hasMore ?? rows.length >= pageSize, total: pagination?.total };
}

export const securityApi = {
  /* own sessions */
  mySessions: () => tenantAuth.client.get('/auth/sessions', { schema: sessionListSchema }).then((r) => r.data),
  revokeMySession: (id: string) => tenantAuth.client.delete(`/auth/sessions/${encodeURIComponent(id)}`),
  platformSessions: () => platformAuth.client.get('/platform/auth/sessions', { schema: sessionListSchema }).then((r) => r.data),
  revokePlatformSession: (id: string) => platformAuth.client.delete(`/platform/auth/sessions/${encodeURIComponent(id)}`),

  /* organization admin */
  devices: (q: { userId?: string; status?: string; page: number; pageSize?: number }): Promise<PagedList<DeviceInfo>> =>
    tenantAuth.client
      .get('/admin/devices', { query: { pageSize: DEVICE_PAGE_SIZE, ...q }, schema: deviceListSchema })
      .then((r) => paged(r.data, r.pagination, q.page, q.pageSize ?? DEVICE_PAGE_SIZE)),
  revokeDevice: (id: string, body: { reason: string; wipe: boolean }) => tenantAuth.client.post(`/admin/devices/${encodeURIComponent(id)}/revoke`, body, { schema: deviceSchema }).then((r) => r.data),
  reactivateDevice: (id: string, reason: string) => tenantAuth.client.post(`/admin/devices/${encodeURIComponent(id)}/reactivate`, { reason }, { schema: deviceSchema }).then((r) => r.data),
  loginHistory: (userId: string, page = 1): Promise<PagedList<LoginHistoryEntry>> =>
    tenantAuth.client
      .get(`/admin/users/${encodeURIComponent(userId)}/login-history`, { query: { page }, schema: loginHistoryListSchema })
      .then((r) => paged(r.data, r.pagination, page, HISTORY_PAGE_SIZE)),
  adminSessions: (userId?: string) => tenantAuth.client.get('/admin/sessions', { query: { userId }, schema: sessionListSchema }).then((r) => r.data),
  revokeAdminSession: (id: string, reason: string) => tenantAuth.client.post(`/admin/sessions/${encodeURIComponent(id)}/revoke`, { reason }),
};

/** One-line message for a failed action toast. */
export function errorText(e: unknown): string {
  const v = authErrorView(e);
  if (!v.message.includes('{time}')) return v.message;
  // A toast cannot count down: show the wait once, or the "try again" text when the server gave none.
  return v.retryAfterSeconds ? v.message.replace('{time}', fmtSeconds(v.retryAfterSeconds)) : (v.doneMessage ?? v.message.replace(/\s*\{time\}/, ''));
}

/** Login channel code → label (unknown codes are shown as sent). */
export function channelLabel(code?: string | null): string {
  if (!code) return '—';
  const key = `channel.${code}`;
  return hasMessage(key) ? t(key) : code;
}

/** Login-history failure reason → label (unknown reasons fall back to the generic "failed"). */
export function failureReasonLabel(code?: string | null): string {
  if (!code) return '';
  const own = `loginFailure.${code}`;
  if (hasMessage(own)) return t(own);
  const shared = `auth.err.${code}.title`;
  return hasMessage(shared) ? t(shared) : t('loginFailure.other');
}

/** Sign-in method code → label. */
export function methodLabel(code?: string | null): string {
  if (!code) return '';
  const key = `method.${code}`;
  return hasMessage(key) ? t(key) : code;
}

/** Short, human label for a session's user agent. */
export function describeAgent(ua?: string | null): string {
  if (!ua) return '—';
  const app = /Beatplan\/([\d.]+)\s*\(([^)]*)\)/.exec(ua);
  if (app) return `Beatplan ${app[1]} · ${app[2].split(';').pop()?.trim() ?? ''}`.trim();
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : t('sessions.unknownBrowser');
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
