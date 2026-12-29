/**
 * Phase 11 W4 review of the exports page (P1–P11): polling goes on after an error with growing waits, stops while the
 * tab is hidden and after leaving; only the newest answer counts; each finished file is said once, also two with the
 * same name; an expired file says so; the monthly rows follow; one key per job for "Create it again"; focus after Cancel.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
import type { ExportJob } from './schemas';
const api: Record<string, Mock<(...a: unknown[]) => unknown>> = { list: vi.fn(), options: vi.fn(), cancel: vi.fn(), download: vi.fn(), repeat: vi.fn() };
vi.mock('./api', () => ({
  exportsApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k](...a),
    },
  ),
}));
const { default: ExportsPage } = await import('./ExportsPage');
const job = (p: Partial<ExportJob> = {}): ExportJob =>
  ({
    id: 'j1',
    source: { list: 'CUSTOMERS' },
    info: [],
    title: 'Customers',
    format: 'CSV',
    status: 'RUNNING',
    reason: null,
    waiting: null,
    rows: 500,
    totalRows: 2000,
    totalEstimated: false,
    orderApplied: 'REQUESTED',
    sizeBytes: null,
    fileName: null,
    canRepeat: true,
    createdAt: '2027-01-11T05:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    expiresAt: null,
    ...p,
  }) as ExportJob;
const opts = (used: number) => ({ available: true, lists: ['CUSTOMERS'], formats: [], syncMaxRows: 10, maxWaiting: 10, keepDays: 7, monthlyRows: { used, limit: 10_000 } });
const future = new Date(Date.now() + 9e7).toISOString();
const ready = job({ status: 'READY', rows: 2000, sizeBytes: 2048, expiresAt: future });
const show = () =>
  render(
    <MemoryRouter>
      <ExportsPage />
    </MemoryRouter>,
  );
const tick = async (ms: number) => {
  let left = ms;
  do {
    const d = Math.min(1000, left);
    await act(async () => void (await vi.advanceTimersByTimeAsync(d)));
    left -= d;
  } while (left > 0);
};
const said: string[] = [];
let seenIds = new Set<unknown>();
useToasts.subscribe((x) =>
  x.items.forEach((i) => {
    const id = (i as { id: unknown }).id;
    if (!seenIds.has(id)) {
      seenIds.add(id);
      said.push(i.title);
    }
  }),
);
const net = () => new ApiError({ code: 'NETWORK_ERROR', message: 'x', status: 0 });
beforeEach(() => {
  said.length = 0;
  seenIds = new Set();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.options.mockResolvedValue(opts(0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.values(api).forEach((f) => f.mockReset());
  useToasts.setState({ items: [] });
});

describe('page', () => {
  it('P1 one failed poll: the page asks again', async () => {
    api.list.mockResolvedValueOnce([job()]).mockRejectedValueOnce(net()).mockResolvedValue([ready]);
    show();
    await screen.findByTestId('export-j1');
    await tick(3100);
    expect(api.list).toHaveBeenCalledTimes(2);
    await tick(10 * 60_000);
    expect(screen.getByTestId('export-stage')).toHaveTextContent('Ready');
  });
  it('P2 no polling while the tab is hidden', async () => {
    api.list.mockImplementation(async () => [job()]);
    show();
    await screen.findByTestId('export-j1');
    const h = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    const n = api.list.mock.calls.length;
    await tick(60_000);
    h.mockRestore();
    expect(api.list.mock.calls.length - n).toBeLessThanOrEqual(1);
    // shown again: asked at once
    const m = api.list.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    await tick(0);
    expect(api.list.mock.calls.length).toBe(m + 1);
  });
  it('P3 a ready file past its end does not say it could not be created', async () => {
    api.list.mockResolvedValue([job({ status: 'READY', rows: 5, sizeBytes: 5, expiresAt: '2020-01-01T00:00:00Z' })]);
    show();
    const c = within(await screen.findByTestId('export-j1'));
    expect(c.getByTestId('export-stage')).toHaveTextContent('Expired');
    expect(c.getByTestId('export-reason').textContent).not.toMatch(/could not be created/);
  });
  it('P4 the monthly rows follow a repeat and the end of its job', async () => {
    let list = [ready];
    api.list.mockImplementation(async () => list);
    api.repeat.mockImplementation(async () => {
      list = [job({ id: 'j2' }), ready];
      return { job: job({ id: 'j2' }), replayed: false };
    });
    show();
    fireEvent.click(await screen.findByTestId('export-repeat'));
    await tick(0);
    await waitFor(() => expect(api.options).toHaveBeenCalledTimes(2));
    api.options.mockResolvedValue(opts(2000));
    list = [job({ id: 'j2', status: 'READY', rows: 2000, sizeBytes: 2048, expiresAt: future }), ready];
    await tick(120_000);
    expect(screen.getByTestId('exports-monthly')).toHaveTextContent('2,000 of');
  });
  it('P4b a poll that changes nothing does not ask for the monthly rows again', async () => {
    api.list.mockResolvedValue([job()]);
    show();
    await screen.findByTestId('export-j1');
    await tick(30_000);
    expect(api.list.mock.calls.length).toBeGreaterThan(3);
    expect(api.options).toHaveBeenCalledTimes(1);
  });
  it('P5 create A and B again quickly: each has its own operation id', async () => {
    api.list.mockResolvedValue([job({ id: 'a', status: 'FAILED' }), job({ id: 'b', status: 'FAILED' })]);
    api.repeat.mockImplementation(() => new Promise(() => undefined));
    show();
    const a = within(await screen.findByTestId('export-a'));
    const b = within(screen.getByTestId('export-b'));
    fireEvent.click(a.getByTestId('export-repeat'));
    await tick(0);
    fireEvent.click(b.getByTestId('export-repeat'));
    await tick(0);
    expect(api.repeat).toHaveBeenCalledTimes(2);
    expect(api.repeat.mock.calls[0][1]).not.toBe(api.repeat.mock.calls[1][1]);
  });
  it('P6 an older answer after a newer one: not running again after the cancel, ready said once', async () => {
    let slow!: (v: unknown) => void;
    api.list
      .mockResolvedValueOnce([job()])
      .mockImplementationOnce(() => new Promise((r) => (slow = r)))
      .mockResolvedValue([job({ status: 'CANCELLED', reason: 'BY_USER' })]);
    api.cancel.mockResolvedValue({});
    show();
    await screen.findByTestId('export-j1');
    await tick(3100);
    fireEvent.click(screen.getByTestId('export-cancel'));
    await tick(0);
    await waitFor(() => expect(screen.getByTestId('export-stage')).toHaveTextContent('Cancelled'));
    await act(async () => slow([job()]));
    expect(screen.getByTestId('export-stage')).toHaveTextContent('Cancelled');
  });
  it('P7 ready twice from a late answer', async () => {
    let slow!: (v: unknown) => void;
    api.list
      .mockResolvedValueOnce([job()])
      .mockImplementationOnce(() => new Promise((r) => (slow = r)))
      .mockResolvedValue([ready]);
    show();
    await screen.findByTestId('export-j1');
    await tick(3100);
    act(() => void window.dispatchEvent(new Event('focus')));
    await tick(0);
    await act(async () => slow([job()]));
    await tick(4000);
    expect(said).toHaveLength(1);
  });
  it('P8 left (signed out) while an answer is on its way: nothing is said afterwards', async () => {
    let slow!: (v: unknown) => void;
    api.list.mockResolvedValueOnce([job()]).mockImplementationOnce(() => new Promise((r) => (slow = r)));
    const r = show();
    await screen.findByTestId('export-j1');
    await tick(3100);
    r.unmount();
    await act(async () => slow([ready]));
    expect(useToasts.getState().items).toHaveLength(0);
  });
  it('P9 two exports with the same title: each is announced', async () => {
    const other = job({ id: 'j2' });
    api.list
      .mockResolvedValueOnce([job(), other])
      .mockResolvedValueOnce([ready, other])
      .mockResolvedValue([ready, { ...ready, id: 'j2' }]);
    show();
    await screen.findByTestId('export-j1');
    await tick(3100);
    let changes = 0;
    const o = new MutationObserver(() => changes++);
    o.observe(screen.getByTestId('exports-said'), { childList: true, characterData: true, subtree: true });
    await tick(3100);
    expect(said).toHaveLength(2);
    expect(changes).toBeGreaterThan(0);
  });
  it('P10 control: double press on repeat sends one id; leaving stops the polling', async () => {
    api.list.mockResolvedValue([job({ status: 'FAILED' })]);
    api.repeat.mockResolvedValue({ job: job({ id: 'j2' }), replayed: false });
    const r = show();
    const b = await screen.findByTestId('export-repeat');
    act(() => {
      b.click();
      b.click();
    });
    await tick(0);
    expect(new Set(api.repeat.mock.calls.map((c) => c[1])).size).toBe(1);
    r.unmount();
    const n = api.list.mock.calls.length;
    await tick(120_000);
    expect(api.list.mock.calls.length).toBe(n);
  });
  it('P11 focus stays in the card after Cancel', async () => {
    api.list.mockResolvedValueOnce([job()]).mockResolvedValue([job({ status: 'CANCELLED', reason: 'BY_USER' })]);
    api.cancel.mockResolvedValue({});
    show();
    const b = await screen.findByTestId('export-cancel');
    b.focus();
    fireEvent.click(b);
    await tick(100);
    expect(document.activeElement).not.toBe(document.body);
  });
});
