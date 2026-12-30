/** Phase 11 W2: a dashboard's KPI row from POST /kpis/values, in every state (§3.3, §9). */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/api/errors';
import { KpiRow } from './KpiRow';
import type { KpiValues } from '../types';

const answer = (over: Partial<KpiValues> = {}): KpiValues => ({
  subject: { kind: 'ORG' },
  period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', preset: 'LAST_WEEK', running: false, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-11T04:30:00.000Z',
  asOf: '2027-01-11T04:30:00.000Z',
  omitted: [],
  items: [
    { code: 'planned_visits', label: 'Planned visits', unit: 'COUNT', direction: 'NONE', value: '23.00', definitionVersion: 1, previous: '0.00' },
    { code: 'distance_travelled', label: 'Distance', unit: 'DISTANCE', direction: 'NONE', value: '66.50', hiddenPeople: true, definitionVersion: 1, previous: null },
  ],
  ...over,
});
const row = (fetchValues: () => Promise<KpiValues>) =>
  render(<KpiRow testId="row" title="Visits" codes={['planned_visits', 'distance_travelled']} subject={{ kind: 'ORG' }} period={{ preset: 'LAST_WEEK' }} fetchValues={fetchValues} />);

describe('KpiRow', () => {
  it('asks once with the codes, subject, period and the figure before; shows the answer’s period and its tiles', async () => {
    const fetchValues = vi.fn(() => Promise.resolve(answer()));
    row(fetchValues);
    expect(await screen.findByTestId('kpi-tile-planned_visits')).toHaveTextContent('23');
    expect(fetchValues).toHaveBeenCalledWith({ codes: ['planned_visits', 'distance_travelled'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, compare: 'PREVIOUS' });
    expect(screen.getByTestId('row-period')).toHaveTextContent(/2027/);
    expect(screen.getByTestId('kpi-tile-hidden-people')).toHaveTextContent('Without people you can’t see here');
  });

  it('a KPI in omitted is left out', async () => {
    row(() => Promise.resolve(answer({ omitted: [{ code: 'distance_travelled', reason: 'PERMISSION' }] })));
    await screen.findByTestId('kpi-tile-planned_visits');
    expect(screen.queryByTestId('kpi-tile-distance_travelled')).toBeNull();
  });

  it('nothing open to the caller: empty, with what to do', async () => {
    row(() =>
      Promise.resolve(
        answer({
          omitted: [
            { code: 'planned_visits', reason: 'MODULE' },
            { code: 'distance_travelled', reason: 'PERMISSION' },
          ],
          items: [],
        }),
      ),
    );
    expect(await screen.findByText('None of these figures is open to you')).toBeInTheDocument();
  });

  it('a 404 on a card: no figures for this choice; another error: Retry asks again', async () => {
    const { unmount } = row(() => Promise.reject(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'x' })));
    expect(await screen.findByTestId('insight-not-for-choice')).toHaveTextContent('This card has no figures for this choice');
    unmount();
    const fetchValues = vi.fn(() => Promise.reject(new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'x' })));
    row(fetchValues);
    fireEvent.click(await screen.findByRole('button', { name: /Retry|Try again/ }));
    await waitFor(() => expect(fetchValues).toHaveBeenCalledTimes(2));
  });

  it('without a subject the server chooses it (P11-C40): nothing sent, the row names what was chosen', async () => {
    const fetchValues = vi.fn(async () => answer({ subject: { kind: 'NODE', id: 'n1', code: 'NSK-A', name: 'Nashik Area' } }));
    render(<KpiRow testId="row" title="Visits" codes={['planned_visits']} period={{ preset: 'LAST_WEEK' }} fetchValues={fetchValues} />);
    expect(await screen.findByTestId('row-subject')).toHaveTextContent('Nashik Area');
    expect(fetchValues).toHaveBeenCalledWith({ codes: ['planned_visits'], period: { preset: 'LAST_WEEK' }, compare: 'PREVIOUS' });
  });
  it('a subject that was asked is not named again', async () => {
    row(async () => answer());
    await screen.findByTestId('row-period');
    expect(screen.queryByTestId('row-subject')).toBeNull();
  });
});
