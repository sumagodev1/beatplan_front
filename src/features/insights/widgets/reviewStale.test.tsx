/**
 * Phase 11 W3, one rule for every insights page (review of W5 and W7): a dashboard card's answer belongs to its
 * question. Another period dims the old tiles at once, says so and makes them inert; the same question asked again
 * keeps them as they are.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { KpiRow } from './KpiRow';
import type { KpiValues, Period } from '../types';

const answer = (): KpiValues => ({
  subject: { kind: 'ORG' },
  period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', preset: 'LAST_WEEK', running: false, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-11T04:30:00.000Z',
  asOf: '2027-01-11T04:30:00.000Z',
  omitted: [],
  items: [{ code: 'planned_visits', label: 'Planned visits', unit: 'COUNT', direction: 'NONE', value: '23.00', definitionVersion: 1, previous: '0.00' }],
});
const never = () => new Promise<never>(() => undefined);
const row = (period: Period, fetchValues: () => Promise<KpiValues>) => (
  <KpiRow testId="row" title="Visits" codes={['planned_visits']} subject={{ kind: 'ORG' }} period={period} fetchValues={fetchValues} />
);

describe('dashboard cards: an answer belongs to its question', () => {
  it('another period: the old tiles are dimmed, inert and said to be outdated; the old period is not shown as the new', async () => {
    let n = 0;
    const fetchValues = vi.fn(() => (++n === 1 ? Promise.resolve(answer()) : never()));
    const { rerender } = render(row({ preset: 'LAST_WEEK' }, fetchValues));
    await screen.findByTestId('kpi-tile-planned_visits');
    expect(screen.queryByTestId('answer-outdated')).toBeNull();
    rerender(row({ preset: 'THIS_MONTH' }, fetchValues));
    await waitFor(() => expect(fetchValues).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('answer-outdated')).toHaveTextContent('Loading the figures for your new choice');
    expect(screen.getByTestId('kpi-tile-planned_visits').closest('[inert]')).not.toBeNull();
    expect(screen.queryByTestId('row-period')).toBeNull();
  });
});
