/** Phase 11 W1: the KPI tile in every state of §8.2a (v2.1), and the notes said once per answer. */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { KpiTile } from './KpiTile';
import { InsightNotes } from './InsightAnswer';
import type { KpiValue } from './types';

const adherence: KpiValue = {
  code: 'visit_adherence_pct',
  label: 'Visit adherence',
  unit: 'PERCENT',
  direction: 'UP',
  value: '63.15',
  numerator: '12.00',
  denominator: '19.00',
  level: 'WARN',
  definitionVersion: 1,
  previous: '60.00',
  previousPeriod: { from: '2026-12-28', to: '2027-01-03' },
  changePoints: '3.15',
};

describe('KpiTile', () => {
  it('value: shortened figure, base, level in words, change in points and the figure before', () => {
    render(<KpiTile value={adherence} />);
    const tile = screen.getByTestId('kpi-tile-visit_adherence_pct');
    expect(tile).toHaveAttribute('data-state', 'VALUE');
    expect(tile).toHaveTextContent('Visit adherence');
    expect(tile).toHaveTextContent('63.2%');
    expect(screen.getByTestId('kpi-tile-full')).toHaveTextContent('63.15%');
    expect(screen.getByTestId('kpi-tile-base')).toHaveTextContent('12 of 19');
    expect(within(tile).getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByTestId('kpi-tile-change')).toHaveTextContent('+3.2 pts');
    expect(screen.getByTestId('kpi-tile-change').className).toContain('emerald');
    expect(screen.getByTestId('kpi-tile-previous')).toHaveTextContent('Before: 60.0%');
  });

  it('a fall where lower is better is good; a change of null shows only the figure before', () => {
    const { rerender } = render(
      <KpiTile
        value={{
          ...adherence,
          code: 'travel',
          unit: 'DURATION',
          direction: 'DOWN',
          value: '105.00',
          changePct: '-12.50',
          changePoints: undefined,
          previous: '120.00',
          level: undefined,
          numerator: undefined,
          denominator: undefined,
        }}
      />,
    );
    expect(screen.getByTestId('kpi-tile-travel')).toHaveTextContent('1 h 45 min');
    expect(screen.getByTestId('kpi-tile-change')).toHaveTextContent('-12.5%');
    expect(screen.getByTestId('kpi-tile-change').className).toContain('emerald');
    expect(screen.queryByTestId('kpi-tile-base')).toBeNull();
    rerender(<KpiTile value={{ ...adherence, changePoints: null, previous: null }} />);
    expect(screen.queryByTestId('kpi-tile-change')).toBeNull();
    expect(screen.getByTestId('kpi-tile-previous')).toHaveTextContent('Before: —');
    // B5: the server says why there is no figure before; WEB_ONLY concerns the phone only
    rerender(<KpiTile value={{ ...adherence, changePoints: null, previous: null, previousReason: 'NO_BASE' }} />);
    expect(screen.queryByTestId('kpi-tile-previous')).toBeNull();
    expect(screen.getByTestId('kpi-tile-no-previous')).toHaveTextContent(/^No comparison with the period before: /);
    rerender(<KpiTile value={{ ...adherence, changePoints: null, previous: null, previousReason: 'WEB_ONLY' }} />);
    expect(screen.queryByTestId('kpi-tile-no-previous')).toBeNull();
    expect(screen.getByTestId('kpi-tile-previous')).toHaveTextContent('Before: —');
  });

  it.each([
    ['NO_BASE', 'Nothing to count yet'],
    ['RETENTION', 'Location figures this old are no longer kept'],
    ['BUILDING', 'This figure is still being prepared'],
  ] as const)('no figure (%s): a dash and the reason, no arrow, no base, no level', (reason, text) => {
    render(<KpiTile value={{ ...adherence, value: null, reason }} />);
    const tile = screen.getByTestId('kpi-tile-visit_adherence_pct');
    expect(tile).toHaveAttribute('data-state', reason);
    expect(tile).toHaveTextContent('—');
    expect(screen.getByTestId('kpi-tile-reason')).toHaveTextContent(text);
    expect(screen.queryByTestId('kpi-tile-change')).toBeNull();
    expect(screen.queryByTestId('kpi-tile-base')).toBeNull();
    expect(within(tile).queryByText('Needs attention')).toBeNull();
  });

  it('omitted (PERMISSION, MODULE, SCOPE …): left out without a message', () => {
    for (const reason of ['PERMISSION', 'MODULE', 'SCOPE', 'INACTIVE', 'NOT_DEFINED'] as const) {
      const { container, unmount } = render(<KpiTile omitted={reason} value={adherence} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('calculating: a skeleton that says so to screen readers', () => {
    render(<KpiTile loading />);
    expect(screen.getByTestId('kpi-tile-loading')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Calculating the figures…')).toBeInTheDocument();
  });

  it('changed after closure: the closed figure and "Now … after late data"', () => {
    render(<KpiTile value={{ ...adherence, changedSinceClosure: true, current: '64.25' }} />);
    expect(screen.getByTestId('kpi-tile-visit_adherence_pct')).toHaveTextContent('63.2%');
    expect(screen.getByTestId('kpi-tile-after-closure')).toHaveTextContent('Now 64.3% after late data');
  });

  it('a definition that changed in the period says which version counted', () => {
    render(<KpiTile value={{ ...adherence, definitionVersion: 2, definitionChanged: { from: '2027-01-06', version: 2 } }} />);
    expect(screen.getByTestId('kpi-tile-definition')).toHaveTextContent('version 2');
  });

  it('currency in the organization currency, not shortened', () => {
    render(
      <KpiTile currency="INR" value={{ ...adherence, code: 'order_value', unit: 'CURRENCY', value: '2400.75', changePct: '25.00', changePoints: undefined, previous: '1920.60', level: 'GOOD' }} />,
    );
    expect(screen.getByTestId('kpi-tile-order_value')).toHaveTextContent('₹2,400.75');
    expect(screen.getByTestId('kpi-tile-previous')).toHaveTextContent('Before: ₹1,920.60');
    expect(screen.getByText('Good')).toBeInTheDocument();
  });
});

describe('InsightNotes — once per answer', () => {
  const head = { asOf: '2027-01-11T04:30:00.000Z', generatedAt: '2027-01-11T04:30:00.000Z' };
  it('says nothing when the figures are fresh and complete', () => {
    const { container } = render(<InsightNotes answer={head} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('as of (only when it differs), building and restated', () => {
    render(
      <InsightNotes answer={{ asOf: '2027-01-11T04:00:00.000Z', generatedAt: head.generatedAt, building: { from: '2026-10-01' }, restated: { on: '2027-01-06', codes: ['visit_adherence_pct'] } }} />,
    );
    const notes = screen.getByTestId('insight-notes');
    expect(notes.querySelector('[data-note="asOf"]')).toHaveTextContent(/^Figures as of /);
    expect(notes.querySelector('[data-note="building"]')).toHaveTextContent('Older figures are still being prepared');
    expect(notes.querySelector('[data-note="restated"]')).toHaveTextContent(/^Calculated again with the new rules on /);
    // asOf older than generatedAt: marks are open, so the figures can still change (an organization that just started)
    expect(notes.querySelector('[data-note="calculating"]')).toHaveTextContent('Some figures are still being calculated and can change.');
    expect(notes.querySelectorAll('li')).toHaveLength(4);
  });
});
