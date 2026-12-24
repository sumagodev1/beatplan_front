/**
 * §11.9 calls (code review H4, H3, L3): the transactional edit is one write with the reason and the attempt key (a
 * failure is the server's — nothing partial, nothing retried another way); the plan states and the exception counts
 * are one call each, in the server's shapes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';

const client = { post: vi.fn(), get: vi.fn() };
vi.mock('@/auth', () => ({ tenantAuth: { client } }));

const { savePlanEdit, planWorkflowStates, openExceptionCounts } = await import('./adapters');
import type { PlanDetailWeb } from './schemas';

const plan = (version: number) => ({ id: 'p1', version, items: [] }) as unknown as PlanDetailWeb;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('savePlanEdit', () => {
  const body = {
    version: 3,
    reason: 'Moved a shop',
    remove: ['a'],
    update: [{ id: 'b', patch: { date: '2026-12-15' } }],
    add: [{ itemType: 'VISIT' as const, customerId: 'c9', date: '2026-12-15' }],
    sequences: [{ date: '2026-12-15', itemIds: ['b', 'add:0'] }],
  };
  it('one POST to the edit endpoint with the attempt key, the reason and the full day order', async () => {
    client.post.mockResolvedValue({ data: plan(4) });
    const r = await savePlanEdit(plan(3), body, 'key-1');
    expect(r.version).toBe(4);
    expect(client.post).toHaveBeenCalledTimes(1);
    expect(client.post).toHaveBeenCalledWith('/admin/plans/p1/edit', body, expect.objectContaining({ headers: { 'Idempotency-Key': 'key-1' } }));
  });
  it("a refusal is the server's answer as is (all or nothing)", async () => {
    client.post.mockRejectedValue(new ApiError({ code: 'VERSION_CONFLICT', status: 409, message: 'stale' }));
    await expect(savePlanEdit(plan(3), body, 'k')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(client.post).toHaveBeenCalledTimes(1);
  });
});

describe('plan states and exception counts', () => {
  it('plan states from GET /admin/plans/states (one entry per code across workflow versions)', async () => {
    client.get.mockResolvedValueOnce({
      data: [
        { code: 'DRAFT', labels: { en: 'Draft' }, category: 'OPEN', initial: true, terminal: false, version: 2 },
        { code: 'DRAFT', labels: { en: 'Draft (v1)' }, category: 'OPEN', initial: true, terminal: false, version: 1 },
        { code: 'CANCELLED', labels: { en: 'Cancelled' }, category: 'CANCELLED', initial: false, terminal: true, version: 2 },
      ],
    });
    expect(await planWorkflowStates()).toEqual([
      { code: 'DRAFT', labels: { en: 'Draft' }, category: 'OPEN', initial: true, terminal: false },
      { code: 'CANCELLED', labels: { en: 'Cancelled' }, category: 'CANCELLED', initial: false, terminal: true },
    ]);
    expect(client.get).toHaveBeenCalledWith('/admin/plans/states', expect.anything());
  });
  it('counts in one call: every kind present (0 when none), escalated, mine and total', async () => {
    client.get.mockResolvedValueOnce({ data: { status: 'OPEN', byKind: { MISSED: 2 }, escalated: 1, mine: 1, total: 2 } });
    expect(await openExceptionCounts()).toEqual({ byKind: { MISSED: 2, PENDING: 0, ABSENCE: 0, PRESENT_NO_VISIT: 0, PLANNED_MOVE: 0 }, mine: 1, escalated: 1, total: 2 });
    expect(client.get).toHaveBeenCalledWith('/admin/exceptions/counts', expect.objectContaining({ query: { status: 'OPEN' } }));
  });
  it('a failing counts call is an error, not a guess', async () => {
    client.get.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', status: 403, message: 'no' }));
    await expect(openExceptionCounts()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
