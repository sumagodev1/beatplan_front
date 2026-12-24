/**
 * Phase 10 review: a year typed by keyboard. Chromium reports the value year by year — 0002, 0020, 0202, 2027 — and a
 * cleared segment as '' while the other segments stay (validity.badInput). The field must not be emptied, must not
 * store year 2, and an unfinished value must never be saved silently. These replay Chromium's sequence.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FormRenderer, type Values } from './FormRenderer';
import type { FormSchema } from './engine';
import { Input } from '@/components/ui';
import { setServerTimeZone } from '@/lib/time';
import { anyDateFieldUnfinished } from '@/lib/dateEntry';
import { createHttpClient } from '@/api/http';
import { ApiError } from '@/api/errors';

const schema = {
  schemaVersion: 1,
  fields: [
    { key: 'visitAt', type: 'datetime', labels: { en: 'Visit at' } },
    { key: 'day', type: 'date', labels: { en: 'Day' } },
  ],
} as FormSchema;

function Harness({ initial, log }: { initial: Values; log: Values[] }) {
  const [v, setV] = useState<Values>(initial);
  return (
    <>
      <FormRenderer
        schema={schema}
        values={v}
        onChange={(n) => {
          log.push(n);
          setV(n);
        }}
      />
      <pre data-testid="values">{JSON.stringify(v)}</pre>
    </>
  );
}
const el = (k: string) => screen.getByTestId(`field-${k}`) as HTMLInputElement;
const stored = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}') as Values;
/** One keystroke as Chromium reports it (value + validity.badInput). */
function key(input: HTMLInputElement, value: string, badInput = false) {
  Object.defineProperty(input, 'validity', { configurable: true, value: { ...input.validity, badInput } });
  fireEvent.input(input, { target: { value } });
}

beforeAll(() => setServerTimeZone('Asia/Kolkata'));
afterAll(() => setServerTimeZone(null));
const TEN = '2026-12-24T04:30:00.000Z'; // 24 Dec 2026, 10:00 Kolkata

describe('typing a year by keyboard', () => {
  it('datetime: 2026 → 2027 sends nothing until the year is whole, then the new instant', () => {
    const log: Values[] = [];
    render(<Harness initial={{ visitAt: TEN, day: '2026-12-24' }} log={log} />);
    for (const y of ['0002', '0020', '0202']) {
      key(el('visitAt'), `${y}-12-24T10:00`);
      expect(el('visitAt').value).toMatch(new RegExp(`^${y}-12-24T10:00`));
      expect(stored().visitAt).toBe(TEN);
    }
    key(el('visitAt'), '2027-12-24T10:00');
    expect(stored().visitAt).toBe('2027-12-24T04:30:00.000Z');
    expect(el('visitAt').value).toMatch(/^2027-12-24T10:00/);
    expect(log.map((v) => v.visitAt)).toEqual(['2027-12-24T04:30:00.000Z']);
  });

  it('date: 2026 → 2027 sends nothing until the year is whole', () => {
    const log: Values[] = [];
    render(<Harness initial={{ day: '2026-12-24' }} log={log} />);
    for (const y of ['0002', '0020', '0202']) {
      key(el('day'), `${y}-12-24`);
      expect(el('day').value).toBe(`${y}-12-24`);
    }
    expect(log).toEqual([]);
    key(el('day'), '2027-12-24');
    expect(stored().day).toBe('2027-12-24');
  });

  it('an unfinished year left on blur is kept as an error, never saved as empty or as the old value', () => {
    const log: Values[] = [];
    render(<Harness initial={{ visitAt: TEN, day: '2026-12-24' }} log={log} />);
    key(el('visitAt'), '0020-12-24T10:00');
    fireEvent.blur(el('visitAt'));
    expect(el('visitAt').value).toMatch(/^0020-12-24T10:00/);
    expect(stored().visitAt).not.toBe(TEN);
    expect(stored().visitAt).not.toBeUndefined();
    expect(screen.getByText('Enter a complete date and time')).toBeTruthy();
    key(el('day'), '0202-12-24');
    fireEvent.keyDown(el('day'), { key: 'Enter' });
    expect(el('day').value).toBe('0202-12-24');
    expect(screen.getByText('Enter a complete date')).toBeTruthy();
    // finishing the year clears both errors
    key(el('visitAt'), '2027-12-24T10:00');
    key(el('day'), '2027-12-24');
    expect(stored()).toEqual({ visitAt: '2027-12-24T04:30:00.000Z', day: '2027-12-24' });
    expect(screen.queryByText(/Enter a complete date/)).toBeNull();
  });

  it('a cleared segment is not an emptied field; clearing the whole field empties it', () => {
    const log: Values[] = [];
    render(<Harness initial={{ visitAt: TEN }} log={log} />);
    key(el('visitAt'), '', true);
    expect(stored().visitAt).toBe(TEN);
    fireEvent.blur(el('visitAt'));
    expect(screen.getByText('Enter a complete date and time')).toBeTruthy();
    // the last segment cleared: still '' (no change React reports); leaving the field empties it
    key(el('visitAt'), '', false);
    fireEvent.blur(el('visitAt'));
    expect(stored().visitAt).toBeUndefined();
    expect(screen.queryByText(/Enter a complete date/)).toBeNull();
  });

  it('the text follows a value changed from outside', () => {
    function Outside() {
      const [v, setV] = useState('2026-12-24');
      return (
        <>
          <Input type="date" value={v} onChange={(e) => setV(e.target.value)} data-testid="d" />
          <button onClick={() => setV('2026-01-05')}>reset</button>
        </>
      );
    }
    render(<Outside />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '0020-12-24');
    fireEvent.click(screen.getByText('reset'));
    expect(d.value).toBe('2026-01-05');
  });

  it('a plain date input hands the screen what it shows, says "Enter a complete date", and blocks writes until finished', () => {
    const got: string[] = [];
    function Dialog() {
      const [v, setV] = useState('2026-12-30');
      return (
        <>
          <Input
            type="date"
            value={v}
            onChange={(e) => {
              got.push(e.target.value);
              setV(e.target.value);
            }}
            data-testid="d"
          />
          <button disabled={!/^\d{4}-/.test(v) || v < '1000'}>Send</button>
        </>
      );
    }
    render(<Dialog />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '0002-12-30');
    key(d, '0027-12-30');
    expect(got).toEqual([]);
    // a press elsewhere hands over first: the screen has what the field shows, its own check disables Send
    fireEvent.pointerDown(document.body);
    expect(got).toEqual(['0027-12-30']);
    expect(d.value).toBe('0027-12-30');
    expect(screen.getByText('Send').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('date-incomplete').textContent).toBe('Enter a complete date');
    expect(anyDateFieldUnfinished()).toBe(true);
    key(d, '2027-12-30');
    expect(got.at(-1)).toBe('2027-12-30');
    expect(screen.queryByTestId('date-incomplete')).toBeNull();
    expect(anyDateFieldUnfinished()).toBe(false);
  });

  it('Enter hands over before the handler of the screen sees the value', () => {
    const submitted: string[] = [];
    function AsOf() {
      const [v, setV] = useState('2026-12-20');
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitted.push(v);
          }}
        >
          <Input type="date" value={v} onChange={(e) => setV(e.target.value)} data-testid="d" />
        </form>
      );
    }
    render(<AsOf />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '0027-12-20');
    fireEvent.keyDown(d, { key: 'Enter' });
    fireEvent.submit(d.closest('form')!);
    expect(submitted).toEqual(['0027-12-20']);
  });

  it('a half-cleared optional field gives the screen "" but blocks writes; emptying it fully unblocks', () => {
    const got: string[] = [];
    function Opt() {
      const [v, setV] = useState('2026-12-31');
      return <Input type="date" value={v} onChange={(e) => (got.push(e.target.value), setV(e.target.value))} data-testid="d" />;
    }
    render(<Opt />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '', true);
    fireEvent.blur(d);
    expect(got).toEqual(['']);
    expect(screen.getByTestId('date-incomplete')).toBeTruthy();
    expect(anyDateFieldUnfinished()).toBe(true);
    key(d, '', false);
    fireEvent.blur(d);
    expect(screen.queryByTestId('date-incomplete')).toBeNull();
    expect(anyDateFieldUnfinished()).toBe(false);
  });

  it('a filter that ignores a cleared date shows the date really in use after leaving the field; no write block', () => {
    function Visits() {
      const [v, setV] = useState('2026-12-24');
      return <Input filter type="date" value={v} onChange={(e) => e.target.value && setV(e.target.value)} data-testid="d" />;
    }
    render(<Visits />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '', true);
    fireEvent.blur(d);
    expect(d.value).toBe('2026-12-24');
    expect(screen.queryByTestId('date-incomplete')).toBeNull();
    expect(anyDateFieldUnfinished()).toBe(false);
  });

  it('a filter with a year still being typed shows the message; "Clear filters" clears it with one click', () => {
    function Audit() {
      const [v, setV] = useState('2026-12-24');
      return (
        <>
          <Input filter type="date" value={v} onChange={(e) => setV(e.target.value)} data-testid="d" />
          <button onClick={() => setV('')}>Clear filters</button>
          <span data-testid="state">{v}</span>
        </>
      );
    }
    render(<Audit />);
    const d = screen.getByTestId('d') as HTMLInputElement;
    key(d, '0020-12-24');
    fireEvent.pointerDown(screen.getByText('Clear filters'));
    expect(screen.getByTestId('state').textContent).toBe('0020-12-24');
    expect(screen.getByTestId('date-incomplete')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear filters'));
    expect(screen.getByTestId('state').textContent).toBe('');
    expect(d.value).toBe('');
    expect(screen.queryByTestId('date-incomplete')).toBeNull();
  });

  it('an unfinished date of a field hidden by a condition is dropped; shown again it is empty, not stuck', () => {
    const hid = {
      schemaVersion: 1,
      fields: [
        { key: 'kind', type: 'text', labels: { en: 'Kind' } },
        { key: 'until', type: 'date', labels: { en: 'Until' }, visibleIf: { '!=': [{ var: 'kind' }, 'X'] } },
      ],
    } as FormSchema;
    function H() {
      const [v, setV] = useState<Values>({ until: '2026-12-31' });
      return (
        <>
          <FormRenderer schema={hid} values={v} onChange={setV} />
          <pre data-testid="values">{JSON.stringify(v)}</pre>
        </>
      );
    }
    render(<H />);
    key(el('until'), '0020-12-31');
    fireEvent.blur(el('until'));
    expect(stored().until).toBe('unfinished:0020-12-31');
    fireEvent.change(el('kind'), { target: { value: 'X' } });
    expect(screen.queryByTestId('field-until')).toBeNull();
    expect(stored().until).toBeUndefined();
    fireEvent.change(el('kind'), { target: { value: 'Y' } });
    expect(el('until').value).toBe('');
    expect(screen.queryByText(/Enter a complete date/)).toBeNull();
  });
});

describe('the API client never sends an unfinished date', () => {
  const okFetch = () => {
    const urls: string[] = [];
    const fetch = vi.fn(async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    return { urls, fetch: fetch as unknown as typeof globalThis.fetch };
  };
  afterEach(() => vi.restoreAllMocks());
  it('refuses a write whose body holds a year below 1000, an over-long year or the unfinished marker', async () => {
    const f = okFetch();
    const c = createHttpClient({ baseUrl: 'http://x', fetch: f.fetch, maxRetries: 0 });
    for (const body of [{ toDate: '0027-12-30' }, { items: [{ at: '0027-12-30T04:30:00.000Z' }] }, { d: '20270-12-30' }, { data: { until: 'unfinished:0020-12-31' } }]) {
      const e = await c.post('/leave/requests', body).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).code).toBe('VALIDATION_FAILED');
      expect((e as ApiError).message).toBe('Enter a complete date');
    }
    expect(f.urls).toEqual([]);
    // codes and real dates pass
    await c.post('/x', { code: '123-45', d: '2027-12-30', at: '2027-12-30T04:30:00.000Z' });
    expect(f.urls).toHaveLength(1);
  });
  it('a read drops the unfinished date (the filter counts as not set)', async () => {
    const f = okFetch();
    const c = createHttpClient({ baseUrl: 'http://x', fetch: f.fetch, maxRetries: 0 });
    await c.get('/admin/audit-logs', { query: { from: '0002-12-24', to: '2026-12-31' } });
    await c.get('/admin/visits?date=0020-12-24&scope=team');
    expect(f.urls[0]).toBe('http://x/admin/audit-logs?to=2026-12-31');
    expect(f.urls[1]).toBe('http://x/admin/visits?scope=team');
  });
});
