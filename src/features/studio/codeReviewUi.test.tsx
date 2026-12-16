/**
 * Phase 6 client code review, screen side: bulk operation ids frozen when the dialog opens (M5), studio caches
 * dropped when the organization's config version moves (M3), a stale record version in the transition dialog (L5),
 * bulk item errors keep their real status (L6).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/api/errors';
import { useServerTerms } from '@/store/serverTerms';
import type { ApprovalInboxItem } from './schemas';

const bulk = vi.fn();
const mine = vi.fn();
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, approvalsApi: { ...real.approvalsApi, bulk: (...a: unknown[]) => bulk(...a) }, terminologyApi: { ...real.terminologyApi, mine: (...a: unknown[]) => mine(...a) } };
});

const { BulkDialog, statusOfCode } = await import('@/features/approvals/Inbox');
const { refreshTerminology } = await import('./terminologySync');
const { useStudioEpoch } = await import('./hooks');
const { isStaleRecord } = await import('./RecordsWorkspace');

afterEach(() => {
  bulk.mockReset();
  mine.mockReset();
  useServerTerms.setState({ data: null });
});

const item = (id: string, version: number): ApprovalInboxItem =>
  ({ id, version, title: `Request ${id}`, status: 'PENDING', entityKey: 'asset', action: 'activate', toState: 'ACTIVE', requester: { id: 'u', name: 'U' }, step: { index: 0, count: 1, mode: 'ANY', dueAt: null, overdue: false }, createdAt: '2026-12-16T00:00:00Z' }) as unknown as ApprovalInboxItem;

describe('M5: bulk operation ids are frozen when the dialog opens', () => {
  it('a retry after a lost answer sends the same ids and versions, whatever the list re-renders', async () => {
    bulk.mockRejectedValueOnce(new ApiError({ code: 'TIMEOUT', message: 'timeout', status: 0 })).mockResolvedValueOnce({ results: [{ requestId: 'a', ok: true, status: 'APPROVED', error: null }, { requestId: 'b', ok: true, status: 'APPROVED', error: null }] });
    const { rerender } = render(<BulkDialog action="APPROVE" items={[item('a', 1), item('b', 3)]} onClose={() => undefined} />);
    fireEvent.click(screen.getByTestId('ai-bulk-confirm'));
    await waitFor(() => expect(bulk).toHaveBeenCalledTimes(1));
    // the list re-renders with a new array (and even newer versions): the dialog keeps its snapshot
    rerender(<BulkDialog action="APPROVE" items={[item('a', 2), item('b', 4)]} onClose={() => undefined} />);
    await waitFor(() => expect((screen.getByTestId('ai-bulk-confirm') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('ai-bulk-confirm'));
    await waitFor(() => expect(bulk).toHaveBeenCalledTimes(2));
    const [first, second] = bulk.mock.calls.map((c) => (c[0] as { items: unknown[] }).items);
    expect(second).toEqual(first);
    expect(first).toEqual([expect.objectContaining({ requestId: 'a', version: 1 }), expect.objectContaining({ requestId: 'b', version: 3 })]);
    await waitFor(() => expect(screen.getByTestId('ai-bulk-results')).toBeTruthy());
  });

  it('L6: bulk item errors keep their status', () => {
    expect(statusOfCode('NOT_FOUND')).toBe(404);
    expect(statusOfCode('FORBIDDEN')).toBe(403);
    expect(statusOfCode('CONFLICT')).toBe(409);
  });
});

describe('M3: a moved config version drops the studio caches', () => {
  it('first load keeps them; a configVersion change invalidates', async () => {
    const answer = (configVersion: number) => ({ language: 'en', fallbackLanguage: 'en', version: 1, configVersion, terms: {}, labels: {} });
    mine.mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(5));
    const e0 = useStudioEpoch.getState().epoch;
    await refreshTerminology('ten_x', true);
    expect(useStudioEpoch.getState().epoch).toBe(e0);
    await refreshTerminology('ten_x', true);
    expect(useStudioEpoch.getState().epoch).toBe(e0);
    await refreshTerminology('ten_x', true);
    expect(useStudioEpoch.getState().epoch).toBe(e0 + 1);
  });
});

describe('L5: the transition dialog recognizes a stale record version', () => {
  it('VERSION_CONFLICT and PENDING_APPROVAL are stale; other conflicts are not', () => {
    expect(isStaleRecord(new ApiError({ code: 'CONFLICT', message: '', status: 409, details: { reason: 'VERSION_CONFLICT' } }))).toBe(true);
    expect(isStaleRecord(new ApiError({ code: 'CONFLICT', message: '', status: 409, details: { reason: 'PENDING_APPROVAL' } }))).toBe(true);
    expect(isStaleRecord(new ApiError({ code: 'CONFLICT', message: '', status: 409, details: { reason: 'OPERATION_ID_REUSED' } }))).toBe(false);
    expect(isStaleRecord(new Error('x'))).toBe(false);
  });
});
