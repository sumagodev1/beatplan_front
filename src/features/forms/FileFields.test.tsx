/** Phase 10 §8.1: uploader states of photo / file / signature fields (precheck, progress, cancel, retry, stored, view). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormRenderer, type Values } from './FormRenderer';
import { UploaderProvider, type Uploader } from './FileFields';
import { precheck, acceptOf, isFileId, type FilePurpose, type UploadOptions } from './uploads';
import type { FormSchema } from './engine';
import type { FileMeta } from '@/features/fieldwork/schemas';

const L = (en: string) => ({ en });
const schema: FormSchema = {
  schemaVersion: 1,
  fields: [
    { key: 'note', type: 'text', labels: L('Note') },
    { key: 'photos', type: 'photo', labels: L('Photos'), maxFiles: 2 },
    { key: 'doc', type: 'file', labels: L('Document') },
    { key: 'sign', type: 'signature', labels: L('Signature') },
  ],
};
const FORM_FILE: FilePurpose = { key: 'FORM_FILE', allowedMime: ['image/jpeg', 'image/png', 'application/pdf'], maxBytes: 1000, parentTypes: ['form_submission'], sensitive: false, systemOnly: false };
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const meta = (id: string, name: string, mime = 'image/jpeg'): FileMeta =>
  ({ id, purpose: 'FORM_FILE', mime, sizeBytes: 10, sha256: 'x', fileName: name, status: 'READY', ownerUserId: null, parent: null, capturedAt: null, exif: null, flags: [], createdAt: '2026-12-22T00:00:00Z', completedAt: null }) as unknown as FileMeta;

type Call = { blob: Blob; o: UploadOptions; resolve: (m: FileMeta) => void; reject: (e: unknown) => void };
function fakeUploader(over: Partial<Uploader> = {}) {
  const calls: Call[] = [];
  const known = new Map<string, FileMeta>();
  const up: Uploader = {
    purposes: async () => [FORM_FILE],
    upload: (blob, o) =>
      new Promise<FileMeta>((resolve, reject) => {
        calls.push({ blob, o, resolve: (m) => (known.set(m.id, m), resolve(m)), reject });
        o.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    meta: async (id) => known.get(id) ?? meta(id, 'stored.jpg'),
    download: async (id) => ({ url: `data:image/png;base64,${id.slice(0, 4)}` }),
    compress: async (f) => f,
    ...over,
  };
  return { up, calls };
}
function Harness({ up, initial = {} }: { up: Uploader; initial?: Values }) {
  const [v, setV] = useState<Values>(initial);
  return (
    <UploaderProvider value={up}>
      <FormRenderer schema={schema} values={v} onChange={setV} />
      <pre data-testid="values">{JSON.stringify(v)}</pre>
    </UploaderProvider>
  );
}
const values = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}') as Values;
const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });

afterEach(() => vi.restoreAllMocks());

describe('upload helpers', () => {
  it('prechecks type and size against the purpose; the accept list follows it', () => {
    expect(precheck({ type: 'image/png', size: 10 }, FORM_FILE)).toBeNull();
    expect(precheck({ type: 'video/mp4', size: 10 }, FORM_FILE)).toEqual({ code: 'TYPE', allowed: FORM_FILE.allowedMime });
    expect(precheck({ type: 'image/png', size: 1001 }, FORM_FILE)).toEqual({ code: 'TOO_LARGE', maxBytes: 1000 });
    expect(precheck({ type: 'image/gif', size: 1 }, { ...FORM_FILE, allowedMime: ['image/*'] })).toBeNull();
    expect(acceptOf(FORM_FILE, true)).toBe('image/jpeg,image/png');
    expect(acceptOf(FORM_FILE, false)).toBe('image/jpeg,image/png,application/pdf');
    expect(isFileId(ID1)).toBe(true);
    expect(isFileId('upload:1/a.jpg')).toBe(false);
  });
});

describe('photo / file fields', () => {
  it('uploads with progress; only a completed file id goes into the value, and other edits made meanwhile are kept', async () => {
    const { up, calls } = fakeUploader();
    render(<Harness up={up} />);
    const input = await screen.findByTestId('field-photos-input');
    expect(input.getAttribute('accept')).toBe('image/jpeg,image/png');
    fireEvent.change(input, { target: { files: [file('a.jpg', 'image/jpeg')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].o.purpose).toBe('FORM_FILE');
    act(() => calls[0].o.onProgress?.(0.5));
    expect(screen.getByTestId('field-photos-pending').textContent).toContain('50%');
    expect(values().photos).toBeUndefined();
    fireEvent.change(screen.getByTestId('field-note'), { target: { value: 'typed while uploading' } });
    await act(async () => calls[0].resolve(meta(ID1, 'a.jpg')));
    await waitFor(() => expect(values()).toEqual({ note: 'typed while uploading', photos: [ID1] }));
    expect(screen.queryByTestId('field-photos-pending')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('field-photos-stored').textContent).toContain('a.jpg'));
  });

  it('refuses a type or size the purpose does not allow before uploading', async () => {
    const { up, calls } = fakeUploader();
    render(<Harness up={up} />);
    fireEvent.change(await screen.findByTestId('field-doc-input'), { target: { files: [file('movie.mp4', 'video/mp4')] } });
    expect(screen.getByTestId('field-doc-issue').textContent).toMatch(/not allowed/);
    fireEvent.change(screen.getByTestId('field-doc-input'), { target: { files: [file('big.pdf', 'application/pdf', 2000)] } });
    expect(screen.getByTestId('field-doc-issue').textContent).toMatch(/too large/);
    expect(calls).toHaveLength(0);
  });

  it('a failed upload shows the reason and retries; cancel drops the upload; a single file stores one id', async () => {
    const { up, calls } = fakeUploader();
    render(<Harness up={up} />);
    fireEvent.change(await screen.findByTestId('field-doc-input'), { target: { files: [file('a.pdf', 'application/pdf')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0].reject(new Error('Network down')));
    expect(await screen.findByText(/Upload failed: /)).toBeTruthy();
    fireEvent.click(screen.getByTestId('field-doc-retry'));
    await waitFor(() => expect(calls).toHaveLength(2));
    await act(async () => calls[1].resolve(meta(ID2, 'a.pdf', 'application/pdf')));
    await waitFor(() => expect(values().doc).toBe(ID2));
    // a stored single file leaves no room: remove it, then cancel a new upload
    fireEvent.click(await screen.findByTestId('field-doc-remove'));
    await waitFor(() => expect(values().doc).toBeUndefined());
    fireEvent.change(await screen.findByTestId('field-doc-input'), { target: { files: [file('b.pdf', 'application/pdf')] } });
    await waitFor(() => expect(calls).toHaveLength(3));
    fireEvent.click(screen.getByTestId('field-doc-cancel'));
    await waitFor(() => expect(screen.queryByTestId('field-doc-pending')).toBeNull());
    expect(values().doc).toBeUndefined();
  });

  it('shows stored files with a thumbnail and a view button; the upload rules failing to load can be retried', async () => {
    let fails = true;
    const { up } = fakeUploader({ purposes: async () => (fails ? Promise.reject(new Error('down')) : [FORM_FILE]) });
    render(<Harness up={up} initial={{ photos: [ID1], doc: 'upload:abc/legacy.pdf' }} />);
    const stored = await screen.findByTestId('field-photos-stored');
    await waitFor(() => expect(stored.querySelector('img')).toBeTruthy());
    expect(screen.getByTestId('field-doc-stored').textContent).toContain('legacy.pdf');
    expect(screen.getByTestId('field-photos-view')).toBeTruthy();
    expect(screen.queryByTestId('field-photos-input')).toBeNull();
    fails = false;
    fireEvent.click(await screen.findByTestId('field-photos-rules-retry'));
    expect(await screen.findByTestId('field-photos-input')).toBeTruthy();
  });
});

describe('signature field', () => {
  it('a stored signature file shows as an image and clears; legacy data-URL values still show', async () => {
    const { up } = fakeUploader();
    const { unmount } = render(<Harness up={up} initial={{ sign: ID1 }} />);
    await waitFor(() => expect(screen.getByTestId('field-sign-stored').querySelector('img')).toBeTruthy());
    fireEvent.click(screen.getByTestId('field-sign-clear'));
    await waitFor(() => expect(values().sign).toBeUndefined());
    expect(screen.getByTestId('field-sign-save')).toBeTruthy();
    unmount();
    render(<Harness up={up} initial={{ sign: 'data:image/png;base64,QUJD' }} />);
    expect(screen.getByTestId('field-sign-stored').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,QUJD');
  });
  it('a drawn signature saves as a PNG file: progress updates do not cancel it, and the value becomes the file id', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback) {
      cb(new Blob([new Uint8Array(8)], { type: 'image/png' }));
    });
    const { up, calls } = fakeUploader();
    render(<Harness up={up} />);
    const pad = screen.getByRole('img', { name: /draw your signature/ });
    fireEvent.pointerDown(pad, { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(pad);
    await waitFor(() => expect((screen.getByTestId('field-sign-save') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('field-sign-save'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].blob.type).toBe('image/png');
    act(() => calls[0].o.onProgress?.(0.3));
    act(() => calls[0].o.onProgress?.(0.8));
    expect(calls[0].o.signal?.aborted).toBe(false);
    await act(async () => calls[0].resolve(meta(ID2, 'signature.png', 'image/png')));
    await waitFor(() => expect(values().sign).toBe(ID2));
  });
});
