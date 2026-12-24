/** Phase 11 §2.5, §2.7, §8.2a (v2.3): a figure without a value never reads as 0; a score names its missing parts; closed weeks. */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { KpiTile } from './KpiTile';
import { InsightNotes } from './InsightAnswer';
import type { KpiValue } from './types';

const score: KpiValue = {
  code: 'productivity_score',
  label: 'Productivity score',
  unit: 'PERCENT',
  direction: 'UP',
  value: null,
  reason: 'BUILDING',
  missingComponents: [
    { code: 'coverage_pct', label: 'Coverage %', reason: 'BUILDING' },
    { code: 'visit_adherence_pct', label: 'Visit adherence %', reason: 'BUILDING' },
  ],
  definitionVersion: 2,
};

const visits: KpiValue = { code: 'completed_visits', label: 'Completed visits', unit: 'COUNT', direction: 'UP', value: '12.00', definitionVersion: 2 };

describe('KpiTile (v2.3)', () => {
  it('a score without a value names the missing parts in the server’s words, on screen and for screen readers', () => {
    render(<KpiTile value={score} />);
    const tile = screen.getByTestId('kpi-tile-productivity_score');
    expect(tile).toHaveAttribute('data-state', 'BUILDING');
    expect(screen.getByTestId('kpi-tile-reason')).toHaveTextContent('Not available yet: Coverage % and Visit adherence %');
    expect(screen.getByTestId('kpi-tile-full')).toHaveTextContent('Not available yet: Coverage % and Visit adherence %');
    expect(tile).not.toHaveTextContent(/\b0(\.0)?%/);
  });

  it.each(['NO_BASE', 'RETENTION', 'BUILDING'] as const)('%s is never shown as 0, also when the parts and the figure before are 0', (reason) => {
    render(<KpiTile value={{ ...visits, value: null, reason, numerator: '0.00', denominator: '0.00', trend: [{ from: '2027-01-04', to: '2027-01-10', value: null, reason }] }} />);
    const tile = screen.getByTestId('kpi-tile-completed_visits');
    expect(tile).toHaveTextContent('—');
    expect(tile).not.toHaveTextContent(/(^|\s)0(\s|$)/);
    expect(screen.queryByTestId('kpi-tile-base')).toBeNull();
  });

  it('a closed week whose figure changed: the closed figure, and the current one beside it', () => {
    render(<KpiTile value={{ ...visits, value: '12.00', current: '14.00', changedSinceClosure: true }} />);
    expect(screen.getByTestId('kpi-tile-completed_visits')).toHaveTextContent('12');
    expect(screen.getByTestId('kpi-tile-after-closure')).toHaveTextContent('Now 14 after late data');
  });

  it('pending visits of a closed week: `current` without `changedSinceClosure` adds no second line', () => {
    render(<KpiTile value={{ ...visits, code: 'pending_visits', value: '3.00', current: '0.00' }} />);
    expect(screen.queryByTestId('kpi-tile-after-closure')).toBeNull();
  });

  it('a week closed before closed figures were kept says the figure is today’s', () => {
    render(<KpiTile value={{ ...visits, closedValueAvailable: false }} />);
    expect(screen.getByTestId('kpi-tile-live-only')).toHaveTextContent('This week was closed before closed figures were kept; this is today’s figure');
  });
});

describe('InsightNotes (v2.3)', () => {
  const at = '2027-01-11T04:30:00.000Z';
  const period = { from: '2027-01-04', to: '2027-01-10', running: false };
  it('a closed week says its figures are those of the closure', () => {
    render(<InsightNotes answer={{ asOf: at, generatedAt: at, period: { ...period, kind: 'WEEK', closed: true } }} />);
    expect(screen.getByTestId('insight-notes').querySelector('[data-note="closedWeek"]')).toHaveTextContent('This week is closed: figures show their value at the closure');
  });

  it('a month says it can differ from the sum of its closed weeks', () => {
    render(<InsightNotes answer={{ asOf: at, generatedAt: at, period: { from: '2026-12-01', to: '2026-12-31', running: false, kind: 'MONTH', closed: true } }} />);
    expect(screen.getByTestId('insight-notes').querySelector('[data-note="monthLive"]')).toHaveTextContent('A month always shows today’s figures, so it can differ from the sum of its closed weeks');
  });

  it('an open week and a running month have no such note', () => {
    const { container, rerender } = render(<InsightNotes answer={{ asOf: at, generatedAt: at, period: { ...period, kind: 'WEEK', closed: false } }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<InsightNotes answer={{ asOf: at, generatedAt: at, period: { from: '2027-01-01', to: '2027-01-31', running: true, kind: 'MONTH', closed: false } }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
