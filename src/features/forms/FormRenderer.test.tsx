/** The web renderer follows the engine: visibility / required / calculated / errors, repeat rows, option sources. */
import { describe, expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormRenderer, errorText, type Values } from './FormRenderer';
import type { FormSchema } from './engine';

const L = (en: string) => ({ en });
const schema: FormSchema = {
  schemaVersion: 1,
  fields: [
    { key: 'category', type: 'dropdown', labels: L('Category'), options: 'master:asset_cat' },
    { key: 'registration', type: 'text', labels: L('Registration'), visibleIf: { '==': [{ var: 'category' }, 'VEHICLE'] }, required: true },
    { key: 'qty', type: 'number', labels: L('Quantity'), min: 1 },
    { key: 'price', type: 'currency', labels: L('Price') },
    { key: 'total', type: 'calculated', labels: L('Total'), expression: { '*': [{ var: 'qty' }, { var: 'price' }] } },
    { key: 'items', type: 'repeat', labels: L('Items'), fields: [{ key: 'name', type: 'text', labels: L('Item name'), required: true }] },
  ],
};

function Harness({ initial = {}, showAll = false }: { initial?: Values; showAll?: boolean }) {
  const [v, setV] = useState<Values>(initial);
  return (
    <>
      <FormRenderer schema={schema} values={v} onChange={setV} showAllErrors={showAll} loadOptions={async () => [{ value: 'IT', label: 'IT' }, { value: 'VEHICLE', label: 'Vehicle' }]} />
      <pre data-testid="values">{JSON.stringify(v)}</pre>
    </>
  );
}

describe('FormRenderer', () => {
  it('shows a field when its condition holds and computes calculated fields', async () => {
    render(<Harness />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Vehicle' })).toBeTruthy());
    expect(screen.queryByLabelText(/Registration/)).toBeNull();
    fireEvent.change(screen.getByTestId('field-category'), { target: { value: 'VEHICLE' } });
    expect(screen.getByLabelText(/Registration/)).toBeTruthy();
    fireEvent.change(screen.getByTestId('field-qty'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('field-price'), { target: { value: '2.5' } });
    expect(screen.getByTestId('field-total').textContent).toBe('7.5');
  });

  it('shows translated errors after a submit attempt; repeat rows have their own paths', () => {
    render(<Harness initial={{ category: 'VEHICLE', qty: 0 }} showAll />);
    expect(screen.getByText('Required')).toBeTruthy();
    expect(screen.getByText('Must be at least 1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('add-row-items'));
    expect(screen.getByTestId('field-items.0.name')).toBeTruthy();
    fireEvent.change(screen.getByTestId('field-items.0.name'), { target: { value: 'Bolt' } });
    expect(screen.getByTestId('values').textContent).toContain('"items":[{"name":"Bolt"}]');
  });

  it('translates codes with kinds and rule messages', () => {
    expect(errorText({ path: 'a', code: 'MAX', params: { kind: 'length', limit: 5 } })).toBe('Enter at most 5 characters');
    expect(errorText({ path: 'a', code: 'RULE', params: { rule: 'r', message: { en: 'End after start' } } })).toBe('End after start');
    expect(errorText({ path: 'a', code: 'UNIQUE' })).toBe('Another record already uses this value');
  });
});
