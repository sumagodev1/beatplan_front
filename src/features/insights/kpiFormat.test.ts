/** Phase 11 §2.2a / §8.2a (v2.1): a figure per unit on a tile, the base, and the change to the period before. */
import { describe, expect, it } from 'vitest';
import { changeView, formatBase, formatFull, formatTile } from './kpiFormat';

describe('formatTile — units of §2.2a', () => {
  it('PERCENT and DISTANCE always with 1 decimal', () => {
    expect(formatTile('100.00', 'PERCENT')).toBe('100.0%');
    expect(formatTile('63.15', 'PERCENT')).toBe('63.2%');
    expect(formatTile('-0.04', 'PERCENT')).toBe('0.0%');
    expect(formatTile('12.00', 'DISTANCE')).toBe('12.0 km');
    expect(formatTile('1234.56', 'DISTANCE')).toBe('1,234.6 km');
  });

  it('COUNT with 1 decimal and without a final ".0"', () => {
    expect(formatTile('19.00', 'COUNT')).toBe('19');
    expect(formatTile('4.50', 'COUNT')).toBe('4.5');
    expect(formatTile('1234567.00', 'COUNT')).toBe('12,34,567');
  });

  it('DURATION as whole minutes, then hours and minutes', () => {
    expect(formatTile('105.00', 'DURATION')).toBe('1 h 45 min');
    expect(formatTile('120.00', 'DURATION')).toBe('2 h');
    expect(formatTile('45.49', 'DURATION')).toBe('45 min');
    expect(formatTile('0.40', 'DURATION')).toBe('0 min');
    expect(formatTile('-90.00', 'DURATION')).toBe('-1 h 30 min');
  });

  it('CURRENCY not shortened: 2 decimals in the organization currency', () => {
    expect(formatTile('2400.75', 'CURRENCY', 'INR')).toBe('₹2,400.75');
    expect(formatTile('1234567.05', 'CURRENCY', 'INR')).toBe('₹12,34,567.05');
    expect(formatTile('-2400.75', 'CURRENCY', 'INR')).toBe('-₹2,400.75');
    expect(formatTile('10.00', 'CURRENCY', 'USD')).toBe('$10.00');
    // a code Intl does not know is still shown, never dropped
    expect(formatTile('10.00', 'CURRENCY', 'XYZ1')).toBe('10.00 XYZ1');
  });

  it('null is a dash, never 0', () => {
    expect(formatTile(null, 'COUNT')).toBe('—');
    expect(formatTile(undefined, 'PERCENT')).toBe('—');
  });

  it('the full figure (tables, screen readers) keeps both decimals', () => {
    expect(formatFull('63.15', 'PERCENT')).toBe('63.15%');
    expect(formatFull('19.00', 'COUNT')).toBe('19.00');
    expect(formatFull('105.00', 'DURATION')).toBe('105.00 min');
    expect(formatFull('2400.75', 'CURRENCY', 'INR')).toBe('₹2,400.75');
    expect(formatFull('2400.75', 'CURRENCY')).toBe('2,400.75');
    expect(formatFull(null, 'COUNT')).toBe('—');
  });

  it('base "12 of 19" by the COUNT rule', () => {
    expect(formatBase('12.00', '19.00')).toBe('12 of 19');
    expect(formatBase('4.50', '6.00')).toBe('4.5 of 6');
    expect(formatBase(undefined, '6.00')).toBeNull();
  });
});

describe('changeView — §8.2a', () => {
  it('PERCENT uses changePoints, every other unit changePct', () => {
    expect(changeView({ unit: 'PERCENT', direction: 'UP', previous: '60.00', changePoints: '3.15', changePct: '5.25' }).text).toBe('+3.2 pts');
    expect(changeView({ unit: 'COUNT', direction: 'UP', previous: '20.00', changePoints: '3.15', changePct: '-25.00' }).text).toBe('-25.0%');
  });

  it('colours by direction: UP good when up, DOWN good when down, NONE never', () => {
    expect(changeView({ unit: 'COUNT', direction: 'UP', changePct: '10.00' })).toMatchObject({ arrow: 'up', tone: 'good' });
    expect(changeView({ unit: 'COUNT', direction: 'UP', changePct: '-10.00' })).toMatchObject({ arrow: 'down', tone: 'bad' });
    expect(changeView({ unit: 'DURATION', direction: 'DOWN', changePct: '-10.00' })).toMatchObject({ arrow: 'down', tone: 'good' });
    expect(changeView({ unit: 'DURATION', direction: 'DOWN', changePct: '10.00' })).toMatchObject({ arrow: 'up', tone: 'bad' });
    expect(changeView({ unit: 'COUNT', direction: 'NONE', changePct: '10.00' })).toMatchObject({ arrow: 'up', tone: 'neutral' });
  });

  it('no change (null) → "Before: …" without an arrow; a change that rounds to 0 has no arrow', () => {
    expect(changeView({ unit: 'PERCENT', direction: 'UP', previous: '60.00', changePoints: null })).toEqual({ text: null, arrow: null, tone: 'neutral', previous: 'Before: 60.0%' });
    expect(changeView({ unit: 'PERCENT', direction: 'UP', previous: null, changePoints: null }).previous).toBe('Before: —');
    expect(changeView({ unit: 'COUNT', direction: 'UP', changePct: '0.04' })).toMatchObject({ text: '0.0%', arrow: null, tone: 'neutral' });
    expect(changeView({ unit: 'COUNT', direction: 'UP' }).previous).toBeNull();
  });
});
