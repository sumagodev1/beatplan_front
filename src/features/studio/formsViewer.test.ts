/**
 * Simulator run 2 (backend 1b71746): a person who may only read submissions (form.submission.view, no create, no
 * form.manage) reads the published forms and their schemas — the current version always, an older one only when a
 * submission they may read was made with it (else 404 FORM_VERSION_GONE, like a missing version); drafts never.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock, mockRbacState, mockRolesOf } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock, mockStudioState } from './mock';
import { formSubmissionSchema, publishedFormSchema } from './schemas';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });

const R = 'unit test reason';
const S = '/admin/studio';
const L = (en: string) => ({ en });
let admin = '';
let viewer = '';

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: Record<string, unknown> };
  }
  throw new Error('expected the request to fail');
}
/** The viewer's roles hold exactly these form keys (other keys kept). */
function formKeys(userId: string, keys: string[]) {
  const ids = new Set(mockRolesOf('ten_nova', userId).map((r) => r.id));
  for (const r of mockRbacState().tenants.ten_nova.roles.filter((x) => ids.has(x.id)))
    r.permissionKeys = [...r.permissionKeys.filter((k) => !k.startsWith('form.')), ...keys];
}

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  viewer = ws.employees.find((e) => e.id !== admin && e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin'))!.id;
  mockStudioState().tenants = {};
});

describe('forms for a submissions viewer', () => {
  it('reads published forms and schemas; an older version only through a submission it may read; drafts never', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const schema = (label: string) => ({ schemaVersion: 1, fields: [{ key: 'comment', type: 'text', labels: L(label) }] });
    await api.post(`${S}/forms`, { key: 'feedback', labels: L('Feedback'), purpose: 'custom', schema: schema('Comment'), reason: R });
    await api.post(`${S}/forms/feedback/publish`, { version: 1, reason: R });
    await api.post(`${S}/forms`, { key: 'draft_only', labels: L('Draft only'), purpose: 'custom', schema: schema('X'), reason: R });

    // the viewer filled in version 1 while it could, then lost create
    formKeys(viewer, ['form.submission.create', 'form.submission.view']);
    caller = { tenantId: 'ten_nova', userId: viewer };
    formSubmissionSchema.parse((await api.post('/forms/feedback/submissions', { operationId: crypto.randomUUID(), formVersion: 1, values: { comment: 'Fine' } })).data);
    caller = { tenantId: 'ten_nova', userId: admin };
    // both forms get a version 2: feedback v1 was used by the viewer's submission, other v1 by nobody
    const republish = async (key: string, label: string) => {
      const d = (await api.get(`${S}/forms/${key}`)).data as { version: number };
      const saved = (await api.patch(`${S}/forms/${key}`, { schema: schema(label), version: d.version, reason: R })).data as { version: number };
      await api.post(`${S}/forms/${key}/publish`, { version: saved.version, reason: R });
    };
    await api.post(`${S}/forms`, { key: 'other', labels: L('Other'), purpose: 'custom', schema: schema('Y'), reason: R });
    const o = (await api.get(`${S}/forms/other`)).data as { version: number };
    await api.post(`${S}/forms/other/publish`, { version: o.version, reason: R });
    await republish('feedback', 'Your comment');
    await republish('other', 'Y2');

    formKeys(viewer, ['form.submission.view']);
    caller = { tenantId: 'ten_nova', userId: viewer };
    const list = (await api.get('/forms')).data as { key: string }[];
    expect(list.map((f) => f.key).sort()).toEqual(['feedback', 'other']);
    const current = publishedFormSchema.parse((await api.get('/forms/feedback/published')).data);
    // the version its own submission used is readable (the drawer shows its labels)
    const v1 = publishedFormSchema.parse((await api.get('/forms/feedback/published?version=1')).data);
    expect(v1.version).toBe(1);
    expect(JSON.stringify(v1.schema)).toContain('Comment');
    expect(current.version).toBe(2);
    expect(JSON.stringify(current.schema)).toContain('Your comment');
    // an older version no readable submission used answers like a missing one
    expect(await fail(api.get('/forms/other/published?version=1'))).toMatchObject({ status: 404, details: { reason: 'FORM_VERSION_GONE' } });
    expect(await fail(api.get('/forms/feedback/published?version=99'))).toMatchObject({ status: 404, details: { reason: 'FORM_VERSION_GONE' } });
    expect(await fail(api.get('/forms/draft_only/published'))).toMatchObject({ status: 404, details: { reason: 'FORM_WITHDRAWN' } });

    // neither create nor view: refused
    formKeys(viewer, []);
    expect(await fail(api.get('/forms'))).toMatchObject({ status: 403 });
  });
});
