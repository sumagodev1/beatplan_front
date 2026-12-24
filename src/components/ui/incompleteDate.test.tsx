/**
 * GAPS P10-W49: a half-cleared optional date ('' with validity.badInput in Chromium) is not saved silently as "not
 * given": the acting footer button of the dialog or drawer is held back and the date gets the focus. jsdom has no
 * date segments, so the browser's flag is set on the element here; e2e/p11-w1.spec.ts clears a real segment.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from './Button';
import { Dialog, Drawer } from './Overlay';

function halfClear(el: HTMLElement) {
  Object.defineProperty(el, 'validity', { configurable: true, value: { ...(el as HTMLInputElement).validity, badInput: true } });
  el.getClientRects = () => [{}] as unknown as DOMRectList;
}
function finish(el: HTMLElement) {
  Object.defineProperty(el, 'validity', { configurable: true, value: { badInput: false } });
}

describe.each([
  ['Dialog', Dialog],
  ['Drawer', Drawer],
] as const)('%s with a half-cleared date', (_name, Overlay) => {
  it('holds back Save, focuses the date and says why; Cancel still works', () => {
    const save = vi.fn();
    const cancel = vi.fn();
    render(
      <Overlay open onClose={cancel} title="Edit" footer={<><Button variant="ghost" onClick={cancel}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
        <input type="date" aria-label="Ends on" defaultValue="" />
      </Overlay>,
    );
    const date = screen.getByLabelText('Ends on');
    halfClear(date);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(date).toHaveFocus();
    expect(screen.getByTestId('overlay-incomplete-date')).toHaveTextContent('A date here is not complete');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalled();

    finish(date);
    fireEvent.input(date);
    expect(screen.queryByTestId('overlay-incomplete-date')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('an empty or complete date does not hold anything back', () => {
    const save = vi.fn();
    render(
      <Overlay open onClose={() => {}} title="Edit" footer={<Button variant="danger" onClick={save}>Delete</Button>}>
        <input type="date" aria-label="Ends on" defaultValue="" />
        <input type="date" aria-label="Starts on" defaultValue="2027-01-11" />
      </Overlay>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('overlay-incomplete-date')).toBeNull();
  });
});
