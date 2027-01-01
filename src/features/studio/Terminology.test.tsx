/**
 * The page of the organization's words (P11-B225): the grey text of an empty field is the word the screens show, so
 * the typed English one before the platform's; it follows the typing and is never saved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { grant, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';
import type { Term } from './schemas';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), mine: vi.fn() }));
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('./api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  return { ...real, terminologyApi: { get: () => api.get(), put: (b: unknown) => api.put(b), mine: () => api.mine() } };
});

const { TerminologyWorkspace } = await import('./Terminology');
const { invalidateStudio } = await import('./hooks');

const term = (key: string, labels: { en: string } | null): Term =>
  ({ key, group: 'field', defaultLabels: { en: 'Customer', hi: 'ग्राहक', mr: 'ग्राहक (म)' }, labels, effective: { en: 'Customer' } }) as Term;
const field = (key: string, lang: string) => screen.getByTestId(`tm-${key}-${lang}`) as HTMLInputElement;
const type = (key: string, lang: string, value: string) => fireEvent.change(field(key, lang), { target: { value } });

beforeEach(() => {
  stubBrowser();
  resetApis();
  invalidateStudio();
  grant('terminology.term.manage');
  api.get.mockReset().mockResolvedValue({ version: 3, terms: [term('customer', null), term('site', { en: 'Site' })] });
  api.put.mockReset().mockResolvedValue({ version: 4, terms: [] });
  api.mine.mockReset().mockResolvedValue({});
});

describe('the grey text of an empty field', () => {
  it('is the saved English word, and without one the word of the platform', async () => {
    renderScreen(<TerminologyWorkspace />);
    await screen.findByTestId('tm-customer-hi');
    expect([field('customer', 'en'), field('customer', 'hi'), field('customer', 'mr')].map((x) => x.placeholder)).toEqual(['Customer', 'ग्राहक', 'ग्राहक (म)']);
    expect([field('site', 'hi'), field('site', 'mr')].map((x) => x.placeholder)).toEqual(['Site', 'Site']);
    expect(field('site', 'hi').value).toBe('');
  });

  it('follows the English word while it is typed and goes back when it is cleared', async () => {
    renderScreen(<TerminologyWorkspace />);
    await screen.findByTestId('tm-customer-hi');
    type('customer', 'en', 'Doctor');
    expect([field('customer', 'hi').placeholder, field('customer', 'mr').placeholder]).toEqual(['Doctor', 'Doctor']);
    type('customer', 'en', '  ');
    expect(field('customer', 'hi').placeholder).toBe('ग्राहक');
    // a Hindi word is no word for another language
    type('customer', 'hi', 'डॉक्टर');
    expect([field('customer', 'en').placeholder, field('customer', 'mr').placeholder]).toEqual(['Customer', 'ग्राहक (म)']);
  });

  it('is never saved: an empty field stays empty', async () => {
    renderScreen(<TerminologyWorkspace />);
    await screen.findByTestId('tm-customer-hi');
    type('customer', 'en', 'Doctor');
    expect(field('customer', 'hi').value).toBe('');
    fireEvent.click(screen.getByTestId('tm-save'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: 'Our own words' } });
    fireEvent.click(screen.getByTestId('reason-confirm'));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0][0]).toEqual({ terms: { customer: { en: 'Doctor' }, site: { en: 'Site' } }, version: 3, reason: 'Our own words' });
  });
});
