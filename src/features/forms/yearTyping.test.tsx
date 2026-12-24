/**
 * Phase 10 review: a year typed by keyboard. Chromium reports the value year by year — 0002, 0020, 0202, 2027 — and a
 * cleared segment as '' while the other segments stay (validity.badInput). The field must not be emptied, must not
 * store year 2, and an unfinished value must never be saved silently. These replay Chromium's sequence.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FormRenderer, type Values } from './FormRenderer';
import type { FormSchema } from './engine';
import { TypedDateInput } from './TypedDateInput';
import { unfinished } from './unfinished';
import { setServerTimeZone } from '@/lib/time';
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

  it('the typed text follows a value changed from outside', () => {
    function Outside() {
      const [v, setV] = useState('2026-12-24');
      return (
        <>
          <TypedDateInput type="date" value={v} onChange={setV} onIncomplete={() => undefined} data-testid="d" />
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

  it('Enter keeps an unfinished day before the form handles the key; a 5-digit year is not complete', () => {
    const log: Values[] = [];
    render(<Harness initial={{ day: '2026-12-24' }} log={log} />);
    key(el('day'), '20270-12-24');
    expect(stored().day).toBe('2026-12-24');
    fireEvent.keyDown(el('day'), { key: 'Enter' });
    expect(stored().day).toBe(unfinished('20270-12-24'));
    expect(screen.getByText('Enter a complete date')).toBeTruthy();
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
    expect(stored().until).toBe(unfinished('0020-12-31'));
    fireEvent.change(el('kind'), { target: { value: 'X' } });
    expect(screen.queryByTestId('field-until')).toBeNull();
    expect(stored().until).toBeUndefined();
    fireEvent.change(el('kind'), { target: { value: 'Y' } });
    expect(el('until').value).toBe('');
    expect(screen.queryByText(/Enter a complete date/)).toBeNull();
  });
});

describe('the API client refuses only the form renderer marker of an unfinished date', () => {
  const okFetch = () => {
    const urls: string[] = [];
    const fetch = vi.fn(async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    return { urls, fetch: fetch as unknown as typeof globalThis.fetch };
  };
  it('a write holding the marker is refused and nothing is sent', async () => {
    const f = okFetch();
    const c = createHttpClient({ baseUrl: 'http://x', fetch: f.fetch, maxRetries: 0 });
    const e = await c.post('/entities/x/records', { data: { rows: [{ until: unfinished('0020-12-31') }] } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe('VALIDATION_FAILED');
    expect((e as ApiError).details).toEqual({ reason: 'DATE_INCOMPLETE' });
    expect(f.urls).toEqual([]);
  });
  it('ordinary text and any date pass untouched (no date rule in the client)', async () => {
    const f = okFetch();
    const c = createHttpClient({ baseUrl: 'http://x', fetch: f.fetch, maxRetries: 0 });
    await c.post('/x', { code: '101-02-03', ref: '12-10-25', d: '0027-12-30', note: 'unfinished: work' });
    await c.get('/x', { query: { from: '0002-12-24' } });
    expect(f.urls).toEqual(['http://x/x', 'http://x/x?from=0002-12-24']);
  });
});
