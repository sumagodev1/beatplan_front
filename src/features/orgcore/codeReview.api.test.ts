/**
 * Phase 7 client code review (PHASE7_CODE_REVIEW_CLIENTS) web fixes, data layer:
 * - M5: boundary listing follows `hasMore`, keeps only the drawn nodes and reports `capped` past the page limit.
 * - L7: the beat "add customers" search filters every active status on the server and returns up to the limit.
 * - M6: import polling backs off (0.5 s → 10 s), pauses while the tab is hidden, retries transient errors.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { tenantAuth } from '@/auth';
import { ApiError } from '@/api/errors';
import { customersApi, importsApi, searchActiveCustomers, territoryApi } from './api';
import type { ImportJob } from './schemas';
import { pollDelay, POLL_MAX_MS, useImportJob } from './useImportJob';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const boundary = (nodeId: string) => ({ nodeId, code: nodeId, name: nodeId, source: 'DRAWN', version: 1, areaKm2: 1, vertexCount: 4, geometry: null, updatedAt: '2026-12-01T00:00:00.000Z' });

describe('M5: territory boundaries', () => {
  const pages = (n: number, per: number) => {
    const get = vi.spyOn(tenantAuth.client, 'get').mockImplementation(async (_path, opts) => {
      const q = (opts as { query: { page: number; pageSize: number } }).query;
      const rows = Array.from({ length: per }, (_, i) => boundary(`N${q.page}-${i}`));
      return { data: rows, pagination: { page: q.page, pageSize: q.pageSize, total: n * per, hasMore: q.page < n } } as never;
    });
    return get;
  };

  it('follows the pages and keeps only the drawn nodes; stops once every drawn node is found', async () => {
    const get = pages(3, 2);
    const res = await territoryApi.boundaries({ nodeIds: new Set(['N1-0', 'N2-1']) });
    expect(res).toEqual({ rows: [expect.objectContaining({ nodeId: 'N1-0' }), expect.objectContaining({ nodeId: 'N2-1' })], capped: false });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('reports capped when pages are left unread', async () => {
    const get = pages(10, 2);
    const res = await territoryApi.boundaries({ nodeIds: new Set(['N9-0']), maxPages: 3 });
    expect(res.capped).toBe(true);
    expect(res.rows).toEqual([]);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('an empty level asks for nothing', async () => {
    const get = pages(1, 2);
    expect(await territoryApi.boundaries({ nodeIds: new Set() })).toEqual({ rows: [], capped: false });
    expect(get).not.toHaveBeenCalled();
  });
});

describe('M6: import polling', () => {
  const job = (status: ImportJob['status']) => ({ id: 'j1', status }) as ImportJob;

  it('backs off from 0.5 s to a 10 s cap', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(pollDelay)).toEqual([500, 1000, 2000, 4000, 8000, POLL_MAX_MS, POLL_MAX_MS]);
  });

  it('polls with growing gaps while busy and stops when done', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(importsApi, 'get').mockResolvedValue(job('IMPORTING'));
    renderHook(() => useImportJob('j1'));
    await act(async () => {});
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(get).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(get).toHaveBeenCalledTimes(2);
    get.mockResolvedValue(job('DONE'));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(get).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('pauses while the tab is hidden and resumes when shown', async () => {
    vi.useFakeTimers();
    let hidden = true;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const get = vi.spyOn(importsApi, 'get').mockResolvedValue(job('VALIDATING'));
    renderHook(() => useImportJob('j1'));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(get).toHaveBeenCalledTimes(1);
    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('retries transient errors before showing one; a client error shows at once', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(importsApi, 'get').mockRejectedValue(new ApiError({ code: 'INTERNAL', message: 'x', status: 503 }));
    const { result } = renderHook(() => useImportJob('j1'));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(get).toHaveBeenCalledTimes(4);
    expect(result.current.error).toBeTruthy();

    get.mockReset().mockRejectedValue(new ApiError({ code: 'NOT_FOUND', message: 'x', status: 404 }));
    const second = renderHook(() => useImportJob('j2'));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(get).toHaveBeenCalledTimes(1);
    expect(second.result.current.error).toBeTruthy();
  });
});

describe('L7: beat customer search', () => {
  it('asks the server once per active status and merges by name up to the limit', async () => {
    const mk = (id: string, name: string, status: string) => ({ id, name, status }) as never;
    const list = vi.spyOn(customersApi, 'list').mockImplementation(async (q) => ({
      rows: q?.status === 'ACTIVE' ? [mk('a', 'Zeta', 'ACTIVE'), mk('b', 'Alpha', 'ACTIVE')] : [mk('c', 'Mid', 'PROSPECT'), mk('b', 'Alpha', 'ACTIVE')],
      page: 1,
      pageSize: 10,
      total: 2,
      hasMore: false,
    }));
    const rows = await searchActiveCustomers(['ACTIVE', 'PROSPECT'], { q: 'sh' }, 2);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls.map((c) => c[0]?.status)).toEqual(['ACTIVE', 'PROSPECT']);
    expect(rows.map((r) => r.name)).toEqual(['Alpha', 'Mid']);
  });
});
