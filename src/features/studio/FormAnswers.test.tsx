/**
 * FormAnswers with the server's own schemas — the form-engine fixtures that gen:api copies from
 * beatplan_back/packages/form-engine (v1, `labels` per language), not schemas written for the test. Simulator run 2
 * N1: the visit page read `label` while the server sends `labels`, and the only test data (the mock's `schema: {}`)
 * hid it, so the page showed keys and file ids.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import asset from '@/generated/form-engine/fixtures/11-asset.json';
import checklist from '@/generated/form-engine/fixtures/15-checklist-scoring.json';
import bounds from '@/generated/form-engine/fixtures/04-bounds.json';
import legacy from '@/generated/form-engine/fixtures/09-migrate-legacy.json';
import { MOCK_VISIT_FORM } from '@/features/fieldwork/mock';
import { FormAnswers, readFormSchema } from './FormAnswers';

const F1 = '0b6c1e2a-1111-4a5b-8c9d-000000000001';
const F2 = '0b6c1e2a-2222-4a5b-8c9d-000000000002';

const rowOf = (root: HTMLElement, label: string) => {
  const term = within(root).getByText(label, { exact: true });
  return term.parentElement as HTMLElement;
};

describe('FormAnswers (server schemas)', () => {
  it('asset fixture: question labels, the option label, a grouped number and a date — never the keys', () => {
    const c = asset[0];
    render(<FormAnswers schema={c.schema} values={{ ...c.values, purchasedOn: '2026-12-30' }} testId="a" />);
    const root = screen.getByTestId('a');
    for (const key of ['assetTag', 'category', 'amount', 'purchasedOn']) expect(within(root).queryByText(key, { exact: true })).toBeNull();
    expect(rowOf(root, 'Asset tag').textContent).toContain('IT-0001');
    expect(rowOf(root, 'Purchase amount').textContent).toContain('7,500');
    expect(rowOf(root, 'Purchased on').textContent).not.toContain('2026-12-30');
    const category = (c.schema.fields as { key: string; options?: { value: string; labels?: { en?: string } }[] }[]).find((f) => f.key === 'category')!;
    const it = category.options!.find((o) => o.value === 'IT')!;
    expect(rowOf(root, 'Category').textContent).toContain(it.labels?.en ?? 'IT');
  });

  it('checklist fixture: radio answers read as their option labels', () => {
    const c = checklist[0];
    render(<FormAnswers schema={c.schema} values={c.values} testId="c" />);
    const root = screen.getByTestId('c');
    const shelf = (c.schema.fields as { key: string; options?: { value: string; labels?: { en?: string } }[] }[]).find((f) => f.key === 'shelfClean')!;
    const yes = shelf.options!.find((o) => o.value === 'YES')!.labels!.en!;
    expect(rowOf(root, 'Shelf clean').textContent).toContain(yes);
    expect(within(root).queryByText('shelfClean')).toBeNull();
  });

  it('a photo field holds file ids: shown as files (thumbnail + viewer), not as the id', () => {
    const c = bounds.find((x) => (x.schema.fields as { key: string }[]).some((f) => f.key === 'pics'))!;
    render(<FormAnswers schema={c.schema} values={{ pics: [F1] }} testId="b" />);
    const root = screen.getByTestId('b');
    expect(root.querySelector(`[data-file-id="${F1}"]`)).not.toBeNull();
    expect(root.textContent).not.toContain(F1);
  });

  it('the visit form (server shape, as the mock now sends it): labels, yes/no, option, photo and signature as files', () => {
    render(<FormAnswers schema={MOCK_VISIT_FORM.schema} values={{ shelfShare: 35, stockAvailable: true, display: 'GOOD', shelf: [F1], sign: F2, remarks: 'Display set up' }} testId="v" />);
    const root = screen.getByTestId('v');
    expect(rowOf(root, 'Shelf share (%)').textContent).toContain('35');
    expect(rowOf(root, 'Stock available').textContent).toContain('Yes');
    expect(rowOf(root, 'Display').textContent).toContain('Good');
    expect(root.querySelector(`[data-file-id="${F1}"]`)).not.toBeNull();
    expect(root.querySelector(`[data-file-id="${F2}"]`)).not.toBeNull();
    for (const raw of ['shelfShare', 'stockAvailable', 'shelf', 'sign', F1, F2, 'true', 'GOOD']) expect(within(root).queryByText(raw, { exact: true })).toBeNull();
  });

  it('an older (v0) schema is migrated; keys not in the schema stay readable at the end; no schema → untyped values', () => {
    const c = legacy[0];
    expect(readFormSchema(c.schema)?.fields.find((f) => f.key === 'name')?.labels?.en).toBe('Name');
    render(<FormAnswers schema={c.schema} values={{ ...c.values, extra: true }} testId="l" />);
    const root = screen.getByTestId('l');
    expect(rowOf(root, 'Name').textContent).toContain('Shop');
    expect(rowOf(root, 'extra').textContent).toContain('Yes');
    render(<FormAnswers schema={{}} values={{ ok: false, list: ['a', 'b'] }} testId="u" />);
    const u = screen.getByTestId('u');
    expect(rowOf(u, 'ok').textContent).toContain('No');
    expect(rowOf(u, 'list').textContent).toContain('a, b');
  });
});
