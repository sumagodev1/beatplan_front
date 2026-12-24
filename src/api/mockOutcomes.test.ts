/**
 * The in-browser mock follows the server's idempotency answers (beatplan_back b2e4d64 / 58f69c9 / d18d853, P11-K25 –
 * K27) for create, change, delete and a file upload: a lost answer is replayed (`Idempotent-Replayed: true`), a saved
 * write whose answer is gone answers 409 ALREADY_SAVED, RESULT_UNKNOWN is repeated by the client only when `retryable`,
 * a request still running answers 409 `retryable`, SERVER_BUSY saved nothing. Every case saves exactly once.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer, isAlreadySaved, isResultUnknown, isStillSaving, type ApiError } from '@/api';
import { clearOpenKeys } from './keyMemory';
import { onSaveEvent, type SaveEvent } from './saveEvents';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock, mockOrgCoreState } from '@/features/orgcore/mock';
import { installPlanningMock } from '@/features/planning/mock';
import { installFieldworkMock, mockFieldworkState } from '@/features/fieldwork/mock';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 2, sleep: () => Promise.resolve(), defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installPlanningMock(server, auth, { persist: false });
installFieldworkMock(server, auth, { persist: false });

const press = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: ApiError) => (isAlreadySaved(e) ? 'ALREADY_SAVED' : isStillSaving(e) ? 'STILL_SAVING' : isResultUnknown(e) ? 'RESULT_UNKNOWN' : String(e.code)),
  );
const holidays = () => (mockOrgCoreState().tenants.ten_nova?.holidays ?? []).filter((h) => !h.deleted && h.name.startsWith('Idem '));
let typeCode = '';
let events: SaveEvent['kind'][] = [];

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
  onSaveEvent((e) => events.push(e.kind));
});
beforeEach(async () => {
  clearOpenKeys();
  events = [];
  for (const h of holidays()) h.deleted = true;
  typeCode ||= (await api.get<{ typeCode: string }[]>('/admin/holidays')).data[0]?.typeCode ?? 'PUBLIC';
});
const holiday = (name: string) => ({ date: '2026-12-31', name, typeCode, reason: 'Test' });

describe('create', () => {
  it('a lost answer: the same press is answered from the first save, marked as replayed', async () => {
    server.outcome('POST', '/admin/holidays', 'LOST');
    expect(await press(api.post('/admin/holidays', holiday('Idem A')))).toBe('NETWORK_ERROR');
    const again = await api.post('/admin/holidays', holiday('Idem A'));
    expect([again.replayed, holidays().length, events]).toEqual([true, 1, ['REPLAYED']]);
  });

  it('a lost answer that is gone: 409 ALREADY_SAVED, announced once; the next press is a new action', async () => {
    server.outcome('POST', '/admin/holidays', 'LOST', { answer: 'gone' });
    await press(api.post('/admin/holidays', holiday('Idem B')));
    expect(await press(api.post('/admin/holidays', holiday('Idem B')))).toBe('ALREADY_SAVED');
    expect([holidays().length, events]).toEqual([1, ['ALREADY_SAVED']]);
    // Another equal holiday on purpose is a new action with a new key: the handler sees it (and refuses the same day and
    // name twice) instead of the same 409 again.
    const keys = server.seenIdempotencyKeys.size;
    expect(await press(api.post('/admin/holidays', holiday('Idem B')))).toBe('CONFLICT');
    expect([server.seenIdempotencyKeys.size, holidays().length]).toEqual([keys, 1]);
  });

  it('RESULT_UNKNOWN with a key is retryable: the client repeats it with the same key and gets ALREADY_SAVED', async () => {
    server.outcome('POST', '/admin/holidays', 'RESULT_UNKNOWN');
    expect(await press(api.post('/admin/holidays', holiday('Idem C')))).toBe('ALREADY_SAVED');
    expect(holidays().length).toBe(1);
  });

  it('RESULT_UNKNOWN without a key is not repeated', async () => {
    server.outcome('POST', '/admin/holidays', 'RESULT_UNKNOWN');
    const e = (await api.post('/admin/holidays', holiday('Idem D'), { idempotencyKey: false }).catch((x: ApiError) => x)) as ApiError;
    expect([isResultUnknown(e), e.retryable, e.status, holidays().length]).toEqual([true, false, 503, 1]);
  });

  it('still running: 409 retryable until it finishes, then the stored answer; saved once', async () => {
    server.outcome('POST', '/admin/holidays', 'IN_PROGRESS');
    expect(await press(api.post('/admin/holidays', holiday('Idem E')))).toBe('NETWORK_ERROR');
    expect(await press(api.post('/admin/holidays', holiday('Idem E')))).toBe('STILL_SAVING');
    await server.finishInProgress();
    expect(await press(api.post('/admin/holidays', holiday('Idem E')))).toBe('ok');
    expect(holidays().length).toBe(1);
  });

  it('SERVER_BUSY saved nothing: repeated with the same key, saved once', async () => {
    server.busy('POST', '/admin/holidays', 1, 1);
    expect(await press(api.post('/admin/holidays', holiday('Idem F')))).toBe('ok');
    expect(holidays().length).toBe(1);
  });
});

describe('change and delete', () => {
  it('a change whose answer is lost is replayed; a delete with RESULT_UNKNOWN ends as ALREADY_SAVED', async () => {
    const h = (await api.post<{ id: string; version: number }>('/admin/holidays', holiday('Idem G'))).data;
    server.outcome('PATCH', `/admin/holidays/${h.id}`, 'LOST');
    const change = { name: 'Idem G2', version: h.version, reason: 'Rename' };
    expect(await press(api.patch(`/admin/holidays/${h.id}`, change))).toBe('NETWORK_ERROR');
    const changed = await api.patch<{ version: number }>(`/admin/holidays/${h.id}`, change);
    expect([changed.replayed, changed.data.version]).toEqual([true, h.version + 1]);
    server.outcome('DELETE', `/admin/holidays/${h.id}`, 'RESULT_UNKNOWN');
    const del = { version: changed.data.version, reason: 'Gone' };
    expect(await press(api.delete(`/admin/holidays/${h.id}`, { body: del }))).toBe('ALREADY_SAVED');
    expect(holidays().length).toBe(0);
  });
});

describe('file upload', () => {
  const sha = 'c'.repeat(64);
  const ticket = { purpose: 'FORM_FILE', mime: 'image/png', sizeBytes: 10, sha256: sha, fileName: 'idem.png' };
  it('the upload ticket runs again for a repeated key (P11-K26), never ALREADY_SAVED; the file completes once', async () => {
    const uploads = () => (mockFieldworkState().tenants.ten_nova?.uploads ?? []).filter((u) => u.fileName === 'idem.png' && u.status === 'READY');
    server.outcome('POST', '/files/presign-upload', 'RESULT_UNKNOWN');
    const tk = (await api.post<{ fileId: string }>('/files/presign-upload', ticket)).data;
    expect(server.savedUnderOutcome.at(-1)).toBe('POST /files/presign-upload');
    await api.put(`/files/blob/${tk.fileId}`, { sizeBytes: 10, mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA' });
    server.outcome('POST', `/files/${tk.fileId}/complete`, 'LOST');
    expect(await press(api.post(`/files/${tk.fileId}/complete`, { sha256: sha }))).toBe('NETWORK_ERROR');
    const meta = await api.post<{ status: string }>(`/files/${tk.fileId}/complete`, { sha256: sha });
    expect([meta.data.status, meta.replayed]).toEqual(['READY', true]);
    expect(uploads().length).toBe(1);
  });
});
