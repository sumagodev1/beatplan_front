/** Phase 11 §2.2a (v2.1): rounding on tiles, with the contract's test table (the phone has the same table). */
import { describe, expect, it } from 'vitest';
import { dropZeroDecimal, groupDigits, isDecimalString, minutesParts, shorten } from './decimal';

describe('shorten — §2.2a test table', () => {
  it.each([
    ['63.15', '63.2'],
    ['-63.15', '-63.2'],
    ['63.14', '63.1'],
    ['-0.05', '-0.1'],
    ['-0.04', '0.0'],
    ['0.00', '0.0'],
    ['99.95', '100.0'],
    ['99.94', '99.9'],
    ['9007199254740993.15', '9007199254740993.2'],
  ])('%s → %s (1 decimal)', (input, out) => {
    expect(shorten(input, 1)).toBe(out);
  });

  it.each([
    ['0.49', '0'],
    ['59.50', '60'],
    ['90.50', '91'],
    ['-0.50', '-1'],
  ])('%s → %s (0 decimals)', (input, out) => {
    expect(shorten(input, 0)).toBe(out);
  });

  it('carries through every 9 and never leaves a "-0"', () => {
    expect(shorten('999.95', 1)).toBe('1000.0');
    expect(shorten('-999.95', 1)).toBe('-1000.0');
    expect(shorten('-0.49', 0)).toBe('0');
    expect(shorten('-0.00', 1)).toBe('0.0');
    expect(shorten('0.95', 0)).toBe('1');
  });

  it('keeps digits a binary number would lose', () => {
    // 2^53 + 1 is not a double: Number() would give …992
    expect(shorten('9007199254740993.04', 0)).toBe('9007199254740993');
    expect(shorten('123456789012345678901.25', 1)).toBe('123456789012345678901.3');
  });

  it('accepts a whole number or a longer fraction and refuses anything else', () => {
    expect(shorten('19', 1)).toBe('19.0');
    expect(shorten('1.249', 1)).toBe('1.2');
    expect(shorten('1.25', 1)).toBe('1.3');
    for (const bad of ['', '1e3', 'NaN', '1,5', '.5', '+1.00', '1.']) expect(() => shorten(bad, 1)).toThrow();
    expect(isDecimalString('-0.05')).toBe(true);
    expect(isDecimalString('Infinity')).toBe(false);
  });
});

describe('the COUNT rule, separators and minutes', () => {
  it('drops only a final ".0"', () => {
    expect(dropZeroDecimal(shorten('19.00', 1))).toBe('19');
    expect(dropZeroDecimal(shorten('4.50', 1))).toBe('4.5');
    expect(dropZeroDecimal(shorten('10.04', 1))).toBe('10');
    expect(dropZeroDecimal('100')).toBe('100');
  });

  it('groups digits as the locale does, without turning the figure into a number', () => {
    expect(groupDigits('1234567.5', 'en-IN')).toBe('12,34,567.5');
    expect(groupDigits('1234567.5', 'en-US')).toBe('1,234,567.5');
    expect(groupDigits('-1234.00', 'en-IN')).toBe('-1,234.00');
    expect(groupDigits('999', 'en-IN')).toBe('999');
    expect(groupDigits('9007199254740993', 'en-US')).toBe('9,007,199,254,740,993');
  });

  it('turns minutes into whole hours and minutes', () => {
    expect(minutesParts('105.00')).toEqual({ negative: false, hours: 1n, minutes: 45n });
    expect(minutesParts('59.50')).toEqual({ negative: false, hours: 1n, minutes: 0n });
    expect(minutesParts('-90.49')).toEqual({ negative: true, hours: 1n, minutes: 30n });
    expect(minutesParts('0.40')).toEqual({ negative: false, hours: 0n, minutes: 0n });
  });
});
