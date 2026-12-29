import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, resetGoogleMaps, setGoogleMapsSource, newGoogleMapsSession, useGoogleMapsStatus } from '@/lib/googleMaps';
import type { TenantMapSettings } from './schemas';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), tenant: vi.fn(), saveTenant: vi.fn() }));
vi.mock('./api', () => ({ mapSettingsApi: api, mapsApi: {} }));
vi.mock('@/features/platform/ui', async (orig) => ({ ...(await orig<object>()), useCanWritePlatform: () => true, WriteButton: (await import('@/components/ui')).Button }));
const { MapSettingsPanel } = await import('./MapSettings');

const none = { set: false, last4: null, readable: true };
const KEY = `AIza-${'a'.repeat(30)}`;
const tenantRow = (o: Partial<TenantMapSettings> = {}): TenantMapSettings => ({
  version: 3,
  webKey: none,
  roadsKey: none,
  webKeySource: 'NONE',
  roadsKeySource: 'NONE',
  roadsEnabled: false,
  roadsDailyLimit: null,
  effectiveDailyLimit: 200,
  roadsRequestsToday: 7,
  roadsProblem: null,
  roadsProblemAt: null,
  updatedAt: null,
  ...o,
});
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function confirm() {
  fireEvent.click(screen.getByTestId('save-map-settings'));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(dialog.querySelector('textarea, input')!, { target: { value: 'new project key' } });
  fireEvent.click([...dialog.querySelectorAll('button')].filter((b) => b.textContent === 'Save').at(-1)!);
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  resetGoogleMaps();
});

describe('map keys of the Super Admin', () => {
  it('sends only what changed, and shows a stored key by its last four characters', async () => {
    api.get.mockResolvedValue({ version: 2, webKey: { set: true, last4: 'wxyz', readable: true }, roadsKey: none, region: 'IN', roadsDailyLimit: 200, updatedAt: null });
    api.save.mockResolvedValue({});
    render(<MapSettingsPanel />);
    expect(await screen.findByText('Stored, ends in wxyz')).toBeInTheDocument();
    type(/Roads key/, KEY);
    await confirm();
    await waitFor(() => expect(api.save).toHaveBeenCalledWith({ version: 2, reason: 'new project key', webKey: undefined, roadsKey: KEY, region: 'IN', roadsDailyLimit: 200 }));
  });

  it('refuses a wrong key and the same key twice before anything is sent', async () => {
    api.tenant.mockResolvedValue(tenantRow());
    render(<MapSettingsPanel tenantId="t1" />);
    await screen.findByTestId('map-settings');
    type(/Browser map key/, 'short');
    expect(screen.getByText(/does not look like/)).toBeInTheDocument();
    type(/Browser map key/, KEY);
    type(/Roads key/, KEY);
    expect(screen.getByText('Use two different keys')).toBeInTheDocument();
    expect(screen.getByTestId('save-map-settings')).toBeDisabled();
  });

  it('Roads needs both keys; an empty limit means the default; a refused key is shown', async () => {
    api.tenant.mockResolvedValue(tenantRow());
    const { unmount } = render(<MapSettingsPanel tenantId="t1" />);
    expect(await screen.findByRole('switch')).toBeDisabled();
    unmount();
    api.tenant.mockResolvedValue(
      tenantRow({ webKeySource: 'DEFAULT', roadsKeySource: 'DEFAULT', roadsDailyLimit: 5, effectiveDailyLimit: 5, roadsProblem: 'KEY_REFUSED', roadsProblemAt: '2026-12-29T07:00:00.000Z' }),
    );
    api.saveTenant.mockResolvedValue({});
    render(<MapSettingsPanel tenantId="t1" />);
    fireEvent.click(await screen.findByRole('switch'));
    expect(screen.getByText('Google refused the Roads key')).toBeInTheDocument();
    expect(screen.getByTestId('map-usage')).toHaveTextContent('7 of 5');
    type(/Roads requests per day/, '');
    await confirm();
    await waitFor(() =>
      expect(api.saveTenant).toHaveBeenCalledWith('t1', { version: 3, reason: 'new project key', webKey: undefined, roadsKey: undefined, roadsEnabled: true, roadsDailyLimit: null }),
    );
  });
});

describe('the key of the signed-in organization', () => {
  const Map = () => <i>{useGoogleMapsStatus(true)}</i>;
  const src = () => document.querySelector<HTMLScriptElement>('script[src*="maps.googleapis.com"]')?.src ?? '';
  const settle = () => act(async () => void (await Promise.resolve()));

  it('comes from the server, else from the build settings, else there is no Google map', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'env-key');
    setGoogleMapsSource(() => Promise.resolve({ key: 'server-key', region: 'IN' }));
    render(<Map />);
    await settle();
    expect(new URL(src()).searchParams.get('key')).toBe('server-key');
    expect(new URL(src()).searchParams.get('region')).toBe('IN');
    cleanup();
    resetGoogleMaps();
    setGoogleMapsSource(() => Promise.resolve(null));
    render(<Map />);
    await settle();
    expect(new URL(src()).searchParams.get('key')).toBe('env-key');
    cleanup();
    resetGoogleMaps();
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', '');
    setGoogleMapsSource(() => Promise.resolve(null));
    render(<Map />);
    await settle();
    expect(src()).toBe('');
    expect(screen.getByText('off')).toBeInTheDocument();
  });

  it('a lost answer is asked again by the next map', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ key: 'k', region: 'IN' });
    setGoogleMapsSource(ask);
    render(<Map />);
    await settle();
    expect(screen.getByText('failed')).toBeInTheDocument();
    cleanup();
    render(<Map />);
    await settle();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(src()).toContain('key=k');
  });

  it('another organization with another key loads the page again; an answer for the old one is dropped', async () => {
    const reload = vi.spyOn(page, 'reload').mockImplementation(() => undefined);
    let answer!: (v: { key: string; region: string }) => void;
    setGoogleMapsSource(() => new Promise((r) => (answer = r)));
    render(<Map />);
    const old = answer;
    act(() => newGoogleMapsSession());
    await act(async () => old({ key: 'old', region: 'IN' }));
    expect(src()).toBe('');
    await act(async () => answer({ key: 'one', region: 'IN' }));
    expect(src()).toContain('key=one');
    act(() => newGoogleMapsSession());
    await act(async () => answer({ key: 'one', region: 'IN' }));
    expect(reload).not.toHaveBeenCalled();
    act(() => newGoogleMapsSession());
    await act(async () => answer({ key: 'two', region: 'IN' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
