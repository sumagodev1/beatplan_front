/**
 * Phase 10 review (merge blocker): a datetime form field is filled, typed, saved, bounded and shown on the
 * ORGANIZATION's clock, whatever the browser's own zone is. Each case runs with the browser (process) zone equal to and
 * different from the organization's: Kolkata, New York, Dubai.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FormRenderer, type Values } from './FormRenderer';
import type { FormSchema } from './engine';
import { displayValue } from '@/features/studio/display';
import { orgInputToInstant, orgInstantToInput, setServerTimeZone } from '@/lib/time';

const field = { key: 'visitAt', type: 'datetime', labels: { en: 'Visit at' } } as const;
const schemaWith = (extra: Record<string, unknown> = {}): FormSchema => ({ schemaVersion: 1, fields: [{ ...field, ...extra }] }) as FormSchema;

function Harness({ initial = {}, schema = schemaWith(), log }: { initial?: Values; schema?: FormSchema; log?: Values[] }) {
  const [v, setV] = useState<Values>(initial);
  return (
    <>
      <FormRenderer
        schema={schema}
        values={v}
        onChange={(next) => {
          log?.push(next);
          setV(next);
        }}
      />
      <pre data-testid="values">{JSON.stringify(v)}</pre>
    </>
  );
}
const input = () => screen.getByTestId('field-visitAt') as HTMLInputElement;
const stored = () => (JSON.parse(screen.getByTestId('values').textContent ?? '{}') as Values).visitAt;
const shownText = (v: unknown) => displayValue(schemaWith().fields[0], v);

const originalTz = process.env.TZ;
const matrix: { browser: string; org: string }[] = [
  { browser: 'Asia/Kolkata', org: 'Asia/Kolkata' },
  { browser: 'America/New_York', org: 'Asia/Kolkata' },
  { browser: 'Asia/Dubai', org: 'Asia/Kolkata' },
  { browser: 'Asia/Kolkata', org: 'America/New_York' },
  { browser: 'Asia/Dubai', org: 'America/New_York' },
];

describe.each(matrix)('datetime field — browser $browser, organization $org', ({ browser, org }) => {
  beforeAll(() => {
    process.env.TZ = browser;
    setServerTimeZone(org);
    // The browser zone really is the one under test (Node re-reads TZ on assignment).
    expect(new Date(Date.UTC(2026, 11, 24)).getTimezoneOffset()).toBe({ 'Asia/Kolkata': -330, 'America/New_York': 300, 'Asia/Dubai': -240 }[browser]);
  });
  afterAll(() => {
    setServerTimeZone(null);
    process.env.TZ = originalTz;
  });

  // 10:00 on 24 Dec 2026 on the organization's clock.
  const tenAm = org === 'Asia/Kolkata' ? '2026-12-24T04:30:00.000Z' : '2026-12-24T15:00:00.000Z';
  const tenFifteen = org === 'Asia/Kolkata' ? '2026-12-24T04:45:00.000Z' : '2026-12-24T15:15:00.000Z';

  it('pick 10:00 → the input still shows 10:00 → change the minutes → the saved instant and the shown value agree', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: '2026-12-24T10:00' } });
    expect(stored()).toBe(tenAm);
    expect(input().value).toBe('2026-12-24T10:00');
    fireEvent.change(input(), { target: { value: '2026-12-24T10:15' } });
    expect(stored()).toBe(tenFifteen);
    expect(input().value).toBe('2026-12-24T10:15');
    expect(shownText(stored())).toMatch(/24 Dec 2026, 10:15 am/i);
  });

  it('around midnight: 00:30 on the 25th stays on the 25th', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: '2026-12-25T00:30' } });
    const at = stored() as string;
    expect(at).toBe(org === 'Asia/Kolkata' ? '2026-12-24T19:00:00.000Z' : '2026-12-25T05:30:00.000Z');
    expect(input().value).toBe('2026-12-25T00:30');
    expect(shownText(at)).toMatch(/25 Dec 2026, 12:30 am/i);
    // 23:59 on the 24th is still the 24th.
    fireEvent.change(input(), { target: { value: '2026-12-24T23:59' } });
    expect(input().value).toBe('2026-12-24T23:59');
    expect(shownText(stored())).toMatch(/24 Dec 2026, 11:59 pm/i);
  });

  it('an untouched value is never re-saved: seconds and milliseconds survive, a blur changes nothing', () => {
    const log: Values[] = [];
    const initial = org === 'Asia/Kolkata' ? '2026-12-24T04:30:15.250Z' : '2026-12-24T15:00:15.250Z';
    render(<Harness initial={{ visitAt: initial }} log={log} />);
    // jsdom writes the normalized value with milliseconds; a browser leaves them out.
    expect(input().value).toMatch(/^2026-12-24T10:00:15(\.000)?$/);
    expect(input().step).toBe('1');
    fireEvent.focus(input());
    fireEvent.blur(input());
    expect(log.filter((v) => v.visitAt !== initial)).toEqual([]);
    expect(stored()).toBe(initial);
    // Changing only the minutes keeps the seconds the field shows.
    fireEvent.change(input(), { target: { value: '2026-12-24T10:20:15' } });
    expect(input().value).toMatch(/^2026-12-24T10:20:15(\.000)?$/);
    expect(orgInstantToInput(stored())).toBe('2026-12-24T10:20:15');
  });

  it('an empty or invalid value stays empty — never "now", never a shifted time', () => {
    const log: Values[] = [];
    render(<Harness initial={{ visitAt: 'not-a-time' }} log={log} />);
    expect(input().value).toBe('');
    expect(stored()).toBe('not-a-time');
    expect(log).toEqual([]);
    fireEvent.change(input(), { target: { value: '2026-12-24T10:00' } });
    fireEvent.change(input(), { target: { value: '' } });
    expect(stored()).toBeUndefined();
    expect(input().value).toBe('');
    // A value without an offset is not an instant: not shown as some zone's time.
    expect(orgInstantToInput('2026-12-24T10:00')).toBe('');
    expect(orgInputToInstant('2026-02-30T10:00')).toBeNull();
    expect(orgInputToInstant('2026-12-24T24:00')).toBeNull();
    expect(orgInputToInstant('')).toBeNull();
  });

  it('min and max are bounds on the organization clock, as the server compares them', () => {
    const min = tenAm;
    const max = org === 'Asia/Kolkata' ? '2026-12-24T12:30:00+00:00' : '2026-12-24T23:00:00-05:00';
    render(<Harness schema={schemaWith({ min, max })} />);
    expect(input().min).toBe('2026-12-24T10:00');
    expect(input().max).toBe(org === 'Asia/Kolkata' ? '2026-12-24T18:00' : '2026-12-24T23:00');
  });
});

describe('audit trail day filter (Phase 10 review)', () => {
  afterAll(() => {
    setServerTimeZone(null);
    process.env.TZ = originalTz;
  });
  it.each(['Asia/Kolkata', 'America/New_York', 'Asia/Dubai'])('browser %s: the days are midnight to midnight on the organization clock', async (browser) => {
    process.env.TZ = browser;
    setServerTimeZone('Asia/Kolkata');
    const { auditRange } = await import('@/portals/org/Audit');
    expect(auditRange('2026-12-24', '2026-12-24')).toEqual({ from: '2026-12-23T18:30:00.000Z', to: '2026-12-24T18:30:00.000Z' });
    // A row at 00:30 on the 25th (organization clock) is shown on the 25th and is outside the 24th's filter.
    const { fmtDate } = await import('@/lib/time');
    expect(fmtDate('2026-12-24T19:00:00.000Z')).toBe('25 Dec 2026');
  });
});
