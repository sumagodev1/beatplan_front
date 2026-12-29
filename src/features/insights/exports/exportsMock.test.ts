/**
 * Phase 11 §6 / §13.B7b (W4): the exports mock through the HTTP client and the screen's API, every answer parsed with
 * the screen's schemas — options, request, progress by the clock, ready with its notice, cancel, download, repeat and
 * the server's refusals.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock, mockGrantToUserRoles } from '@/features/rbac/mock';
import { installPlatformMock, mockPlatformState } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installPlanningMock } from '@/features/planning/mock';
import { installFieldworkMock, mockFieldworkState } from '@/features/fieldwork/mock';
import { exportsApiFor } from './api';
import { installExportsMock, mockExportSet, resetMockExports, setMockExportsConfig, setMockExportsNow } from './mock';

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = exportsApiFor(() => client);
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installPlanningMock(server, auth, { persist: false });
installFieldworkMock(server, auth, { persist: false });
installExportsMock(server, auth, { persist: false });

let now = Date.parse('2027-01-11T05:00:00.000Z');
let admin = '';
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: Record<string, unknown> & unknown[] };
  }
  throw new Error('expected the request to fail');
};
const start = (format: 'CSV' | 'XLSX' = 'CSV', filters: Record<string, string> = {}) => api.request({ source: { list: 'CUSTOMERS' }, filters, format }, crypto.randomUUID());

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  setMockExportsNow(() => now);
});
afterAll(() => setMockExportsNow(null));
beforeEach(() => {
  resetMockExports();
  caller = { tenantId: 'ten_nova', userId: admin };
  mockGrantToUserRoles('ten_nova', admin, ['report.export.run', 'customer.record.view', 'customer.record.export']);
});

describe('exports mock (§13.B7b)', () => {
  it('options: the plan includes exports, the customer list, formats, the direct-download limit and the monthly rows', async () => {
    const o = await api.options();
    expect(o).toMatchObject({ available: true, lists: ['CUSTOMERS'], syncMaxRows: 10_000, maxWaiting: 10, keepDays: 7 });
    expect(o.formats).toEqual([
      { format: 'CSV', maxRows: 2_000_000 },
      { format: 'XLSX', maxRows: 2_000_000 },
      { format: 'PDF', maxRows: 10_000 },
    ]);
    expect(o.monthlyRows.used).toBe(0);
  });

  it('a job waits, runs and is ready with its file; the person gets the notice; the rows count for the month', async () => {
    const { job, replayed } = await start();
    expect(replayed).toBe(false);
    expect(job).toMatchObject({ status: 'QUEUED', rows: 0, source: { list: 'CUSTOMERS' }, format: 'CSV', canRepeat: true });
    expect(job.totalRows).toBeGreaterThan(0);
    now += 2_000;
    expect((await api.get(job.id)).status).toBe('RUNNING');
    now += 5_000;
    const ready = (await api.list())[0];
    expect(ready).toMatchObject({ id: job.id, status: 'READY', rows: job.totalRows });
    expect(ready.sizeBytes).toBeGreaterThan(0);
    const link = await api.download(job.id);
    expect(link.url).toMatch(/^data:text\/csv/);
    expect(link.fileName).toMatch(/^customers-.*\.csv$/);
    expect(mockFieldworkState().tenants.ten_nova.notifs.some((n) => n.templateKey === 'export.ready' && n.userId === admin)).toBe(true);
    expect((await api.options()).monthlyRows.used).toBe(job.totalRows);
  });

  it('the same operation id gives the same job (a second press makes no second file)', async () => {
    const id = crypto.randomUUID();
    const body = { source: { list: 'CUSTOMERS' as const }, filters: {}, format: 'CSV' as const };
    const a = await api.request(body, id);
    const b = await api.request(body, id);
    expect(b.job.id).toBe(a.job.id);
    expect(b.replayed).toBe(true);
    expect(await api.list()).toHaveLength(1);
  });

  it('cancel while running; twice is once; a finished job refuses it', async () => {
    const { job } = await start();
    expect((await api.cancel(job.id)).status).toBe('CANCELLED');
    expect((await api.cancel(job.id)).reason).toBe('BY_USER');
    const other = (await start()).job;
    now += 10_000;
    const e = await fail(api.cancel(other.id));
    expect(e.code).toBe('CONFLICT');
    expect(e.details).toMatchObject({ reason: 'FINISHED', status: 'READY' });
  });

  it('download: not ready, expired, and access changed (the file is gone, create it again)', async () => {
    const { job } = await start();
    expect((await fail(api.download(job.id))).code).toBe('EXPORT_NOT_READY');
    now += 10_000;
    await api.get(job.id);
    mockExportSet(job.id, { scopeChanged: true });
    expect((await fail(api.download(job.id))).code).toBe('EXPORT_SCOPE_CHANGED');
    expect(await api.get(job.id)).toMatchObject({ status: 'EXPIRED', reason: 'SCOPE_CHANGED' });
    expect((await fail(api.download(job.id))).code).toBe('EXPORT_EXPIRED');
    const again = await api.repeat(job.id, crypto.randomUUID());
    expect(again.job.id).not.toBe(job.id);
    expect(again.job.status).toBe('QUEUED');
  });

  it('refusals: PDF above its own row limit, plan without exports, monthly rows used up, too many waiting, unknown fields', async () => {
    // PDF has its own row limit (EXPORT_PDF_MAX_ROWS), named in the options
    setMockExportsConfig({ pdfMaxRows: 1 });
    expect((await api.options()).formats).toContainEqual({ format: 'PDF', maxRows: 1 });
    const pdf = await fail(api.request({ source: { list: 'CUSTOMERS' }, filters: {}, format: 'PDF' }, crypto.randomUUID()));
    expect(pdf.details).toMatchObject({ reason: 'TOO_MANY_ROWS', max: 1 });
    setMockExportsConfig({ pdfMaxRows: 10_000 });
    const strict = await fail(client.post('/reports/exports', { source: { list: 'CUSTOMERS' }, format: 'CSV', columns: ['name'] }));
    expect(strict.code).toBe('VALIDATION_FAILED');

    for (let i = 0; i < 10; i++) await start();
    const busy = await fail(start());
    expect(busy).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(busy.details).toMatchObject({ reason: 'TOO_MANY_WAITING', max: 10 });
    resetMockExports();

    const st = mockPlatformState();
    st.overrides.ten_nova = [
      ...(st.overrides.ten_nova ?? []),
      { featureKey: 'export_rows_per_month', enabled: null, limitValue: 1, unlimited: false, reason: 'test', updatedAt: new Date(now).toISOString() },
    ];
    const quota = await fail(start());
    expect(quota).toMatchObject({ code: 'QUOTA_EXCEEDED', status: 409 });
    expect(quota.details).toMatchObject({ limitKey: 'export_rows_per_month', limit: 1 });
    st.overrides.ten_nova = [
      ...st.overrides.ten_nova.filter((o) => o.featureKey !== 'export_rows_per_month'),
      { featureKey: 'data_export', enabled: false, limitValue: null, unlimited: false, reason: 'test', updatedAt: new Date(now).toISOString() },
    ];
    expect((await api.options()).available).toBe(false);
    expect((await fail(start())).code).toBe('FEATURE_NOT_INCLUDED');
    st.overrides.ten_nova = st.overrides.ten_nova.filter((o) => o.featureKey !== 'data_export');
  });
});
