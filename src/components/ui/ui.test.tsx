import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Plus, Settings } from 'lucide-react';
import { Button, IconButton } from './Button';
import { DataTable, type Column } from './DataTable';
import { Field, Input } from './Form';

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
