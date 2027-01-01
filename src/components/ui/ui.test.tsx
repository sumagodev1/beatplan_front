import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Plus, Settings } from 'lucide-react';
import { Button, IconButton } from './Button';
import { DataTable, type Column } from './DataTable';
import { Field, Input, MultiSelect } from './Form';
import { LoadingState } from '@/features/platform/ui';
import { Dialog, Drawer, Popover } from './Overlay';

describe('Button', () => {
  it('renders as a non-submitting button and fires onClick', async () => {
    const onClick = vi.fn();
    render(
      <Button icon={Plus} onClick={onClick}>
        Add employee
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Add employee' });
    expect(btn).toHaveAttribute('type', 'button');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is disabled while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toBeDisabled();
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('IconButton exposes an accessible name and a capped badge', () => {
    render(<IconButton icon={Settings} label="Open settings" badge={120} />);
    const btn = screen.getByRole('button', { name: 'Open settings' });
    expect(btn).toHaveTextContent('99+');
  });
});

interface Row {
  id: string;
  name: string;
  visits: number;
}
const columns: Column<Row>[] = [
  { key: 'name', header: 'Name' },
  { key: 'visits', header: 'Visits', align: 'right' },
];

describe('DataTable', () => {
  it('shows the empty state when there are no rows', () => {
    render(<DataTable<Row> rows={[]} columns={columns} rowKey={(r) => r.id} emptyTitle="No employees yet" emptyDescription="Add your first employee." />);
    expect(screen.getByText('No employees yet')).toBeInTheDocument();
    expect(screen.getByText('Add your first employee.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders a custom empty node when provided', () => {
    render(<DataTable<Row> rows={[]} columns={columns} rowKey={(r) => r.id} empty={<p>Custom empty</p>} />);
    expect(screen.getByText('Custom empty')).toBeInTheDocument();
  });

  it('renders rows and sorts when a header is clicked', async () => {
    const rows: Row[] = [
      { id: '1', name: 'Bela', visits: 3 },
      { id: '2', name: 'Arun', visits: 10 },
      { id: '3', name: 'Chitra', visits: 1 },
    ];
    render(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} />);
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('cell')[0].textContent);
    expect(names()).toEqual(['Bela', 'Arun', 'Chitra']);
    await userEvent.click(screen.getByText('Visits'));
    expect(names()).toEqual(['Chitra', 'Bela', 'Arun']);
    await userEvent.click(screen.getByText('Visits'));
    expect(names()).toEqual(['Arun', 'Bela', 'Chitra']);
  });
});

function ValidatedField() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(value.trim() ? null : 'Name is required');
      }}
    >
      <Field label="Name" htmlFor="name" required error={error} hint="As on ID card">
        <Input id="name" value={value} invalid={!!error} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Button type="submit">Submit</Button>
    </form>
  );
}

describe('Form Field', () => {
  it('shows a hint by default and an inline error after invalid submit', async () => {
    render(<ValidatedField />);
    const input = screen.getByLabelText(/Name/);
    expect(screen.getByText('As on ID card')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.queryByText('As on ID card')).not.toBeInTheDocument();
    expect(input.className).toMatch(/border-red-400/);
    await userEvent.type(input, 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.queryByText('Name is required')).not.toBeInTheDocument();
  });
});

describe('accessibility: keyboard rows, field descriptions, modal focus', () => {
  it('clickable DataTable rows are focusable and open with Enter or Space', async () => {
    const onRowClick = vi.fn();
    const rows = [{ id: 'a', name: 'Pixel 8' }, { id: 'b', name: 'Galaxy' }];
    render(<DataTable rows={rows} columns={[{ key: 'name', header: 'Device' }]} rowKey={(r) => r.id} onRowClick={onRowClick} rowLabel={(r) => `Open ${r.name}`} />);
    const row = screen.getByRole('row', { name: 'Open Pixel 8' });
    expect(row).toHaveAttribute('tabindex', '0');
    row.focus();
    expect(row).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[0]);
    await userEvent.tab(); // next row is the next tab stop
    expect(screen.getByRole('row', { name: 'Open Galaxy' })).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[1]);
  });

  it('Field points its control at the error (or hint) with aria-describedby', () => {
    const { rerender } = render(
      <Field label="Reason" htmlFor="r" hint="Shown in the audit log">
        <Input id="r" />
      </Field>,
    );
    const input = screen.getByLabelText('Reason');
    expect(input).toHaveAccessibleDescription('Shown in the audit log');
    expect(input).not.toHaveAttribute('aria-invalid');
    rerender(
      <Field label="Reason" htmlFor="r" hint="Shown in the audit log" error="Enter a reason">
        <Input id="r" />
      </Field>,
    );
    expect(input).toHaveAccessibleDescription('Enter a reason');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('Dialog moves focus in, traps Tab, closes on Escape and restores focus to the opener', async () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Revoke?" footer={<button>Confirm</button>}>
            <input aria-label="Reason" />
          </Dialog>
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Revoke?' });
    expect(screen.getByLabelText('Reason')).toHaveFocus();
    // Tab cycles inside: Reason → Close? (header close button comes first in DOM) … never leaves the dialog.
    for (let i = 0; i < 5; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await userEvent.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('Escape closes the open list of a MultiSelect, not the dialog around it', async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Share">
        <MultiSelect options={[{ value: 'a', label: 'Manager' }]} value={[]} onChange={() => undefined} placeholder="Choose roles" />
      </Dialog>,
    );
    const button = screen.getByRole('button', { name: 'Choose roles' });
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('option', { name: 'Manager' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('option')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('Escape closes only the top-most overlay (dialog over drawer)', async () => {
    const closeDrawer = vi.fn();
    function Host() {
      const [dialog, setDialog] = useState(true);
      return (
        <Drawer open onClose={closeDrawer} title="Device">
          <Dialog open={dialog} onClose={() => setDialog(false)} title="Confirm">
            <button>OK</button>
          </Dialog>
        </Drawer>
      );
    }
    render(<Host />);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Confirm' })).toBeNull();
    expect(closeDrawer).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Device' })).toHaveFocus();
  });
});

describe('MultiSelect', () => {
  const options = [{ value: 'a', label: 'North' }];
  it.each([
    ['its own aria-label first', 'Regions', 'Areas', 'Regions'],
    ['else the label of its field', undefined, 'Areas', 'Areas'],
    ['else its placeholder', undefined, undefined, 'Choose'],
  ])('the open list is named: %s', async (_n, own, field, name) => {
    render(
      <Field label={field}>
        <MultiSelect aria-label={own} options={options} value={[]} onChange={() => {}} placeholder="Choose" />
      </Field>,
    );
    const button = document.querySelector('[aria-haspopup=listbox]')!;
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(within(screen.getByRole('listbox', { name })).getAllByRole('option')).toHaveLength(1);
  });
  it.each([
    ['the field and that nothing is chosen', 'Areas', [], 'Areas: Choose'],
    ['the field and what is chosen', 'Areas', ['a'], 'Areas: North'],
    ['its own text without a field', undefined, [], 'Choose'],
  ])('the button says %s', (_n, field, value, name) => {
    render(
      <Field label={field} hint="Where the person works">
        <MultiSelect options={options} value={value} onChange={() => {}} placeholder="Choose" />
      </Field>,
    );
    expect(screen.getByRole('button', { name })).toHaveAccessibleDescription('Where the person works');
  });
});

describe('Popover', () => {
  // jsdom has no layout: everything counts as visible
  const visible = () => vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  const list = (children: React.ReactNode) => (
    <Popover trigger={(p) => <button {...p}>List</button>}>
      <div>{children}</div>
    </Popover>
  );

  it('inside a dialog: Tab walks through the list, closes it at the end and gives the focus back to its button', async () => {
    const rects = visible();
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Filter">
        <input aria-label="First field" />
        {list(
          <>
            <button>One</button>
            <button>Two</button>
          </>,
        )}
      </Dialog>,
    );
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByRole('button', { name: 'One' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('button', { name: 'Two' })).toBeNull();
    expect(screen.getByRole('button', { name: 'List' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'List' }));
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    rects.mockRestore();
  });

  it('while its content loads the list itself has the focus, and Tab goes to the first line that arrived', async () => {
    const rects = visible();
    const user = userEvent.setup();
    const last = <a href="/all">All of them</a>;
    const view = render(list([<LoadingState key="w" />, <span key="l">{last}</span>]));
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByRole('link', { name: 'All of them' })).not.toHaveFocus();
    view.rerender(list([<button key="w">First message</button>, <span key="l">{last}</span>]));
    await user.tab();
    expect(screen.getByRole('button', { name: 'First message' })).toHaveFocus();
    rects.mockRestore();
  });
});
