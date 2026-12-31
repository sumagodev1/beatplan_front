/* Dev-only test hooks (never used by the UI). */
import { useSession, type PortalKey } from '@/store/session';
import { saveJSON } from '@/store/persist';
import { ensureWorkspace, getWs, mutateWs } from '@/store/workspaces';
import { usePlatform } from '@/store/platform';
import { personasOf, switchTenant } from '@/hooks';
import { mockPlatformState } from '@/features/platform/mock';
import { mockGrantToUserRoles } from '@/features/rbac/mock';
import { mockSetMoveApprovalRule, mockSetOwnDayRule, mockWeekBeingClosed } from '@/features/planning/mock';
import { mockKpiNeedsDefinition } from '@/features/insights/mock';
import { setRecordedAnswers } from '@/features/insights/recorded';
import { addMockView } from '@/features/insights/builder/builderMock';
import { mockExportSet, setMockExportsConfig } from '@/features/insights/exports/mock';
import { tenantAuth } from '@/auth';
import { MOCK_FAULTS_KEY, mockServer } from '@/api';
import { orgDayOf } from '@/lib/time';

function persistNow() {
  saveJSON('session', useSession.getState());
}

export function installDevtools() {
  (window as unknown as Record<string, unknown>).__bp = {
    session: () => useSession.getState(),
    personas: () => personasOf(getWs()),
    /** The organization's day as the app computes it (e2e: never the UTC date — between 00:00 and 05:30 IST that is yesterday). */
    orgToday: () => orgDayOf(),
    /** Act as the first persona whose suggested portal matches (ORG | MANAGER | EMPLOYEE). */
    actAs(portal: PortalKey) {
      const p = personasOf(getWs()).find((x) => x.suggestedPortal === portal);
      if (p) useSession.setState({ userId: p.userId, webSignedIn: true });
      persistNow();
      return p;
    },
    actAsUser(userId: string) {
      useSession.setState({ userId, webSignedIn: true });
      persistNow();
    },
    setTenant(tenantId: string) {
      ensureWorkspace(tenantId);
      switchTenant(tenantId);
      persistNow();
    },
    tenants: () => usePlatform.getState().tenants.map((t) => [t.id, t.code, t.status]),
    ws: () => getWs(),
    /** The in-browser platform mock's state (e2e: simulate another admin's change, e.g. a settings version conflict). */
    mockPlatform: () => mockPlatformState(),
    /** The in-browser mock's last requests (`METHOD /path?query`), e2e: what a screen really asked for. */
    mockRequests: () => [...mockServer.log],
    /**
     * A tenant-API call outside the UI (e2e: another admin changes this person's authorization on the server; the
     * page is not told, so only the /auth/me freshness rules can pick it up).
     */
    /**
     * Mock only: grant permission keys to the roles of a user (default: the current one) — the role editor's effect,
     * on the mock server and on the sample workspace the persona view reads its menu and buttons from.
     */
    mockGrant(keys: string[], userId?: string) {
      const s = useSession.getState();
      const uid = userId ?? s.userId;
      mockGrantToUserRoles(s.tenantId, uid, keys);
      mutateWs((ws) => {
        const roleIds = new Set(ws.employees.find((e) => e.id === uid)?.roleIds ?? []);
        for (const r of ws.roles) if (roleIds.has(r.id)) r.permissions = [...new Set([...r.permissions, ...keys])];
      }, { quiet: true, force: true });
    },
    /** Mock only: the export settings the server would send (e.g. a small `syncMaxRows`), kept across reloads. */
    mockExportsConfig(patch: { syncMaxRows?: number; maxWaiting?: number; keepDays?: number; maxRows?: number; pdfMaxRows?: number }) {
      setMockExportsConfig(patch);
    },
    /** Mock only: put one of this person's exports ('latest' = newest) into a state (stage, reason, waiting, hold …). */
    mockExport(id: string, patch: Parameters<typeof mockExportSet>[1]) {
      return mockExportSet(id, patch);
    },
    /** Mock only: an organization approval rule for planned moves (reassign / into a later week) on or off. */
    moveApprovalRule(on: boolean) {
      mockSetMoveApprovalRule(useSession.getState().tenantId, on);
    },
    /** Mock only: the next `times` requests `METHOD path` answer 503 SERVER_BUSY with Retry-After (seconds, default 2). */
    mockBusy(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, times: number, retryAfterSeconds?: number) {
      mockServer.busy(method, path, times, retryAfterSeconds);
    },
    /** Mock only: the next `times` requests `METHOD path` answer 429 TOO_MANY_RUNNING (P11-K81) with Retry-After (default 1 s). */
    mockTooManyRunning(method: 'GET' | 'POST', path: string, times: number, opts?: { scope?: 'PERSON' | 'SERVER'; retryAfterSeconds?: number }) {
      mockServer.tooManyRunning(method, path, times, opts);
    },
    /** Mock only: the Idempotency-Key of every request answered busy. */
    mockBusyKeys: () => [...mockServer.busyKeys],
    /** Mock only: the next `times` writes `method path` end LOST / RESULT_UNKNOWN / IN_PROGRESS (src/api/mock.ts `outcome`). */
    mockOutcome(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, kind: 'LOST' | 'RESULT_UNKNOWN' | 'IN_PROGRESS', opts?: { times?: number; answer?: 'stored' | 'gone' }) {
      mockServer.outcome(method, path, kind, opts);
    },
    /** Mock only: let writes held as IN_PROGRESS finish. */
    mockFinishInProgress: () => mockServer.finishInProgress(),
    /** Mock only: answer `GET path` with this (malformed) body; null = back to the normal handler. Fail-safe checks. */
    mockFault(path: string, body: unknown) {
      mockServer.fault('GET', path, body === null ? undefined : body);
      const saved = JSON.parse(localStorage.getItem(MOCK_FAULTS_KEY) ?? '{}') as Record<string, unknown>;
      if (body === null) delete saved[path];
      else saved[path] = body;
      localStorage.setItem(MOCK_FAULTS_KEY, JSON.stringify(saved));
    },
    /** Mock only: reports the mock does not have itself are answered with what the real server answered (recorded), kept across reloads. */
    recordedAnswers: (on = true) => setRecordedAnswers(on),
    /** Mock only: a view somebody else shared, with fields only they may open; returns its id. */
    sharedView(name: string, query: Record<string, unknown>, closed: string[]) {
      const s = useSession.getState();
      const other = getWs().employees.find((e) => e.id !== s.userId)!;
      return addMockView({ tenantId: s.tenantId, ownerId: other.id, name, query, closed });
    },
    /** Mock only: the next closing of a week is answered 409 IN_PROGRESS: somebody else is closing it right now. */
    weekBeingClosed: () => mockWeekBeingClosed(),
    /** Mock only: a KPI as the Phase 11 upgrade leaves one it could not translate (switched off, to be defined again). */
    kpiNeedsDefinition(code: string) {
      mockKpiNeedsDefinition(useSession.getState().tenantId, code);
    },
    /** Mock only: the seeded approval rule `plan_daily_own` (§11.9.6) on or off (off = an organization without it). */
    ownDayRule(on: boolean) {
      mockSetOwnDayRule(useSession.getState().tenantId, on);
    },
    tenantApi: (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
      (method === 'GET'
        ? tenantAuth.client.get(path)
        : method === 'DELETE'
          ? tenantAuth.client.delete(path, { body })
          : method === 'POST'
            ? tenantAuth.client.post(path, body)
            : method === 'PUT'
              ? tenantAuth.client.put(path, body)
              : tenantAuth.client.patch(path, body)
      ).then((r) => r.data),
  };
}
