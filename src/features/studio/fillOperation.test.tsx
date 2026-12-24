/**
 * Review of 9e7203e: the answer to a submit is lost, the person corrects a value and submits again. The same
 * operationId would be answered with the first version ("Form submitted", the server keeps 10, not 100). A changed
 * version gets a new operationId and the person is told the first one may be saved too; an unchanged one keeps it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { formsApi, masterOptionsApi } from '@/features/studio/api';
import { useToasts } from '@/store/toast';
import { enterLiveMode, leaveLiveMode } from '@/test/liveMode';
import { SubmissionsWorkspace } from './Submissions';

const lost = () => new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'lost' });
const field = { id: 'qty', key: 'qty', type: 'text', label: { en: 'Quantity' }, labels: { en: 'Quantity' } };

beforeEach(() => {
  useToasts.setState({ items: [] });
  enterLiveMode(['form.submission.create', 'form.submission.view', 'form.definition.view']);
  vi.spyOn(masterOptionsApi, 'values').mockResolvedValue({ listKey: 'x', values: [] } as never);
  vi.spyOn(formsApi, 'publishedList').mockResolvedValue([
    { id: 'f', key: 'visit_note', label: 'Visit note', labels: { en: 'Visit note' }, purpose: 'custom', version: 1, entityKey: null, schema: {} },
  ] as never);
  vi.spyOn(formsApi, 'published').mockResolvedValue({
    key: 'visit_note',
    version: 1,
    label: 'Visit note',
    purpose: 'custom',
    schema: { formId: 'visit_note', version: 1, title: { en: 'V' }, sections: [{ id: 's', title: { en: 'S' }, fields: [field] }], fields: [field] },
  } as never);
  vi.spyOn(formsApi, 'submissions').mockResolvedValue({ items: [], hasMore: false, nextCursor: null } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  leaveLiveMode();
});

/** The server: the first answer is lost; an operationId seen before is answered with its first values. */
function server() {
  const saved = new Map<string, unknown>();
  let first = true;
  const submit = vi.spyOn(formsApi, 'submit').mockImplementation(async (_k, b) => {
    if (!saved.has(b.operationId)) saved.set(b.operationId, b.values);
    if (first) {
      first = false;
      throw lost();
    }
    return { id: 'x', data: saved.get(b.operationId) } as never;
  });
  return { saved, submit };
}

async function fill(value: string) {
  const input = (await screen.findByTestId('sub-fill')).querySelector('input') as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
}
const titles = () => useToasts.getState().items.map((i) => i.title);

describe('form submit after a lost answer', () => {
  it('a corrected value is a new submission and the person is told the first may be saved too', async () => {
    const { saved, submit } = server();
    render(
      <MemoryRouter initialEntries={['/?form=visit_note&tab=fill']}>
        <SubmissionsWorkspace />
      </MemoryRouter>,
    );
    await fill('10');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await screen.findByTestId('action-error');
    await fill('100');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][1].operationId).not.toBe(submit.mock.calls[0][1].operationId);
    expect([...saved.values()]).toEqual([{ qty: '10' }, { qty: '100' }]);
    await waitFor(() => expect(titles()).toContain('The first version may be saved too'));
  });

  it('an unchanged form sent again keeps its operationId (a replay, nothing twice)', async () => {
    const { saved, submit } = server();
    render(
      <MemoryRouter initialEntries={['/?form=visit_note&tab=fill']}>
        <SubmissionsWorkspace />
      </MemoryRouter>,
    );
    await fill('10');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await screen.findByTestId('action-error');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][1].operationId).toBe(submit.mock.calls[0][1].operationId);
    expect(saved.size).toBe(1);
    await waitFor(() => expect(titles()).toContain('Form submitted'));
    expect(titles()).not.toContain('The first version may be saved too');
  });

  it('the fields are locked while the submit runs (nothing typed then is dropped by the reset)', async () => {
    let done!: (v: unknown) => void;
    vi.spyOn(formsApi, 'submit').mockReturnValue(new Promise((r) => (done = r)) as never);
    render(
      <MemoryRouter initialEntries={['/?form=visit_note&tab=fill']}>
        <SubmissionsWorkspace />
      </MemoryRouter>,
    );
    await fill('10');
    const input = screen.getByTestId('sub-fill').querySelector('input') as HTMLInputElement;
    fireEvent.click(screen.getByTestId('sub-submit'));
    await waitFor(() => expect(input.matches(':disabled')).toBe(true));
    done({ id: 'x' });
    await waitFor(() => expect(titles()).toContain('Form submitted'));
  });

  it('refused as other content (bef66f6): the next press is a new submission, with the warning', async () => {
    const saved = new Map<string, unknown>();
    let n = 0;
    const submit = vi.spyOn(formsApi, 'submit').mockImplementation(async (_k, b) => {
      n++;
      if (saved.has(b.operationId) && JSON.stringify(saved.get(b.operationId)) !== JSON.stringify(b.values))
        throw new ApiError({ status: 409, code: 'CONFLICT', message: 'x', details: { reason: 'OPERATION_ID_REUSED' }, retryable: false });
      saved.set(b.operationId, b.values);
      // the first one is saved, but its answer says busy (the client did not see the earlier attempt)
      if (n === 1) throw new ApiError({ status: 503, code: 'INTERNAL_ERROR', message: 'x', details: { reason: 'SERVER_BUSY' }, retryable: true });
      return { id: 'x' } as never;
    });
    render(
      <MemoryRouter initialEntries={['/?form=visit_note&tab=fill']}>
        <SubmissionsWorkspace />
      </MemoryRouter>,
    );
    await fill('10');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await screen.findByTestId('action-error');
    await fill('100');
    fireEvent.click(screen.getByTestId('sub-submit'));
    await screen.findByText(/an earlier version was sent first and may be saved/);
    expect(await screen.findByTestId('op-overlap')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sub-submit'));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(3));
    expect([...saved.values()]).toEqual([{ qty: '10' }, { qty: '100' }]);
    await waitFor(() => expect(titles()).toContain('The first version may be saved too'));
  });
});
