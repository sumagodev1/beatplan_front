/**
 * Review of 9e7203e: a decision whose answer was lost and whose comment was then changed is a new decision (a new
 * operationId, and the person is told the first may be saved too); the same decision sent again keeps its id; an
 * answer replayed from the first attempt says "This was already saved", not "Approved".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/api/errors';
import { approvalsApi } from '@/features/studio/api';
import { useToasts } from '@/store/toast';
import { DecisionDialog } from './decide';

const lost = () => new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'lost' });
const titles = () => useToasts.getState().items.map((i) => i.title);

beforeEach(() => {
  useToasts.setState({ items: [] });
  vi.spyOn(approvalsApi, 'request').mockResolvedValue({ version: 3 } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function dialog() {
  const onDone = vi.fn();
  render(<DecisionDialog approvalRequestId="r1" direct={() => Promise.resolve()} decision="APPROVE" subject="Plan" onClose={() => undefined} onDone={onDone} />);
  const comment = (v: string) => fireEvent.change(screen.getByTestId('p8-decide-comment'), { target: { value: v } });
  const confirm = () => fireEvent.click(screen.getByTestId('p8-decide-confirm'));
  return { onDone, comment, confirm };
}
const result = (replayed: boolean) => ({ requestId: 'r1', action: 'APPROVE', status: 'APPROVED', stepIndex: 0, replayed, version: 4 }) as never;

describe('plan decision after a lost answer', () => {
  it('a changed comment is a new decision and the person is told', async () => {
    const act = vi.spyOn(approvalsApi, 'act').mockRejectedValueOnce(lost()).mockResolvedValueOnce(result(false));
    const d = dialog();
    d.comment('ok');
    d.confirm();
    await screen.findByTestId('action-error');
    d.comment('ok, but visit X first');
    d.confirm();
    await waitFor(() => expect(d.onDone).toHaveBeenCalled());
    expect(act.mock.calls[1][1].operationId).not.toBe(act.mock.calls[0][1].operationId);
    expect(titles()).toContain('The first version may be saved too');
  });

  it('the same decision sent again keeps its id; a replayed answer says "This was already saved"', async () => {
    const act = vi.spyOn(approvalsApi, 'act').mockRejectedValueOnce(lost()).mockResolvedValueOnce(result(true));
    const d = dialog();
    d.comment('ok');
    d.confirm();
    await screen.findByTestId('action-error');
    d.confirm();
    await waitFor(() => expect(d.onDone).toHaveBeenCalled());
    expect(act.mock.calls[1][1].operationId).toBe(act.mock.calls[0][1].operationId);
    expect(titles()).toEqual(['This was already saved']);
  });
});
