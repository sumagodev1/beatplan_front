/**
 * §11.9 adapters against a server with and without the new routes (code review H4, H3, L3): the transactional edit is
 * one write with the reason; an older server gets the ordered item calls, a partial failure names what was applied,
 * a day whose order cannot be matched is an error (never skipped); workflow states and exception counts fall back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';

const client = { post: vi.fn(), get: vi.fn() };
vi.mock('@/auth', () => ({ tenantAuth: { client } }));
const plansApi = { get: vi.fn(), removeItems: vi.fn(), updateItems: vi.fn(), addItems: vi.fn(), sequence: vi.fn() };
const exceptionsApi = { list: vi.fn() };
vi.mock('./api', () => ({ plansApi, exceptionsApi }));
const workflowsApi = { get: vi.fn() };
vi.mock('@/features/studio/api', () => ({ workflowsApi }));

const { savePlanEdit, PartialSaveError, resetEditRouteProbe, resetCountsRouteProbe, planWorkflowStates, openExceptionCounts } = await import('./adapters');
import type { PlanDetailWeb } from './schemas';

const item = (id: string, date: string, sequence: number) => ({ id, date, sequence, itemType: 'VISIT' });
const plan = (version: number, items: ReturnType<typeof item>[]) => ({ id: 'p1', version, items }) as unknown as PlanDetailWeb;
const missing = () => new ApiError({ code: 'NOT_FOUND', status: 404, message: 'no route' });

beforeEach(() => {
  vi.clearAllMocks();
  resetEditRouteProbe();
  resetCountsRouteProbe();
});

describe('savePlanEdit', () => {
  const body = {
    version: 3,
    reason: 'Moved a shop',
    remove: ['a'],
    update: [{ id: 'b', patch: { date: '2026-12-15' } }],
    add: [{ itemType: 'VISIT' as const, customerId: 'c9', date: '2026-12-15' }],
    sequences: [] as { date: string; itemIds: string[] }[],
  };
  it('uses the transactional endpoint with the attempt key and the reason', async () => {
    client.post.mockResolvedValue({ data: plan(4, []) });
    const r = await savePlanEdit(plan(3, [item('a', '2026-12-14', 1), item('b', '2026-12-14', 2)]), body, 'key-1');
    expect(r.version).toBe(4);
    expect(client.post).toHaveBeenCalledWith('/admin/plans/p1/edit', body, expect.objectContaining({ headers: { 'Idempotency-Key': 'key-1' } }));
    expect(plansApi.removeItems).not.toHaveBeenCalled();
  });
  it('older server: ordered calls, the reason on the added items, order applied per day', async () => {
    client.post.mockRejectedValue(missing());
    plansApi.get.mockResolvedValue(plan(3, []));
    plansApi.removeItems.mockResolvedValue(plan(4, [item('b', '2026-12-14', 1)]));
    plansApi.updateItems.mockResolvedValue(plan(5, [item('b', '2026-12-15', 1)]));
    plansApi.addItems.mockResolvedValue(plan(6, [item('n1', '2026-12-15', 1), item('b', '2026-12-15', 2)]));
    plansApi.sequence.mockResolvedValue(plan(7, [item('b', '2026-12-15', 1), item('n1', '2026-12-15', 2)]));
    const r = await savePlanEdit(plan(3, [item('a', '2026-12-14', 1), item('b', '2026-12-14', 2)]), { ...body, sequences: [{ date: '2026-12-15', itemIds: ['b', 'add:0'] }] }, 'k');
    expect(r.version).toBe(7);
    expect(plansApi.updateItems).toHaveBeenCalledWith('p1', { items: [{ id: 'b', patch: { date: '2026-12-15' } }], version: 4 });
    expect(plansApi.addItems).toHaveBeenCalledWith('p1', expect.objectContaining({ version: 5, reason: 'Moved a shop' }));
    expect(plansApi.sequence).toHaveBeenCalledWith('p1', { date: '2026-12-15', itemIds: ['b', 'n1'], version: 6 });
    // Probed once: the next save goes straight to the item calls.
    plansApi.removeItems.mockResolvedValue(plan(8, []));
    await savePlanEdit(plan(7, [item('a', '2026-12-14', 1)]), { ...body, update: [], add: [] }, 'k2');
    expect(client.post).toHaveBeenCalledTimes(1);
  });
  it('a failure after the first write names the applied steps', async () => {
    client.post.mockRejectedValue(missing());
    plansApi.get.mockResolvedValue(plan(3, []));
    plansApi.removeItems.mockResolvedValue(plan(4, []));
    plansApi.updateItems.mockRejectedValue(new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: 'bad' }));
    const e = await savePlanEdit(plan(3, [item('a', '2026-12-14', 1)]), body, 'k').catch((x) => x);
    expect(e).toBeInstanceOf(PartialSaveError);
    expect(e.applied).toEqual(['remove']);
  });
  it('a day order that cannot be matched is an error, never skipped', async () => {
    client.post.mockRejectedValue(missing());
    plansApi.get.mockResolvedValue(plan(3, []));
    plansApi.removeItems.mockResolvedValue(plan(4, [item('b', '2026-12-14', 1), item('z', '2026-12-14', 2)]));
    const e = await savePlanEdit(plan(3, [item('a', '2026-12-14', 1), item('b', '2026-12-14', 2)]), { ...body, update: [], add: [], sequences: [{ date: '2026-12-14', itemIds: ['b'] }] }, 'k').catch((x) => x);
    expect(e).toBeInstanceOf(PartialSaveError);
    expect((e.cause as ApiError).details).toMatchObject({ reason: 'SEQUENCE_MISMATCH' });
  });
  it('a 404 because the plan itself is gone is not taken for an older server', async () => {
    client.post.mockRejectedValue(missing());
    plansApi.get.mockRejectedValue(missing());
    await expect(savePlanEdit(plan(3, []), body, 'k')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(plansApi.removeItems).not.toHaveBeenCalled();
  });
});

describe('workflow states and exception counts', () => {
  it('plan workflow from the planning route, else Studio when readable, else none', async () => {
    client.get.mockResolvedValueOnce({ data: [{ code: 'DRAFT', labels: { en: 'Draft' }, category: 'OPEN', initial: true, terminal: false, version: 1 }] });
    expect(await planWorkflowStates(false)).toEqual([{ code: 'DRAFT', labels: { en: 'Draft' }, category: 'OPEN' }]);
    expect(client.get).toHaveBeenCalledWith('/admin/plans/states', expect.anything());
    client.get.mockRejectedValue(missing());
    expect(await planWorkflowStates(false)).toEqual([]);
    workflowsApi.get.mockResolvedValue({ published: { states: [{ code: 'X', labels: { en: 'X' }, category: 'DONE' }] } });
    expect(await planWorkflowStates(true)).toEqual([{ code: 'X', labels: { en: 'X' }, category: 'DONE' }]);
  });
  it('counts in one call, else one list total per kind', async () => {
    client.get.mockResolvedValueOnce({ data: { byKind: { MISSED: 2 }, mine: 1 } });
    expect(await openExceptionCounts()).toEqual({ byKind: { MISSED: 2, PENDING: 0, ABSENCE: 0, PRESENT_NO_VISIT: 0 }, mine: 1 });
    resetCountsRouteProbe();
    client.get.mockReset();
    client.get.mockRejectedValue(missing());
    exceptionsApi.list.mockResolvedValue({ total: 4, rows: [] });
    const r = await openExceptionCounts();
    expect(r.mine).toBe(4);
    expect(exceptionsApi.list).toHaveBeenCalledTimes(5);
    // Asked once: the next load goes straight to the list totals.
    await openExceptionCounts();
    expect(client.get).toHaveBeenCalledTimes(1);
  });
});
