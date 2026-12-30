/**
 * Phase 8 web: the in-browser mock of PHASE8_CONTRACT §1–§6 through the HTTP client, every answer parsed with the
 * screens' zod schemas. Covers the rules the screens rely on: periods, weekly generation (beats, capacity, inactive
 * customers skipped), submit → approval one level up on the Phase 6 endpoint (reject needs a reason), locks + change
 * requests with a diff, duplicates refused, targets cascade (409 EXCEEDS_PARENT), exception actions with the
 * carry-forward chain and auto-escalation, absence replanning, issues, daily publish and the week closure.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { addDays } from '@/lib/time';
import { authzOf, installRbacMock, mockVisibleUsers } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock, mockReportingChain, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock, mockOrgCoreState } from '@/features/orgcore/mock';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { installPlanningMock, mockPlanningState, mockSetMoveApprovalRule, mockSetOwnDayRule, setMockPlanningNow } from './mock';
import { expiredOf, systemCancelOf, versionReasonText } from './PlanBuilder';
import * as S from './schemas';
import { approvalRequestDetailSchema } from '@/features/studio/schemas';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installPlanningMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: Record<string, unknown> & unknown[] }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: Record<string, unknown> & unknown[] };
  }
  throw new Error('expected the request to fail');
}
const R = 'unit test reason';
const get = async <T>(path: string, schema: z.ZodType<T>) => schema.parse((await api.get(path)).data);
const post = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.post(path, body)).data);
const put = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.put(path, body)).data);
let admin = '';
/** Every person of the sample organization. */
const mockPlanningUsers = () => getWs('ten_nova').employees.map((e) => e.id);
const NOW = new Date('2026-12-16T06:30:00Z'); // a Wednesday, 12:00 IST

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  caller = { tenantId: 'ten_nova', userId: admin };
  setMockPlanningNow(() => NOW);
});
afterAll(() => setMockPlanningNow(null));
beforeEach(() => {
  mockPlanningState().tenants = {};
  mockOrgCoreState().tenants = {};
  caller = { tenantId: 'ten_nova', userId: admin };
});

const weeks = () => get('/admin/planning/periods?kind=WEEK&pageSize=500', z.array(S.periodSchema));
const months = () => get('/admin/planning/periods?kind=MONTH&pageSize=500', z.array(S.periodSchema));
const plans = (q = '') => get(`/admin/plans?pageSize=100${q}`, z.array(S.planRowSchema));

describe('periods and seeded plans (§1 / §2)', () => {
  it('generates months and weeks idempotently; the org admin holds the Phase 8 keys', async () => {
    expect(authzOf('ten_nova', admin).permissions).toContain('plan.record.view');
    const w1 = await weeks();
    const w2 = await weeks();
    expect(w1.map((w) => w.id)).toEqual(w2.map((w) => w.id));
    const cur = w1.find((w) => w.startDate <= '2026-12-16' && w.endDate >= '2026-12-16')!;
    expect(cur.startDate).toBe('2026-12-14'); // week starts Monday (org weekStart 1)
    expect((await months()).some((m) => m.startDate === '2026-12-01' && m.endDate === '2026-12-31')).toBe(true);
  });
  it('seeds last week (in progress) and this week (draft / submitted / approved)', async () => {
    const rows = await plans();
    expect(rows.length).toBeGreaterThan(2);
    const states = new Set(rows.map((r) => r.status));
    expect(states.has('IN_PROGRESS')).toBe(true);
    expect(states.has('SUBMITTED')).toBe(true);
  });
});

describe('weekly plan lifecycle (§11.1)', () => {
  async function draftPlan() {
    const rows = await plans('&status=DRAFT');
    return get(`/admin/plans/${rows[0].id}`, S.planDetailWebSchema);
  }
  /** The first engine approver of a plan's open request (the mock's reporting line). */
  const approverOf = (requestId: string) => mockPlanningState().tenants.ten_nova.approvals.find((a) => a.id === requestId)!.approverIds[0];
  it('items: add refuses duplicates (plan-level check), patch / remove / sequence move the version', async () => {
    const p = await draftPlan();
    expect(p.editable).toBe(true);
    const first = p.items[0];
    expect(first).toBeTruthy();
    const dup = await fail(api.post(`/admin/plans/${p.id}/items`, { items: [{ itemType: 'VISIT', customerId: first.customerId, date: first.date }], version: p.version }));
    expect(dup.status).toBe(400);
    // server shape (P11-C50): field issues on `items`, the customer named
    expect(dup.details).toEqual([
      expect.objectContaining({ path: 'items', code: 'DUPLICATE_VISIT', params: expect.objectContaining({ date: first.date, customerId: first.customerId, customerName: expect.any(String) }) }),
    ]);
    const imp = await get(`/admin/plans/${p.id}/impact`, S.planImpactSchema);
    expect(imp.days).toHaveLength(7);
    expect(imp.days.every((d) => typeof d.working === 'boolean')).toBe(true);
    expect(imp.duplicates).toHaveLength(0);
    const outside = await fail(api.post(`/admin/plans/${p.id}/items`, { items: [{ itemType: 'VISIT', customerId: first.customerId, date: '2027-03-01' }], version: p.version }));
    expect((outside.details as unknown as { code: string }[])[0].code).toBe('OUTSIDE_PERIOD');
    const stale = await fail(api.post(`/admin/plans/${p.id}/items/remove`, { itemIds: [first.id], version: p.version - 1 }));
    expect(stale.status).toBe(409);
    const patched = await api
      .patch(`/admin/plans/${p.id}/items`, { items: [{ id: first.id, patch: { timeFrom: '10:00', timeTo: '09:00' } }], version: p.version })
      .catch((e) => e as { status: number });
    expect((patched as { status: number }).status).toBe(400);
    const ok = S.planDetailWebSchema.parse((await api.patch(`/admin/plans/${p.id}/items`, { items: [{ id: first.id, patch: { timeFrom: '10:00', timeTo: '11:00' } }], version: p.version })).data);
    expect(ok.version).toBe(p.version + 1);
    expect(ok.items.find((i) => i.id === first.id)?.timeFrom).toBe('10:00');
    const day = ok.items.filter((i) => i.date === first.date && i.itemType === 'VISIT');
    if (day.length > 1) {
      const incomplete = await fail(api.put(`/admin/plans/${p.id}/sequence`, { date: first.date, itemIds: [day[0].id], version: ok.version }));
      expect(incomplete.status).toBe(400);
      const rev = await put(`/admin/plans/${p.id}/sequence`, { date: first.date, itemIds: [...day].reverse().map((i) => i.id), version: ok.version }, S.planDetailWebSchema);
      expect(rev.items.filter((i) => i.date === first.date)[0].id).toBe(day[day.length - 1].id);
    }
    const cur = await get(`/admin/plans/${p.id}`, S.planDetailWebSchema);
    const removed = await post(`/admin/plans/${p.id}/items/remove`, { itemIds: [first.id], version: cur.version }, S.planDetailWebSchema);
    expect(removed.items.length).toBe(cur.items.length - 1);
    expect(removed.versions[0].action).toBe('ITEMS_REMOVED');
  });
  it("P11-C50: submit warns (never refuses) for work others put in; the plan's own doubles are refused", async () => {
    const p = await draftPlan();
    const st = mockPlanningState().tenants.ten_nova;
    const first = st.items.find((i) => i.planId === p.id && i.itemType === 'VISIT' && i.customerId)!;
    const copy = (source: string) => ({ ...first, id: crypto.randomUUID(), sequence: first.sequence + 50, source, history: [], visitId: null });
    const own = copy('MANUAL');
    st.items.push(own);
    const refused = await fail(api.post(`/admin/plans/${p.id}/transitions`, { action: 'submit', version: p.version }));
    expect(refused.status).toBe(400);
    expect(refused.details).toEqual([expect.objectContaining({ path: 'items', code: 'DUPLICATE_VISIT' })]);
    own.source = 'REASSIGNED';
    const sub = await post(`/admin/plans/${p.id}/transitions`, { action: 'submit', version: p.version }, S.planDetailWebSchema);
    expect(sub.status).toBe('SUBMITTED');
    const warn = { code: 'DUPLICATE_VISIT', date: first.date, planned: null, max: null, customers: [{ id: first.customerId, name: expect.any(String) }] };
    expect(sub.versions[0]).toMatchObject({ action: 'SUBMIT', warnings: [warn] });
    const versions = await get(`/admin/plans/${p.id}/versions`, z.array(S.planVersionSchema));
    expect(versions.find((v) => v.action === 'SUBMIT')?.warnings).toEqual([warn]);
    caller = { tenantId: 'ten_nova', userId: approverOf(sub.approvalRequestId!) };
    const detail = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${sub.approvalRequestId}`)).data);
    expect((detail.record.data as { warnings: unknown }).warnings).toEqual([warn]);
    caller = { tenantId: 'ten_nova', userId: admin };
  });
  it('submit → engine request; approve / reject wait for the inbox (409 APPROVAL_PENDING); reject needs a reason; reopen → draft; approve locks', async () => {
    const p = await draftPlan();
    const sub = await post(`/admin/plans/${p.id}/transitions`, { action: 'submit', version: p.version }, S.planDetailWebSchema);
    expect(sub.status).toBe('SUBMITTED');
    expect(sub.pendingApproval).toBe(true);
    expect(sub.locked).toBe(true);
    expect(sub.lockedReason).toBe('PENDING_APPROVAL');
    const reqId = sub.approvalRequestId!;
    const approver = approverOf(reqId);
    caller = { tenantId: 'ten_nova', userId: approver };
    const direct = await fail(api.post(`/admin/plans/${p.id}/transitions`, { action: 'approve', version: sub.version }));
    expect((direct.details as unknown as { reason: string; approvalRequestId: string }).approvalRequestId).toBe(reqId);
    const detail = (await api.get(`/approvals/requests/${reqId}`)).data as { version: number; entityKey: string; can: { approve: boolean } };
    expect(detail.entityKey).toBe('plan');
    expect(detail.can.approve).toBe(true);
    const inbox = (await api.get('/approvals/inbox?box=mine')).data as { id: string }[];
    expect(inbox.map((x) => x.id)).toContain(reqId);
    const noReason = await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'REJECT', operationId: crypto.randomUUID(), version: detail.version }));
    expect(noReason.status).toBe(400);
    await api.post(`/approvals/requests/${reqId}/actions`, { action: 'REJECT', operationId: crypto.randomUUID(), version: detail.version, comment: 'Too many visits on Monday' });
    caller = { tenantId: 'ten_nova', userId: admin };
    const rej = await get(`/admin/plans/${p.id}`, S.planDetailWebSchema);
    expect(rej.status).toBe('REJECTED');
    expect(rej.versions.find((v) => v.action === 'REJECT')?.reason).toBe('Too many visits on Monday');
    expect(rej.actions.map((a) => a.action)).toContain('reopen');
    const wrong = await fail(api.post(`/admin/plans/${p.id}/transitions`, { action: 'publish', version: rej.version }));
    expect(wrong.code).toBe('INVALID_TRANSITION');
    const reo = await post(`/admin/plans/${p.id}/transitions`, { action: 'reopen', version: rej.version }, S.planDetailWebSchema);
    expect(reo.status).toBe('DRAFT');
    const sub2 = await post(`/admin/plans/${p.id}/transitions`, { action: 'submit', version: reo.version }, S.planDetailWebSchema);
    caller = { tenantId: 'ten_nova', userId: approverOf(sub2.approvalRequestId!) };
    const d2 = (await api.get(`/approvals/requests/${sub2.approvalRequestId}`)).data as { version: number };
    await api.post(`/approvals/requests/${sub2.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: d2.version });
    caller = { tenantId: 'ten_nova', userId: admin };
    const ok = await get(`/admin/plans/${p.id}`, S.planDetailWebSchema);
    expect(ok.status).toBe('APPROVED');
    expect(ok.locked).toBe(true);
    expect(ok.editable).toBe(false);
    // Locked: a direct edit is refused; a change request carries {add, remove, update} and applies on approval.
    const locked = await fail(api.post(`/admin/plans/${p.id}/items/remove`, { itemIds: [ok.items[0].id], version: ok.version }));
    expect((locked.details as unknown as { reason: string }).reason).toBe('PLAN_LOCKED');
    const empty = await fail(api.post(`/admin/plans/${p.id}/change-requests`, { version: ok.version, reason: 'nothing' }));
    expect(empty.status).toBe(400);
    const later = ok.items.find((i) => (i.date ?? '') > '2026-12-16') ?? ok.items[ok.items.length - 1];
    const ch = await post(`/admin/plans/${p.id}/change-requests`, { remove: [later.id], version: ok.version, reason: 'Shop shut for renovation' }, S.changeRequestSchema);
    expect(ch.diff.remove).toEqual([later.id]);
    expect(ch.status).toBe('PENDING');
    const again = await fail(api.post(`/admin/plans/${p.id}/change-requests`, { remove: [later.id], version: ok.version, reason: 'twice' }));
    expect((again.details as unknown as { reason: string }).reason).toBe('CHANGE_PENDING');
    caller = { tenantId: 'ten_nova', userId: approverOf(ch.approvalRequestId!) };
    const cd = (await api.get(`/approvals/requests/${ch.approvalRequestId}`)).data as { version: number; entityKey: string };
    expect(cd.entityKey).toBe('plan_change');
    await api.post(`/approvals/requests/${ch.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: cd.version });
    caller = { tenantId: 'ten_nova', userId: admin };
    const applied = await get(`/admin/plans/${p.id}`, S.planDetailWebSchema);
    expect(applied.items.length).toBe(ok.items.length - 1);
    expect(applied.changeRequests[0].status).toBe('APPROVED');
    const versions = await get(`/admin/plans/${p.id}/versions`, z.array(S.planVersionSchema));
    expect(versions.map((v) => v.action)).toContain('CHANGE_APPLIED');
    const crs = await get(`/admin/plan-change-requests?planId=${p.id}`, z.array(S.changeRequestSchema));
    expect(crs).toHaveLength(1);
  });
  it('create: kind / period / owner; a second plan for the same period is a DUPLICATE with the existing id', async () => {
    const row = (await plans('&kind=WEEK'))[0];
    const dup = await fail(api.post('/admin/plans', { kind: 'WEEK', periodId: row.periodId, ownerUserId: row.ownerUserId }));
    expect(dup.code).toBe('DUPLICATE');
    expect((dup.details as unknown as { existingId: string }).existingId).toBe(row.id);
    const day = await post('/admin/plans', { kind: 'DAY', date: '2026-12-18', ownerUserId: row.ownerUserId }, S.planDetailWebSchema);
    expect(day.kind).toBe('DAY');
    expect(day.periodStart).toBe('2026-12-18');
    expect(day.actions.map((a) => a.action)).toContain('publish');
  });
  it('§11.2 candidates (GET, lasso as lng,lat;…), generate / copy / template report skips, recurrences validate', async () => {
    const p = await draftPlan();
    const all = await get(`/admin/plans/${p.id}/candidates?pageSize=500`, z.array(S.candidateSchema));
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((c) => c.plannedDates.length > 0)).toBe(true);
    const withPos = all.find((c) => c.lat !== null && c.lng !== null)!;
    const d = 0.001;
    const poly = [
      [withPos.lng! - d, withPos.lat! - d],
      [withPos.lng! + d, withPos.lat! - d],
      [withPos.lng! + d, withPos.lat! + d],
      [withPos.lng! - d, withPos.lat! + d],
    ]
      .map((x) => x.join(','))
      .join(';');
    const lasso = await get(`/admin/plans/${p.id}/candidates?pageSize=500&polygon=${encodeURIComponent(poly)}`, z.array(S.candidateSchema));
    expect(lasso.map((c) => c.customerId)).toContain(withPos.customerId);
    expect(lasso.length).toBeLessThan(all.length);
    const bad = await fail(api.get(`/admin/plans/${p.id}/candidates?polygon=1,2;3,4`));
    expect(bad.status).toBe(400);
    // Generation is idempotent: a second run adds nothing.
    const g1 = await post(`/admin/plans/${p.id}/generate`, { version: p.version }, S.planBulkResultSchema);
    const g2 = await post(`/admin/plans/${p.id}/generate`, { version: g1.plan.version }, S.planBulkResultSchema);
    expect(g2.added).toBe(0);
    expect(g2.plan.versions[0].action).toBe('GENERATED');
    // Template from the plan, applied back: every row is a duplicate, reported as skipped.
    const tpl = await post('/admin/plan-templates', { name: 'Mon–Sat route', fromPlanId: p.id }, S.templateSchema);
    expect(tpl.itemCount).toBe(g2.plan.items.filter((i) => i.itemType === 'VISIT' && i.customerId).length);
    const none = await fail(api.post('/admin/plan-templates', { name: 'Empty' }));
    expect(none.status).toBe(400);
    const applied = await post(`/admin/plans/${p.id}/apply-template`, { templateId: tpl.id, version: g2.plan.version }, S.planBulkResultSchema);
    expect(applied.added).toBe(0);
    expect(applied.skipped.every((x) => ['DUPLICATE', 'NON_WORKING', 'CAPACITY', 'INACTIVE'].includes(x.reason))).toBe(true);
    expect(applied.skipped.length).toBe(tpl.itemCount);
    const listed = await get('/admin/plan-templates', z.array(S.templateSchema));
    expect(listed.map((x) => x.id)).toContain(tpl.id);
    const self = await fail(api.post(`/admin/plans/${p.id}/copy`, { sourcePlanId: p.id, version: applied.plan.version }));
    expect((self.details as unknown as { code: string }[])[0]?.code ?? (self.details as unknown as { reason: string }).reason).toBe('SAME_PLAN');
    // Recurrences: one customer, pattern fields required by pattern.
    const owner = p.ownerUserId!;
    const cust = all[0].customerId;
    const noDay = await fail(api.post('/admin/plan-recurrences', { ownerUserId: owner, customerId: cust, pattern: 'WEEKLY', startDate: p.periodStart }));
    expect(noDay.status).toBe(400);
    const rec = await post('/admin/plan-recurrences', { ownerUserId: owner, customerId: cust, pattern: 'MONTHLY_DAY', dayOfMonth: 31, startDate: p.periodStart }, S.recurrenceSchema);
    expect(rec.dayOfMonth).toBe(31);
    const paused = S.recurrenceSchema.parse((await api.patch(`/admin/plan-recurrences/${rec.id}`, { active: false, version: rec.version })).data);
    expect(paused.active).toBe(false);
    await api.delete(`/admin/plan-recurrences/${rec.id}`, { query: { version: paused.version } });
    expect((await get('/admin/plan-recurrences', z.array(S.recurrenceSchema))).map((r) => r.id)).not.toContain(rec.id);
  });
});

describe('targets (§11.3)', () => {
  it('lists, creates (DUPLICATE), splits to child nodes (EXCEEDS_PARENT), drills, publishes and keeps history', async () => {
    const month = (await months()).find((m) => m.startDate === '2026-12-01')!;
    const rows = await get(`/admin/targets?periodId=${month.id}&pageSize=50`, z.array(S.targetRowSchema));
    const sales = rows.find((r) => r.typeCode === 'SALES')!;
    expect(sales.value).toBe(1_000_000);
    expect(sales.type.unit).toBe('CURRENCY');
    const dup = await fail(api.post('/admin/targets', { periodKind: 'MONTH', periodId: month.id, nodeId: sales.nodeId, typeCode: 'SALES', value: 5 }));
    expect((dup.details as unknown as { reason: string; existingId: string }).existingId).toBe(sales.id);
    const notListed = await fail(api.post('/admin/targets', { periodKind: 'MONTH', periodId: month.id, typeCode: 'NOPE', value: 5 }));
    expect(notListed.status).toBe(400);
    const kids = mockTreeNodes('ten_nova', REPORTING_TREE).filter((n) => n.parentId === sales.nodeId && n.status === 'ACTIVE');
    expect(kids.length).toBeGreaterThan(0);
    const over = await fail(api.put(`/admin/targets/${sales.id}/allocations`, { version: sales.version, parentAllocationId: null, allocations: kids.map((k) => ({ nodeId: k.id, value: 900_000 })) }));
    expect(over.status).toBe(409);
    expect(over.code).toBe('EXCEEDS_PARENT');
    if (kids.length > 1) expect((over.details as unknown as { remaining: number }).remaining).toBeLessThan(0);
    const notChild = await fail(api.put(`/admin/targets/${sales.id}/allocations`, { version: sales.version, allocations: [{ nodeId: sales.nodeId, value: 1 }] }));
    expect((notChild.details as unknown as { code: string }[])[0].code).toBe('NOT_CHILD');
    const half = Math.floor(1_000_000 / kids.length);
    const ok = await put(`/admin/targets/${sales.id}/allocations`, { version: sales.version, allocations: kids.map((k) => ({ nodeId: k.id, value: half })), reason: R }, S.targetDetailSchema);
    expect(ok.allocated).toBe(half * kids.length);
    expect(ok.remaining).toBe(1_000_000 - half * kids.length);
    expect(ok.allocations).toHaveLength(kids.length);
    // §11.9 (SEC8-M5): a target in force changes its value only after it is taken back to draft.
    expect(ok).toMatchObject({ status: 'PUBLISHED', statusCategory: 'IN_PROGRESS', statusLabels: { en: 'Published' }, viewerScope: 'TARGET', myShare: null });
    expect(ok.actions.map((a) => a.action)).toEqual(['unpublish']);
    expect(
      ok.allocatable
        .filter((a) => a.kind === 'NODE')
        .map((a) => a.nodeId)
        .sort(),
    ).toEqual(kids.map((k) => k.id).sort());
    expect(ok.allocatable.find((a) => a.nodeId === kids[0].id)?.value).toBe(half);
    const inForce = await fail(api.patch(`/admin/targets/${sales.id}`, { version: ok.version, value: 10, reason: R }));
    expect((inForce.details as unknown as { reason: string }).reason).toBe('TARGET_PUBLISHED');
    // A child node's share is split further among its own children / people.
    const first = ok.allocations[0];
    const grand = mockTreeNodes('ten_nova', REPORTING_TREE).filter((n) => n.parentId === first.nodeId && n.status === 'ACTIVE');
    if (grand.length) {
      const deeper = await put(`/admin/targets/${sales.id}/allocations`, { version: ok.version, parentAllocationId: first.id, allocations: [{ nodeId: grand[0].id, value: 1 }] }, S.targetDetailSchema);
      expect(deeper.allocations.find((a) => a.id === first.id)?.childCount).toBe(1);
      const drop = await fail(api.put(`/admin/targets/${sales.id}/allocations`, { version: deeper.version, allocations: [] }));
      expect((drop.details as unknown as { reason: string }).reason).toBe('HAS_ALLOCATIONS');
    }
    const cur = await get(`/admin/targets/${sales.id}`, S.targetDetailSchema);
    const unpub = await post(`/admin/targets/${sales.id}/transitions`, { action: 'unpublish', version: cur.version }, S.targetDetailSchema);
    expect(unpub).toMatchObject({ status: 'DRAFT', statusCategory: 'OPEN' });
    expect(unpub.actions.map((a) => a.action).sort()).toEqual(['publish', 'submit']);
    const bad = await fail(api.post(`/admin/targets/${sales.id}/transitions`, { action: 'unpublish', version: unpub.version }));
    expect((bad.details as unknown as { reason: string }).reason).toBe('INVALID_TRANSITION');
    // In draft: the target cannot drop below what is allocated (EXCEEDS_PARENT, BELOW_ALLOCATED).
    const below = await fail(api.patch(`/admin/targets/${sales.id}`, { version: unpub.version, value: 10, reason: R }));
    expect(below.code).toBe('EXCEEDS_PARENT');
    expect((below.details as unknown as { reason: string }).reason).toBe('BELOW_ALLOCATED');
    // Sent for approval: waiting, and the sender cannot decide it (SEC8-M1).
    const sent = await post(`/admin/targets/${sales.id}/transitions`, { action: 'submit', version: unpub.version }, S.targetDetailSchema);
    expect(sent.status).toBe('PENDING_APPROVAL');
    expect(sent.approvalRequestId).toBeTruthy();
    expect(sent.actions).toEqual([]);
    const self = await fail(api.post(`/admin/targets/${sales.id}/transitions`, { action: 'approve', version: sent.version }));
    expect(self.status).toBe(403);
    const hist = await get(`/admin/targets/${sales.id}/history`, z.array(S.targetHistorySchema));
    expect(hist.filter((h) => h.action === 'ALLOCATED').length).toBeGreaterThanOrEqual(kids.length);
    expect(hist.some((h) => h.action === 'UNPUBLISHED')).toBe(true);
    // Percent types: at most 100.
    const cov = rows.find((r) => r.typeCode === 'COVERAGE')!;
    const pct = await fail(api.put(`/admin/targets/${cov.id}/allocations`, { version: cov.version, allocations: [{ nodeId: kids[0].id, value: 120 }] }));
    expect(pct.status).toBe(400);
    const ach = await get(`/admin/targets/achievement?periodId=${month.id}`, S.achievementResultSchema);
    expect(ach.subjectKind).toBe('NODE');
    expect(ach.items.find((a) => a.typeCode === 'SALES')?.target).toBe(1_000_000);
    expect(ach.kpis.length).toBeGreaterThan(0);
  });

  it('P11-B98: planned from monthly commitments for whole months only; a week says NO_BASE', async () => {
    const month = (await months()).find((m) => m.startDate === '2026-12-01')!;
    const sales = (await get(`/admin/targets?periodId=${month.id}&pageSize=50`, z.array(S.targetRowSchema))).find((r) => r.typeCode === 'SALES')!;
    const node = sales.nodeId!;
    await post('/admin/plans', { kind: 'MONTH', periodId: month.id, nodeId: node, items: [{ itemType: 'COMMITMENT', metricCode: 'SALES', value: 750 }] }, S.planDetailWebSchema);
    const whole = await get(`/admin/targets/achievement?periodId=${month.id}&nodeId=${node}`, S.achievementResultSchema);
    expect(whole.items.find((a) => a.typeCode === 'SALES')).toMatchObject({ planned: 750 });
    expect(whole.items.find((a) => a.typeCode === 'SALES')?.plannedReason).toBeUndefined();
    const week = (await get('/admin/planning/periods?kind=WEEK&pageSize=500', z.array(S.periodSchema))).find((p) => p.startDate >= month.startDate && p.endDate <= month.endDate)!;
    await post('/admin/targets', { periodKind: 'WEEK', periodId: week.id, nodeId: node, typeCode: 'SALES', value: 200 }, S.targetDetailSchema);
    const part = await get(`/admin/targets/achievement?periodId=${week.id}&nodeId=${node}`, S.achievementResultSchema);
    expect(part.items.find((a) => a.typeCode === 'SALES')).toMatchObject({ planned: null, plannedReason: 'NO_BASE' });
    // the detail of a target says the same as the list (review ZZ2)
    const wk = (await get(`/admin/targets?periodId=${week.id}&pageSize=50`, z.array(S.targetRowSchema))).find((r) => r.typeCode === 'SALES' && r.nodeId === node)!;
    const dm = await get(`/admin/targets/${sales.id}`, S.targetDetailSchema);
    const dw = await get(`/admin/targets/${wk.id}`, S.targetDetailSchema);
    expect([dm.achievement.planned, dw.achievement.planned, dw.achievement.plannedReason]).toEqual([750, null, 'NO_BASE']);
  });
});

describe('exceptions (§11.4)', () => {
  const list = () => get('/admin/exceptions?status=OPEN&pageSize=100', z.array(S.exceptionRowSchema));
  it('lists open work first; carry forward builds the chain, marks the item and escalates at the policy count', async () => {
    const all = await get('/admin/exceptions?pageSize=100', z.array(S.exceptionRowSchema));
    const firstClosed = all.findIndex((x) => x.status !== 'OPEN');
    expect(firstClosed === -1 || all.slice(firstClosed).every((x) => x.status !== 'OPEN')).toBe(true);
    const open = await list();
    expect(open.some((e) => e.kind === 'MISSED')).toBe(true);
    expect(open.some((e) => e.kind === 'PENDING')).toBe(true);
    const e = open.find((x) => x.kind === 'MISSED' && x.planItemId)!;
    const past = await fail(api.post(`/admin/exceptions/${e.id}/actions`, { action: 'CARRY_FORWARD', date: '2026-12-01', version: e.version }));
    expect(past.status).toBe(400);
    expect(JSON.stringify(past.details)).toContain('PAST_DAY');
    const oldKeys = await fail(api.post(`/admin/exceptions/${e.id}/actions`, { action: 'CARRY_FORWARD', newDate: '2026-12-21', version: e.version }));
    expect(oldKeys.status).toBe(400);
    let d = await post(`/admin/exceptions/${e.id}/actions`, { action: 'CARRY_FORWARD', date: '2026-12-21', remark: 'next week', version: e.version }, S.exceptionDetailSchema);
    expect(d.status).toBe('ACTIONED');
    expect(d.chain).toHaveLength(1);
    expect(d.chain[0]).toMatchObject({ decision: 'CARRY_FORWARD', originItemId: e.planItemId, fromItemId: e.planItemId, newDate: '2026-12-21', chainCount: 1 });
    // §11.10: no weekly plan of the employee for next week yet → the work waits (never lost)…
    expect(d.chain[0].toItemId).toBeNull();
    const waiting = await get(`/admin/carry-forwards?waiting=true&userId=${e.userId}`, z.array(S.carryRecordSchema));
    expect(waiting.map((r) => r.id)).toContain(d.chain[0].id);
    // …and is taken in when that plan is created.
    const next = await post('/admin/plans', { kind: 'WEEK', date: '2026-12-21', ownerUserId: e.userId }, S.planDetailWebSchema);
    expect(next.items.some((i) => i.customerId === e.customerId && i.date === '2026-12-21' && i.source === 'CARRY_FORWARD')).toBe(true);
    d = await get(`/admin/exceptions/${e.id}`, S.exceptionDetailSchema);
    expect(d.chain[0].toItemId).toBeTruthy();
    expect((await get(`/admin/carry-forwards?waiting=true&userId=${e.userId}`, z.array(S.carryRecordSchema))).map((r) => r.id)).not.toContain(d.chain[0].id);
    expect(d.carryForwardCount).toBe(1);
    const again = await fail(api.post(`/admin/exceptions/${e.id}/actions`, { action: 'CANCEL', reason: 'X', version: d.version }));
    expect(again).toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
    // Carry the follow-up twice more → the third reaches the default escalation count (3).
    const t = mockPlanningState().tenants.ten_nova;
    let item = t.items.find((i) => i.originItemId === e.planItemId)!;
    for (const day of ['2026-12-22', '2026-12-23']) {
      const ex = {
        id: crypto.randomUUID(),
        kind: 'MISSED' as const,
        status: 'OPEN' as const,
        userId: e.userId,
        customerId: e.customerId,
        date: item.date,
        reasonCode: 'SHOP_CLOSED',
        remark: null,
        ownerUserId: e.ownerUserId,
        itemId: item.id,
        visitId: null,
        createdAt: NOW.toISOString(),
        version: 1,
      };
      t.exceptions.push(ex);
      d = await post(`/admin/exceptions/${ex.id}/actions`, { action: 'CARRY_FORWARD', date: day, version: 1 }, S.exceptionDetailSchema);
      item = t.items.find((i) => i.originItemId === item.id)!;
    }
    expect(d.chain).toHaveLength(3);
    expect(d.chain.map((c) => c.chainCount)).toEqual([1, 2, 3]);
    expect(d.carryForwardCount).toBe(3);
    const auto = d.actions.find((a) => a.action === 'ESCALATE');
    expect(auto?.params).toMatchObject({ auto: true });
    expect(auto?.reason).toBe('CARRY_FORWARD_LIMIT');
    // The follow-up item carries its origin; the first item is CARRIED_FORWARD.
    const plan = await get(`/admin/plans/${item.planId}`, S.planDetailWebSchema);
    const last = plan.items.find((i) => i.id === item.id)!;
    expect(last.originItemId).toBe(e.planItemId);
    expect(last.source).toBe('CARRY_FORWARD');
    expect(last.origin?.carryForwardCount).toBe(3);
    expect(last.origin?.moves.map((m) => m.toDate)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    const firstPlan = await get(`/admin/plans/${t.items.find((i) => i.id === e.planItemId)!.planId}`, S.planDetailWebSchema);
    expect(firstPlan.items.find((i) => i.id === e.planItemId)?.state).toBe('CARRIED_FORWARD');
    const recs = await get(`/admin/carry-forwards?originItemId=${e.planItemId}`, z.array(S.carryRecordSchema));
    expect(recs.map((r) => r.chainCount).sort()).toEqual([1, 2, 3]);
  });
  it('cancel / close need a reason; reassign refuses the same person; escalate moves the owner up; bulk reports per row', async () => {
    const open = (await list()).filter((x) => x.planItemId);
    const e = open[0];
    const noReason = await fail(api.post(`/admin/exceptions/${e.id}/actions`, { action: 'CANCEL', version: e.version }));
    expect(noReason.status).toBe(400);
    const same = await fail(api.post(`/admin/exceptions/${e.id}/actions`, { action: 'REASSIGN', userId: e.userId, version: e.version }));
    expect(JSON.stringify(same.details)).toContain('SAME_USER');
    const d = await post(`/admin/exceptions/${e.id}/actions`, { action: 'CANCEL', reason: 'SHOP_CLOSED', remark: 'Closed for good', version: e.version }, S.exceptionDetailSchema);
    expect(d.status).toBe('ACTIONED');
    const t = mockPlanningState().tenants.ten_nova;
    const plan = await get(`/admin/plans/${t.items.find((i) => i.id === e.planItemId)!.planId}`, S.planDetailWebSchema);
    expect(plan.items.find((i) => i.id === e.planItemId)?.state).toBe('CANCELLED');
    const [a, b] = open.slice(1);
    const esc = await api.post(`/admin/exceptions/${a.id}/actions`, { action: 'ESCALATE', version: a.version }).then(
      (r) => ({ ok: true as const, x: S.exceptionDetailSchema.parse(r.data) }),
      (er: { status: number }) => ({ ok: false as const, status: er.status }),
    );
    if (!esc.ok) expect(esc.status).toBe(409);
    else {
      expect(esc.x.status).toBe('OPEN');
      expect(esc.x.escalationLevel).toBe(1);
      expect(esc.x.ownerUserId).not.toBe(a.ownerUserId);
    }
    const bulk = await post(
      '/admin/exceptions/bulk-actions',
      {
        action: 'CLOSE',
        reason: 'Duplicate entry',
        items: [
          { id: b.id, version: b.version },
          { id: crypto.randomUUID(), version: 1 },
        ],
      },
      S.bulkActionResultSchema,
    );
    expect(bulk[0]).toMatchObject({ ok: true, error: null });
    expect(bulk[0].exception?.status).toBe('CLOSED');
    expect(bulk[1]).toMatchObject({ ok: false, exception: null });
    expect(bulk[1].error?.code).toBe('NOT_FOUND');
  });
});

describe('absence replanning, daily publish, issues, week closure (§11.5 / §11.2 / §11.6)', () => {
  it('§11.5 marks an absence: ABSENCE exceptions, availability, suggestions; acted with exception bulk actions; closed', async () => {
    let approved = null as S.PlanRow | null;
    let day = '';
    for (const row of await plans('&status=APPROVED')) {
      const detail = await get(`/admin/plans/${row.id}`, S.planDetailWebSchema);
      const it = detail.items.find((i) => (i.date ?? '') >= '2026-12-17' && i.itemType === 'VISIT' && i.state === 'PLANNED');
      if (it?.date) {
        approved = row;
        day = it.date;
        break;
      }
    }
    expect(approved).toBeTruthy();
    if (!approved) return;
    const who = approved.ownerUserId!;
    const back = await fail(api.post('/admin/replanning-events', { userId: who, fromDate: day, toDate: addDays(day, -1) }));
    expect(JSON.stringify(back.details)).toContain('BEFORE_START');
    const long = await fail(api.post('/admin/replanning-events', { userId: who, fromDate: day, toDate: addDays(day, 40) }));
    expect(JSON.stringify(long.details)).toContain('OUT_OF_RANGE');
    const ev = await post('/admin/replanning-events', { userId: who, fromDate: day, toDate: day, reason: 'Sick leave' }, S.replanDetailSchema);
    expect(ev.status).toBe('OPEN');
    expect(ev.affected.length).toBeGreaterThan(0);
    expect(ev.affected.every((e) => e.kind === 'ABSENCE' && e.replanningEventId === ev.id && e.ownerUserId === caller.userId)).toBe(true);
    expect(ev.openCount).toBe(ev.affected.length);
    // §11.9: `affected` is one page, with the total.
    expect(ev.affectedTotal).toBe(ev.affected.length);
    expect(ev.affectedHasMore).toBe(false);
    const paged = await get(`/admin/replanning-events/${ev.id}?page=1&pageSize=1`, S.replanDetailSchema);
    expect(paged.affected).toHaveLength(1);
    expect(paged.affectedTotal).toBe(ev.affected.length);
    expect(paged.affectedHasMore).toBe(ev.affected.length > 1);
    expect(ev.availability.every((a) => a.userId !== who)).toBe(true);
    expect(ev.availability[0]?.days[0]).toMatchObject({ capacity: 20 });
    expect(ev.suggestions.every((s) => ev.affected.some((e) => e.id === s.exceptionId))).toBe(true);
    const overlap = await fail(api.post('/admin/replanning-events', { userId: who, fromDate: day, toDate: day }));
    expect(overlap).toMatchObject({ status: 409, code: 'DUPLICATE' });
    // The absence days are non-working for the employee's generation.
    const listed = await get(`/admin/exceptions?replanningEventId=${ev.id}&pageSize=100`, z.array(S.exceptionRowSchema));
    expect(listed.length).toBe(ev.affected.length);
    const first = ev.affected[0];
    const s0 = ev.suggestions.find((s) => s.exceptionId === first.id);
    const res = await post(
      '/admin/exceptions/bulk-actions',
      s0
        ? { action: 'REASSIGN', userId: s0.userId, date: s0.date, items: [{ id: first.id, version: first.version }] }
        : { action: 'CARRY_FORWARD', date: addDays(day, 7), items: [{ id: first.id, version: first.version }] },
      S.bulkActionResultSchema,
    );
    expect(res[0].ok).toBe(true);
    let after = await get(`/admin/replanning-events/${ev.id}`, S.replanDetailSchema);
    expect(after.openCount).toBe(ev.openCount - 1);
    const stale = await fail(api.post(`/admin/replanning-events/${ev.id}/transitions`, { action: 'close', version: after.version + 5 }));
    expect(stale.status).toBe(409);
    after = await post(`/admin/replanning-events/${ev.id}/transitions`, { action: 'close', version: after.version }, S.replanDetailSchema);
    expect(after.status).toBe('DONE');
    expect(after.closedAt).toBeTruthy();
    const again = await fail(api.post(`/admin/replanning-events/${ev.id}/transitions`, { action: 'cancel', version: after.version }));
    expect(again).toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
    const rows = await get('/admin/replanning-events?status=DONE', z.array(S.replanEventSchema));
    expect(rows.some((r) => r.id === ev.id)).toBe(true);
  });
  it('§11.5 cancelling an absence closes its open exceptions (ABSENCE_CANCELLED)', async () => {
    await plans();
    const t = mockPlanningState().tenants.ten_nova;
    const it = t.items.find((i) => !i.removed && i.itemType === 'VISIT' && i.date >= '2026-12-18' && t.plans.find((p) => p.id === i.planId)?.kind === 'WEEK');
    expect(it).toBeTruthy();
    if (!it) return;
    const who = t.plans.find((p) => p.id === it.planId)!.ownerUserId!;
    const ev = await post('/admin/replanning-events', { userId: who, fromDate: it.date, toDate: it.date }, S.replanDetailSchema);
    const done = await post(`/admin/replanning-events/${ev.id}/transitions`, { action: 'cancel', version: ev.version, comment: 'Back at work' }, S.replanDetailSchema);
    expect(done.status).toBe('CANCELLED');
    expect(done.affected.every((e) => e.status === 'CLOSED')).toBe(true);
    if (done.affected[0]) {
      const d = await get(`/admin/exceptions/${done.affected[0].id}`, S.exceptionDetailSchema);
      expect(d.actions.at(-1)).toMatchObject({ action: 'CLOSE', reason: 'ABSENCE_CANCELLED' });
    }
  });
  it('§11.2 daily: generate DAY plans from approved weeks (idempotent), publish creates visits, past days refused', async () => {
    const gen = await post('/admin/planning/daily/generate', { date: '2026-12-17' }, S.dailyGenerateResultSchema);
    expect(gen.plans).toBeGreaterThan(0);
    expect(gen.items).toBeGreaterThan(0);
    const again = await post('/admin/planning/daily/generate', { date: '2026-12-17' }, S.dailyGenerateResultSchema);
    expect(again.plans).toBe(0);
    const [day] = await get('/admin/planning/periods?kind=DAY&containing=2026-12-17', z.array(S.periodSchema));
    const rows = await plans(`&kind=DAY&periodId=${day.id}`);
    expect(rows.length).toBe(gen.plans);
    expect(rows.every((r) => r.parentPlanId && !r.publishedAt)).toBe(true);
    const pub = await post('/admin/planning/daily/publish', { date: '2026-12-17', planIds: [rows[0].id] }, S.dailyPublishResultSchema);
    expect(pub.plans).toBe(1);
    expect(pub.planIds).toEqual([rows[0].id]);
    expect(pub.visits).toBeGreaterThan(0);
    const detail = await get(`/admin/plans/${rows[0].id}`, S.planDetailWebSchema);
    expect(detail.publishedAt).toBeTruthy();
    expect(detail.items.filter((i) => i.itemType === 'VISIT').every((i) => i.visitId)).toBe(true);
    const twice = await post('/admin/planning/daily/publish', { date: '2026-12-17', planIds: [rows[0].id] }, S.dailyPublishResultSchema);
    expect(twice.plans).toBe(0);
    const past = await fail(api.post('/admin/planning/daily/publish', { date: '2026-12-15' }));
    expect(past.status).toBe(400);
  });
  it('§11.5 raises an issue to my manager, comments, moves through the workflow and escalates', async () => {
    const owner = (await plans())[0].ownerUserId!;
    const asManager = { ...caller };
    caller = { tenantId: 'ten_nova', userId: owner };
    const badType = await fail(api.post('/admin/issues', { title: 'X', typeCode: 'NOPE' }));
    expect(JSON.stringify(badType.details)).toContain('NOT_IN_LIST');
    const self = await fail(api.post('/admin/issues', { title: 'X', toUserId: owner }));
    expect(JSON.stringify(self.details)).toContain('SAME_USER');
    const created = await post('/admin/issues', { title: 'Route blocked', description: 'Bridge closed on the route', typeCode: 'ROUTE_ISSUE' }, S.issueDetailSchema);
    expect(created.raisedBy?.id).toBe(owner);
    expect(created.owner).toBeTruthy();
    expect(created.slaDueAt).toBeTruthy();
    expect(created.statusCategory).toBe('OPEN');
    expect(created.canComment).toBe(true); // §11.9: the raiser may comment
    const c2 = await post(`/admin/issues/${created.id}/comments`, { body: 'Any update?' }, S.issueDetailSchema);
    expect(c2.comments).toHaveLength(1);
    expect(c2.comments[0]).toMatchObject({ kind: 'COMMENT', body: 'Any update?' });
    const mine = await get('/admin/issues?mine=raised&open=true', z.array(S.issueRowSchema));
    expect(mine.some((r) => r.id === created.id)).toBe(true);
    // The owner (a manager with respond) works it.
    caller = { tenantId: 'ten_nova', userId: created.owner!.id };
    const d = await get(`/admin/issues/${created.id}`, S.issueDetailSchema);
    const resolve = d.actions.find((a) => a.action === 'resolve');
    if (resolve) {
      expect(resolve.reasonRequired).toBe(true);
      const noComment = await fail(api.post(`/admin/issues/${created.id}/transitions`, { action: 'resolve', version: d.version }));
      expect(noComment.status).toBe(400);
      const r = await post(`/admin/issues/${created.id}/transitions`, { action: 'resolve', version: d.version, comment: 'Detour planned' }, S.issueDetailSchema);
      expect(r.statusCategory).toBe('DONE');
      expect(r.resolvedAt).toBeTruthy();
      expect(r.comments.at(-1)?.kind).toBe('TRANSITION');
      const wrong = await fail(api.post(`/admin/issues/${created.id}/transitions`, { action: 'start', version: r.version }));
      expect(wrong).toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
    }
    caller = asManager;
  });
  it('§11.6 closes a finished week once: pending flagged, summary frozen, open work carried a week, plans completed', async () => {
    const last = (await weeks()).find((w) => w.endDate === '2026-12-13')!;
    const live = await get(`/admin/planning/weeks/summary?periodId=${last.id}`, S.weekSummarySchema);
    expect(live.frozen).toBe(false);
    expect(live.closure).toBeNull();
    expect(live.totals.planned).toBeGreaterThan(0);
    expect(live.employees.length).toBeGreaterThan(0);
    expect(live.total).toBe(live.totals.employees);
    expect(live.nodes.reduce((s, n) => s + n.employees, 0)).toBeLessThanOrEqual(live.totals.employees);
    const cur = (await weeks()).find((w) => w.startDate === '2026-12-14')!;
    const notEnded = await fail(api.post('/admin/planning/weeks/close', { periodId: cur.id }));
    expect(JSON.stringify(notEnded.details)).toContain('NOT_ENDED');
    const r = await post('/admin/planning/weeks/close', { periodId: last.id }, S.weekClosureRowSchema);
    expect(r).toMatchObject({ status: 'DONE', periodId: last.id, closedBy: caller.userId });
    expect(r.employees).toBe(live.totals.employees);
    expect(r.plansCompleted).toBeGreaterThan(0);
    expect(r.totals.planned).toBe(live.totals.planned);
    const frozen = await get(`/admin/planning/weeks/summary?periodId=${last.id}`, S.weekSummarySchema);
    expect(frozen.frozen).toBe(true);
    expect(frozen.closure?.id).toBe(r.id);
    expect(frozen.totals.planned).toBe(live.totals.planned);
    // Carried open work: exceptions actioned by the closure, follow-ups a week later.
    const t = mockPlanningState().tenants.ten_nova;
    const auto = t.exActions.filter((a) => a.params && (a.params as { weekClosure?: boolean }).weekClosure);
    expect(auto.length).toBe(r.carriedForward);
    const twice = await fail(api.post('/admin/planning/weeks/close', { periodId: last.id }));
    expect(twice).toMatchObject({ status: 409 });
    expect((twice.details as unknown as { closureId: string }).closureId).toBe(r.id);
    const list = await get('/admin/planning/week-closures', z.array(S.weekClosureRowSchema));
    expect(list[0].id).toBe(r.id);
  });
});

describe('Phase 8 review additions (§11.9, mirrored ahead of the backend)', () => {
  const draftPlan = async () => get(`/admin/plans/${(await plans('&status=DRAFT'))[0].id}`, S.planDetailWebSchema);
  it('one transactional edit: remove + move + add with the reason, one version, dense order; refused as a whole', async () => {
    const p = await draftPlan();
    const visits = p.items.filter((i) => i.itemType === 'VISIT');
    const [gone, moved] = visits;
    const freeDay = p.items.find((i) => i.date !== moved.date)?.date ?? moved.date;
    const used = new Set(p.items.map((i) => i.customerId));
    const cand = (await get(`/admin/plans/${p.id}/candidates?date=${freeDay}&pageSize=50`, z.array(S.candidateSchema))).find((c) => !used.has(c.customerId))!;
    const dayIds = p.items.filter((i) => i.date === freeDay && i.itemType === 'VISIT' && i.id !== gone.id && i.id !== moved.id).map((i) => i.id);
    const body = {
      version: p.version,
      reason: 'Route change',
      remove: [gone.id],
      update: [{ id: moved.id, patch: { date: freeDay } }],
      add: [{ itemType: 'VISIT', customerId: cand.customerId, date: freeDay }],
      sequences: [{ date: freeDay, itemIds: ['add:0', moved.id, ...dayIds] }],
    };
    const r = await post(`/admin/plans/${p.id}/edit`, body, S.planDetailWebSchema);
    expect(r.version).toBe(p.version + 1);
    expect(r.items.some((i) => i.id === gone.id)).toBe(false);
    expect(r.items.find((i) => i.id === moved.id)?.date).toBe(freeDay);
    expect(r.items.some((i) => i.customerId === cand.customerId && i.date === freeDay)).toBe(true);
    const ordered = r.items.filter((i) => i.date === freeDay && i.itemType === 'VISIT').sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    expect(ordered.map((i) => i.sequence)).toEqual(ordered.map((_, k) => k + 1));
    expect(ordered[0].customerId).toBe(cand.customerId);
    expect(ordered[1].id).toBe(moved.id);
    expect(r.versions[0]).toMatchObject({ action: 'EDITED_ITEMS', reason: 'Route change' });
    // A duplicate in the same edit refuses all of it: nothing changes.
    const dup = await fail(
      api.post(`/admin/plans/${p.id}/edit`, {
        version: r.version,
        reason: 'x',
        remove: [r.items[0].id],
        add: [
          { itemType: 'VISIT', customerId: cand.customerId, date: freeDay },
          { itemType: 'VISIT', customerId: cand.customerId, date: freeDay },
        ],
      }),
    );
    expect(dup.status).toBe(400);
    const after = await get(`/admin/plans/${p.id}`, S.planDetailWebSchema);
    expect(after.version).toBe(r.version);
    expect(after.items.some((i) => i.id === r.items[0].id)).toBe(true);
    const bad = await fail(api.post(`/admin/plans/${p.id}/edit`, { ...body, version: after.version, sequence: [] }));
    expect(bad.status).toBe(400);
    // An order that leaves out a visit of the day is refused.
    const short = await fail(api.post(`/admin/plans/${p.id}/edit`, { version: after.version, reason: 'x', sequences: [{ date: freeDay, itemIds: [moved.id] }] }));
    expect(short.status).toBe(400);
    expect((await fail(api.post(`/admin/plans/${p.id}/edit`, { version: after.version, reason: 'x' }))).status).toBe(400);
  });
  it('impact sends the policy it applied; plan workflow states readable with plan.record.view', async () => {
    const p = await draftPlan();
    const imp = (await api.get(`/admin/plans/${p.id}/impact`)).data as { policy?: { allowDuplicateVisits: boolean; carryForwardEscalateAfter: number } };
    expect(imp.policy).toMatchObject({ allowDuplicateVisits: false, carryForwardEscalateAfter: 3 });
    const states = (await api.get('/admin/plans/states')).data as { code: string; category: string; labels: Record<string, string>; initial: boolean; terminal: boolean }[];
    expect(states.find((x) => x.code === 'CANCELLED')).toMatchObject({ category: 'CANCELLED', terminal: true });
    expect(states.find((x) => x.code === 'DRAFT')?.initial).toBe(true);
    expect(states.every((x) => typeof x.labels.en === 'string' && ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].includes(x.category))).toBe(true);
  });
  it('exception detail lists what the caller may do now (labels and needs) and the escalation limit', async () => {
    const open = await get('/admin/exceptions?status=OPEN&pageSize=100', z.array(S.exceptionRowSchema));
    const e = open.find((x) => x.planItemId)!;
    type Opt = { action: string; labels: Record<string, string>; reasonRequired: boolean; dateRequired: boolean; userRequired: boolean };
    const d = (await api.get(`/admin/exceptions/${e.id}`)).data as { availableActions: Opt[]; policy: { carryForwardEscalateAfter: number } };
    expect(d.availableActions.map((x) => x.action)).toEqual(expect.arrayContaining(['RESCHEDULE', 'CARRY_FORWARD', 'CANCEL', 'CLOSE']));
    expect(d.availableActions.find((x) => x.action === 'CANCEL')).toMatchObject({ labels: { en: 'Cancel the work' }, reasonRequired: true });
    expect(d.availableActions.find((x) => x.action === 'RESCHEDULE')?.dateRequired).toBe(true);
    expect(d.policy.carryForwardEscalateAfter).toBe(3);
    const noItem = open.find((x) => !x.planItemId);
    if (noItem) expect(((await api.get(`/admin/exceptions/${noItem.id}`)).data as { availableActions: Opt[] }).availableActions.map((x) => x.action)).not.toContain('RESCHEDULE');
  });
  it('exception counts in one call (every kind, escalated, mine, total) and actions on every row', async () => {
    const counts = (await api.get('/admin/exceptions/counts')).data as { status: string; byKind: Record<string, number>; escalated: number; mine: number; total: number };
    expect(counts.status).toBe('OPEN');
    expect(Object.keys(counts.byKind).sort()).toEqual([...S.EXCEPTION_KINDS].sort());
    const open = await get('/admin/exceptions?status=OPEN&pageSize=100', z.array(S.exceptionRowSchema));
    expect(counts.total).toBe(open.length);
    for (const k of S.EXCEPTION_KINDS) expect(counts.byKind[k]).toBe(open.filter((e) => e.kind === k).length);
    expect(counts.mine).toBe(open.filter((e) => e.ownerUserId === caller.userId).length);
    expect(counts.escalated).toBe(open.filter((e) => e.escalationLevel > 0).length);
    expect(open.every((e) => e.availableActions.length > 0)).toBe(true);
    const closed = await get('/admin/exceptions?status=CLOSED&pageSize=100', z.array(S.exceptionRowSchema));
    expect(closed.every((e) => e.availableActions.length === 0)).toBe(true);
    expect((await fail(api.get('/admin/exceptions/counts?status=NOPE'))).status).toBe(400);
  });
  it("plan detail carries the owner's policy; achievement for a date without a period is empty and creates nothing", async () => {
    const p = await draftPlan();
    expect(p.policy).toEqual({ maxVisitsPerDay: 20, allowDuplicateVisits: false, carryForwardEscalateAfter: 3, reapproveOnEdit: true });
    const imp = await get(`/admin/plans/${p.id}/impact`, S.planImpactSchema);
    expect(imp.waitingCarryForwards).toBe(0);
    const before = mockPlanningState().tenants.ten_nova.periods.length;
    const far = await get('/admin/targets/achievement?periodKind=MONTH&date=2031-03-15', S.achievementResultSchema);
    expect(far).toMatchObject({ periodId: null, periodStart: '2031-03-01', periodEnd: '2031-03-31', items: [], kpis: [], frozen: false });
    expect(mockPlanningState().tenants.ten_nova.periods.length).toBe(before);
  });
  it("a manager placed below the target's node sees only their share and below (viewerScope SHARE)", async () => {
    const month = (await months()).find((m) => m.startDate === '2026-12-01')!;
    const sales = (await get(`/admin/targets?periodId=${month.id}&pageSize=50`, z.array(S.targetRowSchema))).find((r) => r.typeCode === 'SALES')!;
    const kids = mockTreeNodes('ten_nova', REPORTING_TREE).filter((n) => n.parentId === sales.nodeId && n.status === 'ACTIVE');
    const ok = await put(`/admin/targets/${sales.id}/allocations`, { version: sales.version, allocations: kids.map((k) => ({ nodeId: k.id, value: 1000 })), reason: R }, S.targetDetailSchema);
    // Someone placed at a child node, with a scope narrower than the organization.
    const users = mockPlanningUsers();
    const mgr = users.find(
      (u) => kids.some((k) => mockReportingChain('ten_nova', u)[0]?.nodeId === k.id) && authzOf('ten_nova', u).permissions.includes('target.record.view') && authzOf('ten_nova', u).dataScope !== 'ORG',
    );
    expect(mgr, 'a manager placed below the target node').toBeTruthy();
    if (!mgr) return;
    const node = mockReportingChain('ten_nova', mgr)[0].nodeId;
    const mine = ok.allocations.find((a) => a.nodeId === node)!;
    caller = { tenantId: 'ten_nova', userId: mgr };
    const d = await get(`/admin/targets/${sales.id}`, S.targetDetailSchema);
    expect(d.viewerScope).toBe('SHARE');
    expect(d.value).toBe(1000);
    expect(d.myShare).toMatchObject({ allocationId: mine.id, nodeId: node, value: 1000, allocated: 0, remaining: 1000 });
    expect(d.allocatable.every((a) => (a.kind === 'NODE' ? mockTreeNodes('ten_nova', REPORTING_TREE).find((n) => n.id === a.nodeId)?.parentId === node : true))).toBe(true);
    const row = (await get(`/admin/targets?periodId=${month.id}&pageSize=50`, z.array(S.targetRowSchema))).find((r) => r.id === sales.id)!;
    expect(row).toMatchObject({ viewerScope: 'SHARE', value: 1000 });
  });
  it('P8-B4 planned move waits for approval when an org rule asks for it (mock rule flag); applied when approved', async () => {
    const runningWeek = (await plans('&kind=WEEK')).filter((r) => ['APPROVED', 'IN_PROGRESS'].includes(r.status));
    let plan: S.PlanDetailWeb | null = null;
    for (const r of runningWeek) {
      const d = await get(`/admin/plans/${r.id}`, S.planDetailWebSchema);
      if (d.items.some((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= '2026-12-16')) {
        plan = d;
        break;
      }
    }
    expect(plan, 'a running week with planned work').toBeTruthy();
    if (!plan) return;
    const item = plan.items.find((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= '2026-12-16')!;
    const to = mockPlanningUsers().find((u) => u !== plan.ownerUserId && u !== admin)!;
    mockSetMoveApprovalRule('ten_nova', true);
    try {
      const res = await post(`/admin/plans/${plan.id}/items/move`, { version: plan.version, action: 'REASSIGN', itemIds: [item.id], userId: to, reason: R }, S.planItemsMoveResultSchema);
      const row = res.moved[0];
      expect(row).toMatchObject({ kind: 'PLANNED_MOVE', status: 'OPEN' });
      expect(row.approvalRequestId).toBeTruthy();
      expect(row.pendingAction).toMatchObject({ action: 'REASSIGN', userId: to });
      // Nothing moved yet: the item is still planned, and a second move of it is refused.
      expect(res.plan.items.find((i) => i.id === item.id)?.state).toBe('PLANNED');
      const again = await fail(api.post(`/admin/plans/${plan.id}/items/move`, { version: res.plan.version, action: 'REASSIGN', itemIds: [item.id], userId: to, reason: R }));
      expect(again.status).toBe(409);
      const req = (await api.get(`/approvals/requests/${row.approvalRequestId}`)).data as { version: number; entityKey: string; action: string; steps: { approvers: { userId: string }[] }[] };
      expect(req).toMatchObject({ entityKey: 'carry_forward', action: 'reassign' });
      const approver = req.steps[0].approvers[0].userId;
      expect(approver).not.toBe(admin);
      caller = { tenantId: 'ten_nova', userId: approver };
      await api.post(`/approvals/requests/${row.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: req.version });
      caller = { tenantId: 'ten_nova', userId: admin };
      const after = await get(`/admin/plans/${plan.id}`, S.planDetailWebSchema);
      expect(after.items.find((i) => i.id === item.id)?.state).toBe('REASSIGNED');
      const ex = await get(`/admin/exceptions/${row.id}`, S.exceptionDetailSchema);
      expect(ex).toMatchObject({ status: 'ACTIONED', approvalRequestId: null });
    } finally {
      mockSetMoveApprovalRule('ten_nova', false);
      caller = { tenantId: 'ten_nova', userId: admin };
    }
  });
  it('P11-C49: approving a move to someone who left the range of who asked for it is refused (409 RECEIVER_NOT_AVAILABLE OUT_OF_SCOPE)', async () => {
    // a manager below the organization asks; the receiver is then moved out of that manager's part of the tree
    const mgr = mockPlanningUsers().find((u) => {
      const a = authzOf('ten_nova', u);
      return a.permissions.includes('exception.record.action') && a.permissions.includes('plan.record.view') && mockVisibleUsers('ten_nova', u, 'exception.record.action') !== 'ALL';
    });
    expect(mgr, 'a manager with exception.record.action below the organization').toBeTruthy();
    if (!mgr) return;
    const team = mockVisibleUsers('ten_nova', mgr, 'exception.record.action') as Set<string>;
    const mine = (await plans('&kind=WEEK')).filter((r) => ['APPROVED', 'IN_PROGRESS'].includes(r.status) && r.ownerUserId !== null && team.has(r.ownerUserId) && r.ownerUserId !== mgr);
    let plan: S.PlanDetailWeb | null = null;
    for (const r of mine) {
      const d = await get(`/admin/plans/${r.id}`, S.planDetailWebSchema);
      if (d.items.some((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= '2026-12-16')) {
        plan = d;
        break;
      }
    }
    expect(plan, 'a running week of the team with planned work').toBeTruthy();
    if (!plan) return;
    const item = plan.items.find((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= '2026-12-16')!;
    const to = [...team].find((u) => u !== plan.ownerUserId && u !== mgr)!;
    expect(to, 'another person of the team').toBeTruthy();
    const home = mockReportingChain('ten_nova', mgr)[0]!.nodeId;
    const outside = mockTreeNodes('ten_nova', REPORTING_TREE).find((n) => n.status === 'ACTIVE' && !mockSubtreeNodeIds('ten_nova', home).has(n.id))!;
    expect(outside, 'a node outside the manager’s part of the tree').toBeTruthy();
    const back = mockReportingChain('ten_nova', to)[0]!.nodeId;
    let moved = false;
    mockSetMoveApprovalRule('ten_nova', true);
    try {
      caller = { tenantId: 'ten_nova', userId: mgr };
      const res = await post(`/admin/plans/${plan.id}/items/move`, { version: plan.version, action: 'REASSIGN', itemIds: [item.id], userId: to, reason: R }, S.planItemsMoveResultSchema);
      const row = res.moved[0];
      expect(row).toMatchObject({ kind: 'PLANNED_MOVE', status: 'OPEN' });
      caller = { tenantId: 'ten_nova', userId: admin };
      await api.post(`/admin/employees/${to}/transfer`, { reporting: { toNodeId: outside.id }, reassignments: [], reason: R });
      moved = true;
      expect(mockVisibleUsers('ten_nova', mgr, 'exception.record.action') === 'ALL' || !(mockVisibleUsers('ten_nova', mgr, 'exception.record.action') as Set<string>).has(to)).toBe(true);
      const req = (await api.get(`/approvals/requests/${row.approvalRequestId}`)).data as { version: number; steps: { approvers: { userId: string }[] }[] };
      caller = { tenantId: 'ten_nova', userId: req.steps[0].approvers.find((x) => x.userId !== mgr)!.userId };
      const refused = await fail(api.post(`/approvals/requests/${row.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: req.version }));
      expect(refused).toMatchObject({ status: 409, details: { reason: 'RECEIVER_NOT_AVAILABLE', userId: to, why: 'OUT_OF_SCOPE' } });
      caller = { tenantId: 'ten_nova', userId: admin };
      expect((await get(`/admin/plans/${plan.id}`, S.planDetailWebSchema)).items.find((i) => i.id === item.id)?.state).toBe('PLANNED');
    } finally {
      mockSetMoveApprovalRule('ten_nova', false);
      caller = { tenantId: 'ten_nova', userId: admin };
      // the later tests count on the tree as seeded
      if (moved) await api.post(`/admin/employees/${to}/transfer`, { reporting: { toNodeId: back }, reassignments: [], reason: R });
    }
  });
  it('§11.10 B5: a plan request is Submit (Submitted → Approved), titled "<owner> · <ISO week>", with the period in its snapshot', async () => {
    const draft = (await plans('&kind=WEEK&status=DRAFT')).find((r) => r.itemCount > 0)!;
    const sub = await post(`/admin/plans/${draft.id}/transitions`, { action: 'submit', version: draft.version }, S.planDetailWebSchema);
    expect(sub.approvalRequestId).toBeTruthy();
    const req = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${sub.approvalRequestId}`)).data);
    expect(req).toMatchObject({ entityKey: 'plan', action: 'submit', fromState: 'SUBMITTED', toState: 'APPROVED' });
    expect(req.title).toMatch(/ · \d{4}-W\d{2}$/);
    expect(req.record.data).toMatchObject({ kind: 'WEEK', periodStart: sub.periodStart, periodEnd: sub.periodEnd });
    expect(req.title.endsWith(String(req.record.data.periodLabel))).toBe(true);
  });
});

describe('§11.9 own daily plans (mock = server rules)', () => {
  const approverOf = (requestId: string) => mockPlanningState().tenants.ten_nova.approvals.find((a) => a.id === requestId)!.approverIds[0];
  const ownWaiting = async () => (await plans('&kind=DAY&status=SUBMITTED')).filter((r) => S.madeByOwner(r));
  it("§11.9.6 seeded own plans wait in the manager's approvals inbox; approving there publishes at once; on the plan → APPROVAL_PENDING", async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const waiting = await ownWaiting();
    expect(waiting.length).toBeGreaterThan(0);
    for (const r of waiting) {
      expect([r.pendingApproval, r.lockedReason, r.statusCategory]).toEqual([true, 'PENDING_APPROVAL', 'OPEN']);
      expect(r.approvalRequestId).toBeTruthy();
      expect(S.waitsOnPlan(r)).toBe(false);
    }
    const [a, b] = waiting;
    const approver = approverOf(a.approvalRequestId!);
    expect(approver).not.toBe(a.ownerUserId);
    caller = { tenantId: 'ten_nova', userId: approver };
    const direct = await fail(api.post(`/admin/plans/${a.id}/transitions`, { action: 'approve', version: a.version }));
    expect([direct.status, (direct.details as unknown as { reason: string }).reason]).toEqual([409, 'APPROVAL_PENDING']);
    const inbox = (await api.get('/approvals/inbox?box=mine')).data as { id: string; ruleKey: string; entityKey: string }[];
    expect(inbox.find((x) => x.id === a.approvalRequestId)).toMatchObject({ ruleKey: 'plan_daily_own', entityKey: 'plan' });
    const req = (await api.get(`/approvals/requests/${a.approvalRequestId}`)).data as { version: number };
    await api.post(`/approvals/requests/${a.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: req.version });
    caller = { tenantId: 'ten_nova', userId: admin };
    const done = await get(`/admin/plans/${a.id}`, S.planDetailWebSchema);
    expect([done.statusCategory, done.pendingApproval]).toEqual(['IN_PROGRESS', false]);
    expect(done.publishedAt).not.toBeNull();
    expect(done.items.every((i) => i.itemType !== 'VISIT' || i.visitId)).toBe(true);
    expect(done.actions.some((x) => x.action === 'publish')).toBe(false);
    if (b) {
      caller = { tenantId: 'ten_nova', userId: approverOf(b.approvalRequestId!) };
      const r2 = (await api.get(`/approvals/requests/${b.approvalRequestId}`)).data as { version: number };
      await api.post(`/approvals/requests/${b.approvalRequestId}/actions`, { action: 'REJECT', operationId: crypto.randomUUID(), version: r2.version, comment: 'Visit the new outlets first' });
      caller = { tenantId: 'ten_nova', userId: admin };
      const rej = await get(`/admin/plans/${b.id}`, S.planDetailWebSchema);
      expect([rej.status, rej.statusCategory, rej.publishedAt]).toEqual(['REJECTED', 'CANCELLED', null]);
    }
  });
  it('§11.9.6 an own plan whose day passed undecided is closed by the system (DAY_PASSED, no actor, no actions)', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const rows = (await plans('&kind=DAY')).filter((r) => S.madeByOwner(r) && r.statusCategory === 'CANCELLED' && !r.publishedAt);
    const details = await Promise.all(rows.map((r) => get(`/admin/plans/${r.id}`, S.planDetailWebSchema)));
    const expired = details.filter((d) => expiredOf(d));
    expect(expired.length).toBe(1);
    const p = expired[0];
    expect(p.periodStart < '2026-12-16').toBe(true);
    expect([p.status, p.pendingApproval, p.approvalRequestId]).toEqual(['CANCELLED', false, null]);
    expect(p.actions.filter((x) => ['approve', 'reject', 'publish'].includes(x.action))).toEqual([]);
    const last = [...p.versions].sort((x, y) => y.version - x.version)[0];
    expect([last.action, last.reason, last.actorUserId ?? null]).toEqual(['CANCEL', 'DAY_PASSED', null]);
    expect(versionReasonText('DAY_PASSED')).toMatch(/day passed/);
    expect(versionReasonText('Too many visits')).toBe('Too many visits');
    // an unknown reason of a system entry never shows as a code; a person's comment stays as written
    expect(versionReasonText('SOME_NEW_REASON', { actorUserId: null, action: 'CANCEL' })).toBe('Closed by the system');
    expect(versionReasonText('SOME_NEW_REASON', { actorUserId: null, action: 'PUBLISH' })).toBe('Done by the system');
    expect(versionReasonText('SOME_NEW_REASON', { actorUserId: 'u1', action: 'CANCEL' })).toBe('SOME_NEW_REASON');
    expect(versionReasonText('Visit the new outlets first', { actorUserId: 'u1', action: 'REJECT' })).toBe('Visit the new outlets first');
  });
  it('an organization without the rule: the own plan waits on the plan and is decided there', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    mockSetOwnDayRule('ten_nova', false);
    try {
      const t = mockPlanningState().tenants.ten_nova;
      const own = t.plans.find((p) => p.kind === 'DAY' && p.status === 'SUBMITTED' && p.createdBy === p.ownerUserId && p.approvalId)!;
      if (!own) return;
      // stand-in for a submit under no rule: the request is not there
      const a = t.approvals.find((x) => x.id === own.approvalId)!;
      a.status = 'CANCELLED';
      own.approvalId = null;
      const row = (await plans('&kind=DAY&status=SUBMITTED')).find((r) => r.id === own.id)!;
      expect([row.pendingApproval, row.lockedReason]).toEqual([false, 'SUBMITTED']);
      expect(S.waitsOnPlan(row)).toBe(true);
      const done = await post(`/admin/plans/${own.id}/transitions`, { action: 'approve', version: row.version }, S.planDetailWebSchema);
      expect([done.statusCategory, done.publishedAt === null]).toEqual(['IN_PROGRESS', false]);
    } finally {
      mockSetOwnDayRule('ten_nova', true);
    }
  });
  it('§11.9.7 ownPlan is "mine"; origin tells the manager; canDecide only for the approver of the waiting request', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const [w] = await ownWaiting();
    expect([w.origin, w.ownPlan, w.canDecide]).toEqual(['OWN', false, false]);
    const approver = approverOf(w.approvalRequestId!);
    caller = { tenantId: 'ten_nova', userId: approver };
    const asApprover = (await plans('&kind=DAY&status=SUBMITTED')).find((r) => r.id === w.id)!;
    expect(asApprover.canDecide).toBe(true);
    expect((await get(`/admin/plans/${w.id}`, S.planDetailWebSchema)).canDecide).toBe(true);
    caller = { tenantId: 'ten_nova', userId: w.ownerUserId! };
    const mine = (await plans('&kind=DAY&status=SUBMITTED')).find((r) => r.id === w.id);
    if (mine) expect([mine.ownPlan, mine.canDecide]).toEqual([true, false]);
  });
  it('§11.9.7 M1: an own plan is never published before approval (no action; 409 APPROVAL_REQUIRED; daily publish leaves it)', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const [w] = await ownWaiting();
    const t = mockPlanningState().tenants.ten_nova;
    const m = t.plans.find((p) => p.id === w.id)!;
    // a draft own plan (withdrawn on the phone)
    t.approvals.find((a) => a.id === m.approvalId)!.status = 'CANCELLED';
    m.approvalId = null;
    m.status = 'DRAFT';
    const d = await get(`/admin/plans/${w.id}`, S.planDetailWebSchema);
    expect(d.actions.map((x) => x.action)).not.toContain('publish');
    const pub = await fail(api.post(`/admin/plans/${w.id}/transitions`, { action: 'publish', version: d.version }));
    expect([pub.status, pub.code, (pub.details as unknown as { reason: string }).reason]).toEqual([409, 'INVALID_TRANSITION', 'APPROVAL_REQUIRED']);
    const res = (await api.post('/admin/planning/daily/publish', { date: d.periodStart, planIds: [w.id] })).data as { planIds: string[] };
    expect(res.planIds).not.toContain(w.id);
  });
  it("§11.9.7 H1: approving a weekly plan closes the owner's own daily plans of that week (WEEK_PLAN_COVERS, request cancelled)", async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const [w] = await ownWaiting();
    const own = await get(`/admin/plans/${w.id}`, S.planDetailWebSchema);
    let week = await post('/admin/plans', { kind: 'WEEK', date: own.periodStart, ownerUserId: own.ownerUserId }, S.planDetailWebSchema);
    if (!week.items.length)
      week = await post(`/admin/plans/${week.id}/items`, { items: [{ itemType: 'VISIT', customerId: own.items[0].customerId, date: own.periodStart }], version: week.version }, S.planDetailWebSchema);
    const sub = await post(`/admin/plans/${week.id}/transitions`, { action: 'submit', version: week.version }, S.planDetailWebSchema);
    if (sub.approvalRequestId) {
      caller = { tenantId: 'ten_nova', userId: approverOf(sub.approvalRequestId) };
      const req = (await api.get(`/approvals/requests/${sub.approvalRequestId}`)).data as { version: number };
      await api.post(`/approvals/requests/${sub.approvalRequestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: req.version });
      caller = { tenantId: 'ten_nova', userId: admin };
    } else await post(`/admin/plans/${week.id}/transitions`, { action: 'approve', version: sub.version }, S.planDetailWebSchema);
    const after = await get(`/admin/plans/${w.id}`, S.planDetailWebSchema);
    expect([after.status, after.pendingApproval]).toEqual(['CANCELLED', false]);
    expect(systemCancelOf(after)).toBe('WEEK_PLAN_COVERS');
    expect(mockPlanningState().tenants.ten_nova.approvals.find((a) => a.id === w.approvalRequestId)).toMatchObject({ status: 'CANCELLED', comment: 'WEEK_PLAN_COVERS' });
    expect(versionReasonText('WEEK_PLAN_COVERS')).toMatch(/weekly plan/);
  });
  it('a daily plan a manager made is not own; weekly plans are not own', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const day = (await plans('&kind=DAY')).find((r) => !S.madeByOwner(r));
    if (day) expect([day.ownPlan, S.madeByOwner(day)]).toEqual([false, false]);
    const weekly = (await plans('&kind=WEEK')).find((r) => r.ownerUserId && r.ownerUserId !== admin);
    expect(weekly?.ownPlan).toBe(false);
  });
});
