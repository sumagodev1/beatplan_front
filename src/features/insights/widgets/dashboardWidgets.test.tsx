/** Phase 11 W2 (§3.3): visit_trend and ranking from the server's answers, in their states; never a 0 for "not known". */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/api/errors';
import { VisitTrend } from './VisitTrend';
import { Ranking } from './Ranking';
import type { KpiBreakdown, KpiValue, KpiValues } from '../types';

const head = {
  subject: { kind: 'ORG' },
  period: { from: '2027-01-04', to: '2027-01-06', kind: 'RANGE' as const, running: false, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-11T04:30:00.000Z',
  asOf: '2027-01-11T04:30:00.000Z',
  omitted: [],
};
const kv = (code: string, value: string | null, over: Partial<KpiValue> = {}): KpiValue => ({
  code,
  label: code.replace(/_/g, ' '),
  unit: 'COUNT',
  direction: 'UP',
  value,
  definitionVersion: 1,
  ...over,
});
const days = ['2027-01-04', '2027-01-05', '2027-01-06'];
const trendOf = (values: (string | null)[]) => values.map((value, i) => ({ from: days[i], to: days[i], value, ...(value === null ? { reason: 'NO_BASE' as const } : {}) }));

describe('VisitTrend', () => {
  const answer = (): KpiValues => ({
    ...head,
    items: [
      { ...kv('planned_visits', '9.00'), trend: trendOf(['4.00', '5.00', null]) },
      { ...kv('completed_visits', '6.00'), trend: trendOf(['3.00', '3.00', null]) },
    ],
  });

  it('asks by day for the period; the table has every day, a day without a value says why and is never 0', async () => {
    const fetchValues = vi.fn(async () => answer());
    render(<VisitTrend testId="tr" title="Visits per day" codes={['planned_visits', 'completed_visits']} period={{ from: '2027-01-04', to: '2027-01-06' }} oneDay={false} fetchValues={fetchValues} />);
    expect(await screen.findByText('Visits per day')).toBeInTheDocument();
    expect(fetchValues).toHaveBeenCalledWith({ codes: ['planned_visits', 'completed_visits'], period: { from: '2027-01-04', to: '2027-01-06' }, bucket: 'DAY' });
    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[3]).toHaveTextContent('—');
    expect(rows[3]).not.toHaveTextContent(/\b0\b/);
  });

  it('a one-day period shows the last 7 days and says so; an error can be retried', async () => {
    const fetchValues = vi.fn(async () => answer());
    render(<VisitTrend testId="tr" title="Visits per day" codes={['planned_visits']} period={{ preset: 'TODAY' }} oneDay fetchValues={fetchValues} />);
    expect(await screen.findByText('Last 7 days (the trend for a one-day period)')).toBeInTheDocument();
    expect(fetchValues).toHaveBeenCalledWith(expect.objectContaining({ period: { preset: 'LAST_7_DAYS' }, bucket: 'DAY' }));
  });

  it('a server error shows the error state with Retry', async () => {
    const fetchValues = vi.fn(async (): Promise<KpiValues> => {
      throw new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 });
    });
    render(<VisitTrend testId="tr" title="Visits per day" codes={['planned_visits']} period={{ preset: 'THIS_WEEK' }} oneDay={false} fetchValues={fetchValues} />);
    expect(await screen.findByTestId('insight-error')).toBeInTheDocument();
    expect(within(screen.getByTestId('insight-error')).getByRole('button')).toBeInTheDocument();
  });
});

describe('Ranking', () => {
  const answer = (): KpiBreakdown => ({
    ...head,
    columns: [{ code: 'visit_adherence_pct', label: 'Visit adherence %', unit: 'PERCENT', direction: 'UP' }],
    rows: [
      { key: { kind: 'USER', id: 'u1', code: 'E1', name: 'Asha' }, values: [kv('visit_adherence_pct', '92.31', { unit: 'PERCENT', numerator: '12.00', denominator: '13.00' })] },
      { key: { kind: 'USER', id: 'u2', code: 'E2', name: 'Ravi' }, values: [kv('visit_adherence_pct', '50.00', { unit: 'PERCENT', numerator: '2.00', denominator: '4.00' })] },
      { key: { kind: 'USER', id: 'u3', code: 'E3', name: 'Neha' }, values: [kv('visit_adherence_pct', null, { unit: 'PERCENT', reason: 'NO_BASE', numerator: '0.00', denominator: '0.00' })] },
    ],
    totals: [kv('visit_adherence_pct', '77.78', { unit: 'PERCENT' })],
    pagination: { page: 1, pageSize: 5, total: 3 },
  });

  it('asks the server for the order (by the KPI, best first, the length) and shows its rows as sent, with the base', async () => {
    const fetchBreakdown = vi.fn(async () => answer());
    render(<Ranking testId="rk" title="Ranking" code="visit_adherence_pct" length={5} subject={{ kind: 'ORG' }} period={{ preset: 'THIS_WEEK' }} fetchBreakdown={fetchBreakdown} />);
    const rows = await screen.findAllByTestId('rk-row');
    expect(fetchBreakdown).toHaveBeenCalledWith({
      codes: ['visit_adherence_pct'],
      subject: { kind: 'ORG' },
      period: { preset: 'THIS_WEEK' },
      by: 'PEOPLE',
      sort: { by: 'VALUE', code: 'visit_adherence_pct', dir: 'DESC' },
      pageSize: 5,
    });
    expect(rows.map((r) => r.textContent?.slice(0, 6))).toEqual(['1Asha9', '2Ravi5', '3Neha—']);
    expect(screen.getByText('By Visit adherence %, best first')).toBeInTheDocument();
    expect(screen.getByTestId('rk-value-0')).toHaveTextContent('12 of 13');
    expect(screen.getByTestId('rk-value-2')).toHaveAttribute('data-state', 'NO_BASE');
    expect(screen.getByTestId('rk-value-2')).not.toHaveTextContent(/\b0\b/);
  });

  it('without a subject, a caller the server answers with a person (not placed in a team): no team, not an error', async () => {
    const fetchBreakdown = vi.fn(async (): Promise<KpiBreakdown> => {
      throw new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'by', code: 'NOT_ALLOWED' }] });
    });
    render(<Ranking testId="rk" title="Ranking" code="visit_adherence_pct" length={5} period={{ preset: 'THIS_WEEK' }} fetchBreakdown={fetchBreakdown} />);
    expect(await screen.findByText('You are not placed in a team, so there are no people to list here')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
  });
});

describe('too much at once (429 TOO_MANY_RUNNING, P11-K81)', () => {
  const tooMany = (scope: 'PERSON' | 'SERVER' | null) =>
    new ApiError({ code: 'RATE_LIMITED', message: 'Too many figures are being calculated. Please wait a moment', status: 429, details: scope ? { reason: 'TOO_MANY_RUNNING', scope, max: 4, retryAfterSeconds: 1 } : {} });
  const trend = (): KpiValues => ({ ...head, items: [{ ...kv('planned_visits', '9.00'), trend: trendOf(['4.00', '5.00', null]) }] });
  const ranking = (): KpiBreakdown => ({
    ...head,
    columns: [{ code: 'visit_adherence_pct', label: 'Visit adherence %', unit: 'PERCENT', direction: 'UP' }],
    rows: [{ key: { kind: 'USER', id: 'u1', code: 'E1', name: 'Asha' }, values: [kv('visit_adherence_pct', '92.31', { unit: 'PERCENT', numerator: '12.00', denominator: '13.00' })] }],
    totals: [kv('visit_adherence_pct', '92.31', { unit: 'PERCENT' })],
    pagination: { page: 1, pageSize: 5, total: 1 },
  });

  it('only the refused card says so calmly with Try again; the card beside it stays, and Try again asks again', async () => {
    const fetchValues = vi.fn(async () => trend());
    const fetchBreakdown = vi.fn<() => Promise<KpiBreakdown>>().mockRejectedValueOnce(tooMany('PERSON')).mockResolvedValueOnce(ranking());
    render(
      <>
        <VisitTrend testId="tr" title="Visits per day" codes={['planned_visits']} period={{ preset: 'THIS_WEEK' }} oneDay={false} fetchValues={fetchValues} />
        <Ranking testId="rk" title="Ranking" code="visit_adherence_pct" length={5} subject={{ kind: 'ORG' }} period={{ preset: 'THIS_WEEK' }} fetchBreakdown={fetchBreakdown} />
      </>,
    );
    const refused = await screen.findByTestId('insight-error');
    expect(refused).toHaveTextContent('You have several figures being calculated at the same time. Try again in a moment.');
    expect(refused).not.toHaveTextContent(/429|RATE_LIMITED|TOO_MANY/);
    expect(screen.getByText('Visits per day')).toBeInTheDocument();
    expect(screen.getAllByTestId('insight-error')).toHaveLength(1);
    fireEvent.click(within(refused).getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByTestId('rk-row')).toHaveLength(1);
    expect(screen.queryByTestId('insight-error')).toBeNull();
    expect(fetchValues).toHaveBeenCalledTimes(1);
  });

  it('the server being full has its own words; a 429 for another reason keeps the usual ones', async () => {
    const { unmount } = render(<Ranking testId="rk" title="Ranking" code="visit_adherence_pct" length={5} subject={{ kind: 'ORG' }} period={{ preset: 'THIS_WEEK' }} fetchBreakdown={vi.fn(async () => Promise.reject(tooMany('SERVER')))} />);
    expect(await screen.findByTestId('insight-error')).toHaveTextContent('Many figures are being calculated right now. Try again in a moment.');
    unmount();
    render(<Ranking testId="rk" title="Ranking" code="visit_adherence_pct" length={5} subject={{ kind: 'ORG' }} period={{ preset: 'THIS_WEEK' }} fetchBreakdown={vi.fn(async () => Promise.reject(tooMany(null)))} />);
    expect(await screen.findByTestId('insight-error')).toHaveTextContent('Too many requests. Wait a moment and try again.');
  });
});
