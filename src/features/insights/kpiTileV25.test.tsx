/** Phase 11 contract v2.5 (§2.8b, P11-C52, P11-C54, P11-C55): figures that leave people out, and reasons a tile must survive. */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { kpiValuesSchema } from './answerSchemas';
import { KpiTile } from './KpiTile';
import type { KpiValue } from './types';

const distance: KpiValue = { code: 'distance_km', label: 'Distance', unit: 'DISTANCE', direction: 'NONE', value: '42.50', definitionVersion: 1 };
const achievement: KpiValue = { code: 'target_achievement_pct', label: 'Target achievement', unit: 'PERCENT', direction: 'UP', value: '80.00', definitionVersion: 1 };

describe('KpiTile v2.5', () => {
  it('SCOPE: a dash and "only people you can’t see here had a value", never 0, no arrow or base', () => {
    render(<KpiTile value={{ ...distance, value: null, reason: 'SCOPE', previous: '10.00', changePct: null }} />);
    const tile = screen.getByTestId('kpi-tile-distance_km');
    expect(tile).toHaveAttribute('data-state', 'SCOPE');
    expect(tile).toHaveTextContent('—');
    expect(tile).not.toHaveTextContent(/\b0\b/);
    expect(screen.getByTestId('kpi-tile-reason')).toHaveTextContent('Only people you can’t see here had a value');
    expect(screen.queryByTestId('kpi-tile-change')).toBeNull();
    expect(screen.queryByTestId('kpi-tile-base')).toBeNull();
  });

  it('hiddenPeople on a value: the figure, and that people the caller can’t see are not in it', () => {
    render(<KpiTile value={{ ...distance, hiddenPeople: true }} />);
    expect(screen.getByTestId('kpi-tile-distance_km')).toHaveTextContent('42.5');
    expect(screen.getByTestId('kpi-tile-hidden-people')).toHaveTextContent('Without people you can’t see here, for example those who have moved to another team');
  });

  it('PARTIAL: no achievement, no level, no arrow; actual and target as sent, with the people left out', () => {
    render(
      <KpiTile value={{ ...achievement, value: null, reason: 'PARTIAL', numerator: '120.00', denominator: '200.00', hiddenPeople: true, level: undefined, previous: '50.00', changePoints: null }} />,
    );
    const tile = screen.getByTestId('kpi-tile-target_achievement_pct');
    expect(tile).toHaveAttribute('data-state', 'PARTIAL');
    expect(tile).toHaveTextContent('—');
    expect(screen.getByTestId('kpi-tile-reason')).toHaveTextContent('No achievement here, because some people in this target can’t be seen by you');
    expect(screen.getByTestId('kpi-tile-base')).toHaveTextContent('120 of 200');
    expect(screen.getByTestId('kpi-tile-hidden-people')).toBeInTheDocument();
    expect(tile).not.toHaveTextContent('60');
    expect(screen.queryByTestId('kpi-tile-change')).toBeNull();
  });

  it('a change of null although both values are there: the figure before, no arrow', () => {
    render(<KpiTile value={{ ...distance, previous: '40.00', changePct: null, hiddenPeople: true }} />);
    expect(screen.queryByTestId('kpi-tile-change')).toBeNull();
    expect(screen.getByTestId('kpi-tile-previous')).toHaveTextContent('Before');
  });

  it('a reason this web does not know yet: "not available", and the answer is still read', () => {
    const answer = {
      subject: { kind: 'ORG' },
      period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', running: false, closed: false },
      currency: 'INR',
      generatedAt: '2027-01-11T00:00:00Z',
      asOf: '2027-01-11T00:00:00Z',
      omitted: [{ code: 'x', reason: 'SOMETHING_NEW' }],
      hiddenPeople: true,
      items: [{ ...distance, value: null, reason: 'SOMETHING_NEW', trend: [{ from: '2027-01-04', to: '2027-01-04', value: null, reason: 'SCOPE' }] }],
    };
    const parsed = kpiValuesSchema.parse(answer);
    expect(parsed.hiddenPeople).toBe(true);
    render(<KpiTile value={parsed.items[0]} />);
    expect(screen.getByTestId('kpi-tile-reason')).toHaveTextContent('This figure is not available here');
    expect(screen.getByTestId('kpi-tile-distance_km')).toHaveTextContent('—');
  });
});
