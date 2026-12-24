/**
 * beatplan_back P11-K25 / K27 on the screens: 409 ALREADY_SAVED is a success — the dialog closes, the app says
 * "Already saved" and loads its lists again, nothing offers to send it again; 503 RESULT_UNKNOWN says to check the list
 * first and offers to load it; a replayed answer says "This was already saved".
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/api';
import { emitSaveEvent, onSaveEvent } from '@/api/saveEvents';
import { useAsync } from '@/auth/hooks';
import { Toaster } from '@/components/ui';
import { ActionError, ReasonDialog } from './ui';

const alreadySaved = () => new ApiError({ code: 'CONFLICT', status: 409, message: 'x', details: { reason: 'ALREADY_SAVED' }, retryable: false });
const unknown = () => new ApiError({ code: 'INTERNAL_ERROR', status: 503, message: 'x', details: { reason: 'RESULT_UNKNOWN' }, retryable: false });
const stillSaving = () => new ApiError({ code: 'CONFLICT', status: 409, message: 'x', retryable: true });

describe('answers about an earlier attempt', () => {
  it('ALREADY_SAVED in a reason dialog closes it instead of offering to send again', async () => {
    const onClose = vi.fn();
    render(
      <ReasonDialog open title="Publish" confirmLabel="Publish" defaultReason="r" onClose={onClose} onConfirm={() => Promise.reject(alreadySaved())}>
        <p>body</p>
      </ReasonDialog>,
    );
    fireEvent.click(screen.getByTestId('reason-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('ALREADY_SAVED in a reason dialog over a page-level form resets the form and shows no error', async () => {
    const onClose = vi.fn();
    const onAlreadySaved = vi.fn();
    render(
      <ReasonDialog open title="Save settings" confirmLabel="Save" defaultReason="r" onClose={onClose} onAlreadySaved={onAlreadySaved} onConfirm={() => Promise.reject(alreadySaved())}>
        <p>body</p>
      </ReasonDialog>,
    );
    fireEvent.click(screen.getByTestId('reason-confirm'));
    await waitFor(() => expect(onAlreadySaved).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('action-error')).toBeNull();
  });

  it('ALREADY_SAVED outside a dialog is a success note, not an error', () => {
    render(<ActionError error={alreadySaved()} />);
    expect(screen.getByTestId('action-error').dataset.outcome).toBe('ALREADY_SAVED');
    expect(screen.getByText('Already saved')).toBeTruthy();
    expect(screen.queryByText(/Someone else changed this/)).toBeNull();
  });

  it('ALREADY_SAVED on a page-level form runs what a success does, once (review of eeab479)', () => {
    const done = vi.fn();
    const err = alreadySaved();
    const { rerender } = render(<ActionError error={err} onAlreadySaved={done} />);
    rerender(<ActionError error={err} onAlreadySaved={() => done()} />);
    expect(done).toHaveBeenCalledTimes(1);
    render(<ActionError error={stillSaving()} onAlreadySaved={done} />);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('409 still running says to wait, not "someone else changed this"', () => {
    render(<ActionError error={stillSaving()} />);
    expect(screen.getByText('Still being saved, wait a moment.')).toBeTruthy();
  });

  it('RESULT_UNKNOWN says to check the list first and offers to load it again', async () => {
    const seen: string[] = [];
    const off = onSaveEvent((e) => seen.push(e.kind));
    render(<ActionError error={unknown()} />);
    expect(screen.getByText(/Check the list before you send it again/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('action-error-reload'));
    expect(seen).toEqual(['RELOAD']);
    off();
  });

  it('a loaded list loads again after ALREADY_SAVED or a reload request', async () => {
    let loads = 0;
    function List() {
      const s = useAsync(() => Promise.resolve(++loads), []);
      return <span data-testid="loads">{s.data}</span>;
    }
    render(<List />);
    await waitFor(() => expect(screen.getByTestId('loads').textContent).toBe('1'));
    emitSaveEvent({ kind: 'ALREADY_SAVED' });
    await waitFor(() => expect(screen.getByTestId('loads').textContent).toBe('2'));
    emitSaveEvent({ kind: 'RELOAD' });
    await waitFor(() => expect(screen.getByTestId('loads').textContent).toBe('3'));
    emitSaveEvent({ kind: 'REPLAYED' });
    expect(loads).toBe(3);
  });

  it('the app says it once: "This was already saved" / "Already saved"', async () => {
    render(<Toaster />);
    emitSaveEvent({ kind: 'REPLAYED' });
    expect(await screen.findByText('This was already saved')).toBeTruthy();
    emitSaveEvent({ kind: 'ALREADY_SAVED' });
    expect(await screen.findByText('The lists on this page are loaded again.')).toBeTruthy();
  });
});
