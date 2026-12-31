/** Phase 11 §9: the states of one insights answer — loading, empty, error, no permission, module off, too slow. */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api';
import { InsightAnswer } from './InsightAnswer';
import { answerKind } from './states';

const err = (code: string, status: number) => new ApiError({ code, message: `server said ${code}`, status });
const skeleton = <div data-testid="skeleton" />;
const view = (props: Partial<Parameters<typeof InsightAnswer>[0]>) =>
  render(
    <MemoryRouter>
      <InsightAnswer skeleton={skeleton} {...props}>
        <p data-testid="figures">figures</p>
      </InsightAnswer>
    </MemoryRouter>,
  );

describe('answerKind', () => {
  it('module off and no permission win over everything else', () => {
    expect(answerKind({ loading: true, error: err('MODULE_NOT_ENABLED', 403) })).toBe('moduleOff');
    expect(answerKind({ error: err('FORBIDDEN', 403), empty: true })).toBe('denied');
    expect(answerKind({ error: err('CHANNEL_NOT_ALLOWED', 403) })).toBe('denied');
  });
  it('a 404 is "no figures for this choice" only on a card', () => {
    expect(answerKind({ error: err('NOT_FOUND', 404) }, { card: true })).toBe('notForChoice');
    expect(answerKind({ error: err('NOT_FOUND', 404) })).toBe('error');
  });
  it('timeout, plain error, loading, empty, ready', () => {
    expect(answerKind({ error: err('REPORT_TIMEOUT', 503) })).toBe('timeout');
    // no answer at all in our own time limit is the same to the person: too slow, choose less
    expect(answerKind({ error: err('TIMEOUT', 0) })).toBe('timeout');
    expect(answerKind({ error: new Error('x') })).toBe('error');
    expect(answerKind({ loading: true })).toBe('loading');
    expect(answerKind({ empty: true })).toBe('empty');
    expect(answerKind({})).toBe('ready');
  });
});

describe('InsightAnswer', () => {
  it('loading shows the layout skeleton and says so', () => {
    view({ loading: true });
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Calculating the figures…');
    expect(screen.queryByTestId('figures')).toBeNull();
  });

  it('empty says why and offers the next step', () => {
    const retry = vi.fn();
    view({ empty: true, emptyHint: 'Choose another period', onRetry: retry });
    expect(screen.getByTestId('insight-empty')).toHaveTextContent('No figures for this period');
    expect(screen.getByTestId('insight-empty')).toHaveTextContent('Choose another period');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('error shows the server words and Retry', () => {
    const retry = vi.fn();
    view({ error: err('INTERNAL', 500), onRetry: retry });
    expect(screen.getByTestId('insight-error')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(retry).toHaveBeenCalled();
  });

  it('no permission and module off have their own states', () => {
    const { unmount } = view({ error: err('FORBIDDEN', 403) });
    expect(screen.getByTestId('insight-denied')).toBeInTheDocument();
    unmount();
    view({ error: err('MODULE_NOT_ENABLED', 403) });
    expect(screen.getByTestId('insight-module-off')).toHaveTextContent('Module not enabled');
  });

  it('too slow offers the export; a card says it has no figures for this choice', () => {
    const { unmount } = view({ error: err('REPORT_TIMEOUT', 503), exportAction: <button type="button">Export</button> });
    expect(screen.getByTestId('insight-timeout')).toHaveTextContent('This takes too long to show here');
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    unmount();
    view({ error: err('NOT_FOUND', 404), card: true });
    expect(screen.getByTestId('insight-not-for-choice')).toHaveTextContent('This card has no figures for this choice');
  });

  it('ready shows the figures', () => {
    view({});
    expect(screen.getByTestId('figures')).toBeInTheDocument();
  });
});
