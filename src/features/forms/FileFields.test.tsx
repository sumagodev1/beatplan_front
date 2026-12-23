/** Phase 10 §8.1: uploader states of photo / file / signature fields (precheck, progress, cancel, retry, stored, view). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormRenderer, type Values } from './FormRenderer';
import { StoredFilesView, UploadGuardMessage, UploaderProvider, typeNames, useUploadGuard, type Uploader } from './FileFields';
import { precheck, acceptOf, compressImage, isFileId, PhotoUnreadable, type FilePurpose, type UploadOptions } from './uploads';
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

/** A screen with Save that uses the upload guard (H1). */
function Guarded({ up, initial = {}, sch = schema, onSave }: { up: Uploader; initial?: Values; sch?: FormSchema; onSave: (v: Values) => void }) {
  const [v, setV] = useState<Values>(initial);
  const g = useUploadGuard();
  return (
    <UploaderProvider value={up}>
      <FormRenderer schema={sch} values={v} onChange={setV} onPendingChange={g.onPendingChange} />
      <UploadGuardMessage message={g.message} />
      <button type="button" onClick={() => g.check() && onSave(v)}>
        save
      </button>
      <pre data-testid="values">{JSON.stringify(v)}</pre>
    </UploaderProvider>
  );
}

describe('Phase 10 review fixes', () => {
  it('H1: Save is blocked while a photo uploads or failed, with a message and focus on the field; it goes through when done', async () => {
    const { up, calls } = fakeUploader();
    const onSave = vi.fn();
    render(<Guarded up={up} onSave={onSave} />);
    fireEvent.change(await screen.findByTestId('field-photos-input'), { target: { files: [file('a.jpg', 'image/jpeg')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.click(screen.getByText('save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('upload-blocked').textContent).toMatch(/Photos: a file is still uploading/);
    expect(document.activeElement?.id).toBe('f-photos-group');
    await act(async () => calls[0].reject(new Error('Network down')));
    await waitFor(() => expect(screen.getByTestId('upload-blocked').textContent).toMatch(/Photos: an upload failed/));
    fireEvent.click(screen.getByText('save'));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('field-photos-retry'));
    await waitFor(() => expect(calls).toHaveLength(2));
    await act(async () => calls[1].resolve(meta(ID1, 'a.jpg')));
    await waitFor(() => expect(screen.queryByTestId('upload-blocked')).toBeNull());
    fireEvent.click(screen.getByText('save'));
    expect(onSave).toHaveBeenCalledWith({ photos: [ID1] });
  });

  it('H1: a drawn signature that is not saved blocks Save (also when released outside the pad, M7)', async () => {
    const { up } = fakeUploader();
    const onSave = vi.fn();
    render(<Guarded up={up} onSave={onSave} />);
    const pad = await screen.findByTestId('field-sign-pad');
    fireEvent.pointerDown(pad, { clientX: 5, clientY: 5, pointerId: 1 });
    // released outside: the pad loses its pointer capture instead of seeing pointerup
    fireEvent(pad, new Event('lostpointercapture', { bubbles: true }));
    await waitFor(() => expect((screen.getByTestId('field-sign-save') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId('field-sign-unsaved')).toBeTruthy();
    fireEvent.click(screen.getByText('save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('upload-blocked').textContent).toMatch(/Signature: the signature is drawn but not saved/);
    expect(document.activeElement?.id).toBe('f-sign-group');
  });

  it('H3: removing an earlier repeat row while a photo uploads keeps the photo on its own row', async () => {
    const rep: FormSchema = { schemaVersion: 1, fields: [{ key: 'rows', type: 'repeat', labels: L('Rows'), fields: [{ key: 'n', type: 'text', labels: L('Name') }, { key: 'pic', type: 'photo', labels: L('Pic') }] }] };
    const { up, calls } = fakeUploader();
    render(<Guarded up={up} sch={rep} initial={{ rows: [{ n: 'A' }, { n: 'B' }, { n: 'C' }] }} onSave={() => undefined} />);
    fireEvent.change(await screen.findByTestId('field-rows.1.pic-input'), { target: { files: [file('b.jpg', 'image/jpeg')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Remove row 1/ }));
    // the running upload moved with row B (now the first row)
    expect(screen.getByTestId('field-rows.0.pic-pending')).toBeTruthy();
    await act(async () => calls[0].resolve(meta(ID1, 'b.jpg')));
    await waitFor(() => expect(values()).toEqual({ rows: [{ n: 'B', pic: [ID1] }, { n: 'C' }] }));
  });

  it('navigating away with an upload running aborts it and writes nothing', async () => {
    const { up, calls } = fakeUploader();
    const seen: Values[] = [];
    function Page() {
      const [v, setV] = useState<Values>({});
      return (
        <UploaderProvider value={up}>
          <FormRenderer schema={schema} values={v} onChange={(x) => (seen.push(x), setV(x))} />
        </UploaderProvider>
      );
    }
    const { unmount } = render(<Page />);
    fireEvent.change(await screen.findByTestId('field-photos-input'), { target: { files: [file('a.jpg', 'image/jpeg')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    unmount();
    expect(calls[0].o.signal?.aborted).toBe(true);
    await act(async () => calls[0].resolve(meta(ID1, 'a.jpg')));
    expect(seen.some((x) => 'photos' in x)).toBe(false);
  });

  it('LOW 11: a retry resumes the same server file id', async () => {
    const { up, calls } = fakeUploader();
    render(<Harness up={up} />);
    fireEvent.change(await screen.findByTestId('field-doc-input'), { target: { files: [file('a.pdf', 'application/pdf')] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].o.fileId).toBeUndefined();
    act(() => calls[0].o.onFileId?.(ID2));
    await act(async () => calls[0].reject(new Error('Network down')));
    fireEvent.click(await screen.findByTestId('field-doc-retry'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].o.fileId).toBe(ID2);
    expect(calls[1].blob).toBe(calls[0].blob);
  });

  it('M6 / L5 / L6: every refused file is listed; text types read TXT; a photo is size-checked after re-encoding', async () => {
    expect(typeNames(['text/plain', 'image/jpeg'])).toBe('TXT, JPEG');
    const shrink = vi.fn(async (f: File) => (f.name === 'huge.png' ? new File([new Uint8Array(10)], 'huge.jpg', { type: 'image/jpeg' }) : new File([new Uint8Array(5000)], 'still.jpg', { type: 'image/jpeg' })));
    const { up, calls } = fakeUploader({ compress: shrink });
    render(<Harness up={up} />);
    fireEvent.change(await screen.findByTestId('field-doc-input'), { target: { files: [file('a.txt', 'text/plain'), file('b.gif', 'image/gif')] } });
    const issue = screen.getByTestId('field-doc-issue').textContent ?? '';
    expect(issue).toContain('a.txt');
    expect(issue).toContain('b.gif');
    // 2000 bytes > the 1000 limit before shrinking, 10 bytes after: accepted
    fireEvent.change(screen.getByTestId('field-photos-input'), { target: { files: [file('huge.png', 'image/png', 2000)] } });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].blob.size).toBe(10);
    // still too large after re-encoding: refused with the reason, nothing sent
    fireEvent.change(screen.getByTestId('field-photos-input'), { target: { files: [file('big.png', 'image/png', 2000)] } });
    await waitFor(() => expect(screen.getByTestId('field-photos-issue').textContent).toMatch(/big.png: This file is too large/));
    expect(calls).toHaveLength(1);
  });

  it('LOW 10: a photo that cannot be decoded is refused, never sent with its original bytes', async () => {
    await expect(compressImage(file('x.heic', 'image/heic'))).rejects.toBeInstanceOf(PhotoUnreadable);
    const { up, calls } = fakeUploader({ compress: compressImage });
    render(<Harness up={up} />);
    fireEvent.change(await screen.findByTestId('field-photos-input'), { target: { files: [file('x.jpg', 'image/jpeg')] } });
    await waitFor(() => expect(screen.getByTestId('field-photos-issue').textContent).toMatch(/cannot be read in this browser/));
    expect(calls).toHaveLength(0);
  });

  it('M4 / M5: the picker carries required / invalid / described-by; removing announces it and keeps focus in the field', async () => {
    const req: FormSchema = { schemaVersion: 1, fields: [{ key: 'photos', type: 'photo', labels: L('Photos'), required: true }] };
    const { up } = fakeUploader();
    function Req() {
      const [v, setV] = useState<Values>({ photos: [ID1] });
      return (
        <UploaderProvider value={up}>
          <FormRenderer schema={req} values={v} onChange={setV} showAllErrors />
        </UploaderProvider>
      );
    }
    render(<Req />);
    fireEvent.click(await screen.findByTestId('field-photos-remove'));
    const input = await screen.findByTestId('field-photos-input');
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.some((id) => document.getElementById(id)?.textContent?.match(/required/i))).toBe(true);
    expect(screen.getByTestId('field-photos-said').textContent).toMatch(/removed/);
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('M9: a thumbnail that fails asks once for a new link, then shows the file icon', async () => {
    const download = vi.fn(async (id: string) => ({ url: `https://files.test/${id}?n=${download.mock.calls.length}` }));
    const { up } = fakeUploader({ download });
    render(<UploaderProvider value={up}><StoredFilesView type="photo" value={[ID1]} label="Photos" testId="v" /></UploaderProvider>);
    const img = await screen.findByTestId('v-thumb');
    fireEvent.error(img);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    fireEvent.error(await screen.findByTestId('v-thumb'));
    await waitFor(() => expect(screen.queryByTestId('v-thumb')).toBeNull());
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('H2: read-only views show photos with a viewer and a signature as an image', async () => {
    const { up } = fakeUploader();
    render(
      <UploaderProvider value={up}>
        <StoredFilesView type="photo" value={[ID1, ID2]} label="Photos" testId="p" />
        <StoredFilesView type="signature" value={ID1} label="Sign" testId="s" />
      </UploaderProvider>,
    );
    await waitFor(() => expect(screen.getAllByTestId('p-thumb')).toHaveLength(2));
    expect(screen.getAllByTestId('p-view')).toHaveLength(2);
    expect(screen.queryByTestId('p-remove')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('s-thumb')).toBeTruthy());
    expect(screen.getByTestId('s-view')).toBeTruthy();
  });
});
