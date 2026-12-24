/**
 * Review of 7a045ee: bulk approvals A (answer lost), B (answer lost), back to A — the second A sends the items' ids of
 * the first A, so no request is decided twice with two comments.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { approvalsApi } from '@/features/studio/api';
import { BulkDialog } from './Inbox';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const item = (id: string) => ({ id, version: 1, title: `Request ${id}`, entityKey: 'expense', entityLabels: { en: 'Expense' }, status: 'PENDING', period: null }) as never;

describe('bulk decision after lost answers', () => {
  it('A, B, A: the second A uses the ids of the first', async () => {
    const lost = () => new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'lost' });
    const bulk = vi.spyOn(approvalsApi, 'bulk').mockRejectedValue(lost());
    render(
      <MemoryRouter>
        <BulkDialog action="APPROVE" items={[item('r1'), item('r2')]} onClose={() => undefined} />
      </MemoryRouter>,
    );
    const send = async (comment: string, n: number) => {
      fireEvent.change(screen.getByTestId('ai-bulk-comment'), { target: { value: comment } });
      fireEvent.click(screen.getByTestId('ai-bulk-confirm'));
      await waitFor(() => expect(bulk).toHaveBeenCalledTimes(n));
    };
    await send('A', 1);
    await send('B', 2);
    await send('A', 3);
    const ids = (call: number) => bulk.mock.calls[call][0].items.map((i: { operationId: string }) => i.operationId);
    expect(ids(1)).not.toEqual(ids(0));
    expect(ids(2)).toEqual(ids(0));
  });
});
