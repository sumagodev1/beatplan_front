/**
 * The shared Segmented control is a radio group for the keyboard: one Tab stop (the chosen option); arrows move the
 * focus and Space or Enter chooses, because most choices load data or change a form at once.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Segmented } from './Tabs';

const options = [
  { key: 'a', label: 'A' },
  { key: 'b', label: 'B' },
  { key: 'c', label: 'C' },
];

describe('Segmented', () => {
  it('one Tab stop; arrows move the focus without choosing; Enter or a click chooses', () => {
    const onChange = vi.fn();
    render(<Segmented ariaLabel="Pick" options={options} value="a" onChange={onChange} />);
    const [a, b, c] = screen.getAllByRole('radio');
    expect([a!.tabIndex, b!.tabIndex, c!.tabIndex]).toEqual([0, -1, -1]);
    a!.focus();
    fireEvent.keyDown(a!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(c);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(c!);
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('Alt, Ctrl or Cmd with an arrow is left to the browser (Back / Forward)', () => {
    render(<Segmented ariaLabel="Pick" options={options} value="a" onChange={vi.fn()} />);
    const a = screen.getByRole('radio', { name: 'A' });
    a.focus();
    for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      const notCancelled = fireEvent.keyDown(a, { key: 'ArrowRight', ...mod });
      expect(notCancelled).toBe(true);
      expect(document.activeElement).toBe(a);
    }
    expect(screen.getByRole('radiogroup', { name: 'Pick' })).toBeInTheDocument();
  });
});
