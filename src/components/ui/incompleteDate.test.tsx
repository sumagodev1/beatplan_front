/**
 * GAPS P10-W49: a half-cleared optional date ('' with validity.badInput in Chromium) is not saved silently as "not
 * given": the acting footer button of the dialog or drawer is held back and the date gets the focus. jsdom has no
 * date segments, so the browser's flag is set on the element here; e2e/p11-w1.spec.ts clears a real segment.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from './Button';
import { Dialog, Drawer } from './Overlay';
import { Card } from './Card';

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
      <Overlay
        open
        onClose={cancel}
        title="Edit"
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save}>
              Save
            </Button>
          </>
        }
      >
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
      <Overlay
        open
        onClose={() => {}}
        title="Edit"
        footer={
          <Button variant="danger" onClick={save}>
            Delete
          </Button>
        }
      >
        <input type="date" aria-label="Ends on" defaultValue="" />
        <input type="date" aria-label="Starts on" defaultValue="2027-01-11" />
      </Overlay>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('overlay-incomplete-date')).toBeNull();
  });
});

describe('outside dialogs: forms, cards (settings tabs, wizard steps) and table rows (inline edits)', () => {
  it.each([
    ['a form', (children: React.ReactNode) => <form onSubmit={(e) => e.preventDefault()}>{children}</form>],
    ['a card', (children: React.ReactNode) => <Card>{children}</Card>],
    [
      'a table row',
      (children: React.ReactNode) => (
        <table>
          <tbody>
            <tr>
              <td>{children}</td>
            </tr>
          </tbody>
        </table>
      ),
    ],
  ])('in %s, Save is held back with the reason next to the date; secondary buttons are not', (_n, wrap) => {
    const save = vi.fn();
    const other = vi.fn();
    render(
      wrap(
        <>
          <input type="date" aria-label="Valid until" defaultValue="" />
          <Button onClick={other}>Add a row</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>,
      ),
    );
    const date = screen.getByLabelText('Valid until') as HTMLInputElement;
    halfClear(date);
    const report = vi.fn(() => false);
    date.reportValidity = report;
    const custom = vi.spyOn(date, 'setCustomValidity');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(date).toHaveFocus();
    expect(report).toHaveBeenCalled();
    expect(custom).toHaveBeenLastCalledWith(expect.stringContaining('A date here is not complete'));
    fireEvent.click(screen.getByRole('button', { name: 'Add a row' }));
    expect(other).toHaveBeenCalled();
    finish(date);
    fireEvent.input(date);
    expect(custom).toHaveBeenLastCalledWith('');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a date emptied in all its parts after being held frees the form, even without an input event', () => {
    const save = vi.fn();
    render(
      <form onSubmit={(e) => e.preventDefault()}>
        <input type="date" aria-label="Valid until" defaultValue="" />
        <Button variant="primary" onClick={save}>
          Save
        </Button>
      </form>,
    );
    const date = screen.getByLabelText('Valid until') as HTMLInputElement;
    halfClear(date);
    date.reportValidity = () => false;
    const custom = vi.spyOn(date, 'setCustomValidity');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    // Chromium: clearing the remaining parts keeps the value '' — no input event, badInput is gone
    finish(date);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(custom).toHaveBeenLastCalledWith('');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a filter date in a panel’s header actions does not hold back the button beside it', async () => {
    const { Panel } = await import('./Card');
    const create = vi.fn();
    render(
      <Panel
        title="Visits"
        actions={
          <>
            <input type="date" aria-label="From" defaultValue="" />
            <Button variant="primary" onClick={create}>
              New
            </Button>
          </>
        }
      >
        rows
      </Panel>,
    );
    halfClear(screen.getByLabelText('From'));
    fireEvent.click(screen.getByRole('button', { name: 'New' }));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("a date outside the button's form or card (e.g. a page filter) does not hold it back", () => {
    const save = vi.fn();
    render(
      <>
        <input type="date" aria-label="Filter from" defaultValue="" />
        <Card>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </Card>
      </>,
    );
    halfClear(screen.getByLabelText('Filter from'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledTimes(1);
  });
});
