/**
 * Phase 10 (PHASE10_CONTRACT §8.1): web uploads of photo / file / signature form values through the Phase 9 files API
 * (PHASE9_CONTRACT §1, §11.1): `POST /files/presign-upload` → PUT the bytes to the returned link → `POST
 * /files/:id/complete` → the file id goes into the form value. Type / size limits come from `GET /files/purposes`
 * (platform data); nothing here hard-codes a purpose's limits. Photos are always re-encoded like the phone does (D-5:
 * long edge 1600 px, JPEG quality 0.7, no EXIF) before hashing and upload.
 *
 * In VITE_API_MODE=mock the upload link is `mock://files/blob/<id>` and the PUT goes to the in-browser mock instead of
 * the network (same steps, same states).
 */
import { z } from 'zod';
import { signedInUserId, tenantAuth } from '@/auth';
import { ApiError } from '@/api';
import { fileMetaSchema, type FileMeta } from '@/features/fieldwork/schemas';

export const filePurposeSchema = z
  .object({
    key: z.string(),
    allowedMime: z.array(z.string()),
    maxBytes: z.number(),
    parentTypes: z.array(z.string()).default([]),
    sensitive: z.boolean().default(false),
    systemOnly: z.boolean().default(false),
  })
  .loose();
export type FilePurpose = z.infer<typeof filePurposeSchema>;
export const uploadTicketSchema = z
  .object({ fileId: z.string(), method: z.literal('PUT'), url: z.string(), headers: z.record(z.string(), z.string()).default({}), expiresAt: z.string(), maxBytes: z.number(), status: z.string() })
  .loose();
export type UploadTicket = z.infer<typeof uploadTicketSchema>;

/** Purpose of form photo / file / signature values (the forms service references them as FORM_FILE). */
export const FORM_FILE_PURPOSE = 'FORM_FILE';
/** D-5 (same as the phone): long edge and JPEG quality of an uploaded photo. */
export const IMAGE_MAX_EDGE = 1600;
export const IMAGE_QUALITY = 0.7;

const tc = () => tenantAuth.client;

let purposesCache: Promise<FilePurpose[]> | null = null;
/**
 * Upload purposes, loaded once per page (platform data; Sumago edits them rarely). The server answers an array (the
 * OpenAPI document names the item schema only); a single object is accepted too.
 */
export function loadFilePurposes(force = false): Promise<FilePurpose[]> {
  if (!purposesCache || force) {
    purposesCache = tc()
      .get('/files/purposes', { schema: z.union([z.array(filePurposeSchema), filePurposeSchema.transform((p) => [p])]) })
      .then((r) => r.data)
      .catch((e: unknown) => {
        purposesCache = null;
        throw e;
      });
  }
  return purposesCache;
}
/** Test hook. */
export function resetFilePurposes() {
  purposesCache = null;
}

export type PrecheckIssue = { code: 'TYPE'; allowed: string[] } | { code: 'TOO_LARGE'; maxBytes: number };
/** Client-side check against the purpose (the server checks again). `image/*` style entries are honoured. */
export function precheck(file: { type: string; size: number }, purpose: FilePurpose): PrecheckIssue | null {
  const mime = (file.type || '').toLowerCase();
  const ok = purpose.allowedMime.some((m) => m === mime || (m.endsWith('/*') && mime.startsWith(m.slice(0, -1))));
  if (!ok) return { code: 'TYPE', allowed: purpose.allowedMime };
  if (file.size > purpose.maxBytes) return { code: 'TOO_LARGE', maxBytes: purpose.maxBytes };
  return null;
}
/** `accept` attribute of a picker: the purpose's types (only images for a photo field). */
export function acceptOf(purpose: FilePurpose | null, imagesOnly: boolean): string | undefined {
  if (!purpose) return imagesOnly ? 'image/*' : undefined;
  const list = imagesOnly ? purpose.allowedMime.filter((m) => m.startsWith('image/')) : purpose.allowedMime;
  return list.join(',') || undefined;
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A photo the browser cannot decode (HEIC in most browsers, a damaged file). Code review LOW 10: a photo is never sent
 * with its original bytes (EXIF: GPS position, device), so such a file is refused with a clear message instead.
 */
export class PhotoUnreadable extends Error {
  constructor(readonly fileName: string) {
    super('The photo cannot be read in this browser');
    this.name = 'PhotoUnreadable';
  }
}

/**
 * Re-encodes a photo as JPEG at the long edge / quality of the phone (D-5). Re-encoding is always done — also when the
 * result is not smaller — because it is what drops the EXIF block (location, device) of the original. A photo that
 * cannot be decoded is refused (PhotoUnreadable); the original bytes are never uploaded.
 */
export async function compressImage(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') throw new PhotoUnreadable(file.name);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new PhotoUnreadable(file.name);
  }
  const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new PhotoUnreadable(file.name);
  g.fillStyle = '#ffffff'; // transparent PNG areas become white, not black, in JPEG
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', IMAGE_QUALITY));
  if (!blob) throw new PhotoUnreadable(file.name);
  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified });
}

export class UploadCancelled extends Error {
  constructor() {
    super('Upload cancelled');
    this.name = 'UploadCancelled';
  }
}

/** PUT with upload progress (XMLHttpRequest: fetch has no upload progress). */
function putXhr(ticket: UploadTicket, blob: Blob, onProgress: (f: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.url);
    for (const [k, v] of Object.entries(ticket.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new ApiError({ code: xhr.status === 413 ? 'VALIDATION_FAILED' : xhr.status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN', message: `Upload failed (${xhr.status})`, status: xhr.status }));
    xhr.onerror = () => reject(new ApiError({ code: 'NETWORK_ERROR', message: 'Network error', status: 0 }));
    xhr.onabort = () => reject(new UploadCancelled());
    if (signal) {
      if (signal.aborted) return xhr.abort();
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(blob);
  });
}

const MOCK_BLOB = 'mock://files/blob/';
/** Mock mode: the same PUT step answered by the in-browser mock, with stepped progress. Small images keep their bytes. */
async function putMock(ticket: UploadTicket, blob: Blob, onProgress: (f: number) => void, signal?: AbortSignal): Promise<void> {
  for (const f of [0.25, 0.6, 0.9]) {
    if (signal?.aborted) throw new UploadCancelled();
    onProgress(f);
    await new Promise((r) => setTimeout(r, 40));
  }
  if (signal?.aborted) throw new UploadCancelled();
  let dataUrl: string | null = null;
  if (blob.type.startsWith('image/') && blob.size <= 150_000 && typeof FileReader !== 'undefined') {
    dataUrl = await new Promise<string | null>((res) => {
      const r = new FileReader();
      r.onload = () => res(typeof r.result === 'string' ? r.result : null);
      r.onerror = () => res(null);
      r.readAsDataURL(blob);
    });
  }
  await tc().put(`/files/blob/${encodeURIComponent(ticket.url.slice(MOCK_BLOB.length))}`, { sizeBytes: blob.size, mime: blob.type, dataUrl });
}

export interface UploadOptions {
  purpose: string;
  fileName: string;
  /** 0..1 over the whole upload (hash + PUT + complete). */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Resume: ask for a fresh link of a file id that is still waiting (PENDING_UPLOAD). */
  fileId?: string;
  /** Called with the server's file id as soon as it is known, so a retry can resume it (code review LOW 11). */
  onFileId?: (fileId: string) => void;
  /** Whose file it is: the person signed in when it was picked (default: when the upload begins). */
  forUserId?: string;
}

/**
 * Uploads one blob and answers the completed file (`READY`). A file the server keeps but cannot use (QUARANTINED /
 * REJECTED) is an error with the status as reason, so the field never stores an unusable id.
 */
export async function uploadBlob(blob: Blob, o: UploadOptions): Promise<FileMeta> {
  const progress = o.onProgress ?? (() => {});
  const forUserId = o.forUserId ?? signedInUserId();
  const cancelled = () => {
    if (o.signal?.aborted) throw new UploadCancelled();
  };
  progress(0);
  const sha256 = await sha256Hex(blob);
  cancelled();
  const presign = async (fileId?: string) =>
    (
      await tc().post(
        '/files/presign-upload',
        { ...(fileId ? { fileId } : {}), purpose: o.purpose, mime: blob.type || 'application/octet-stream', sizeBytes: blob.size, sha256, fileName: o.fileName.slice(0, 255), ...(forUserId ? { forUserId } : {}) },
        { schema: uploadTicketSchema },
      )
    ).data;
  let ticket: UploadTicket;
  try {
    ticket = await presign(o.fileId);
  } catch (e) {
    // A resumed id the server no longer accepts (used by other bytes, rejected, another purpose) → start a new file.
    if (!o.fileId || !(e instanceof ApiError) || !['CONFLICT', 'VALIDATION_FAILED', 'NOT_FOUND'].includes(e.code)) throw e;
    ticket = await presign();
  }
  o.onFileId?.(ticket.fileId);
  progress(0.05);
  cancelled();
  if (ticket.status !== 'READY') {
    const put = ticket.url.startsWith(MOCK_BLOB) ? putMock : putXhr;
    await put(ticket, blob, (f) => progress(0.05 + f * 0.9), o.signal);
    cancelled();
  }
  const meta = (await tc().post(`/files/${encodeURIComponent(ticket.fileId)}/complete`, { sha256 }, { schema: fileMetaSchema })).data;
  progress(1);
  if (meta.status !== 'READY') throw new ApiError({ code: 'CONFLICT', message: 'The file cannot be used', status: 409, details: { reason: `FILE_${meta.status}` } });
  return meta;
}

/** Form values hold file ids (uuid). Older mock values are local references `upload:<id>/<name>`. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isFileId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
