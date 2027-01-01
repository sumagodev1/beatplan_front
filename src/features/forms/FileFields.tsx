/**
 * Phase 10 (PHASE10_CONTRACT §8.1) — photo / file / signature fields of the web form renderer. Each file goes through
 * the files API (./uploads: presign → PUT → complete) and only a READY file id is put into the form value. States per
 * file: checking the type / size against the purpose, uploading (progress, cancel), failed (reason, retry, remove),
 * stored (name, thumbnail for images, view in the audited file dialog, remove).
 *
 * Values: photo = file id list; file = one id (maxFiles 1) or a list; signature = one id (the PNG of the pad). Values
 * written by older clients (`upload:<id>/<name>` mock references, data-URL signatures) still display.
 *
 * Unfinished work (an upload running or failed, a drawn signature not saved) is reported to the form through
 * UploadStatusContext so the screen can block Save / Submit and focus the field (UI review H1, code review M7).
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { Eraser, Eye, FileText, RotateCcw, Save, Trash2, Upload, X } from 'lucide-react';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { Button, IconButton, Input, Progress, Spinner, useFieldContext } from '@/components/ui';
import { cn, uuid } from '@/lib/utils';
import { signedInUserId } from '@/auth';
import { errorMessage } from '@/features/platform/errors';
import { filesApi } from '@/features/fieldwork/api';
import { useFileViewer } from '@/features/fieldwork/FileViewer';
import type { FileMeta } from '@/features/fieldwork/schemas';
import type { Field } from './engine';
import { acceptOf, compressImage, isFileId, loadFilePurposes, PhotoUnreadable, precheck, UploadCancelled, uploadBlob, type FilePurpose, type PrecheckIssue, type UploadOptions } from './uploads';

/** What the fields need from the server; tests provide a controllable one. */
export interface Uploader {
  purposes: () => Promise<FilePurpose[]>;
  upload: (blob: Blob, o: UploadOptions) => Promise<FileMeta>;
  meta: (id: string) => Promise<FileMeta>;
  download: (id: string) => Promise<{ url: string }>;
  compress: (file: File) => Promise<File>;
}
export const defaultUploader: Uploader = { purposes: () => loadFilePurposes(), upload: uploadBlob, meta: filesApi.get, download: filesApi.download, compress: compressImage };
const UploaderContext = createContext<Uploader>(defaultUploader);
export const UploaderProvider = UploaderContext.Provider;

// ── unfinished work reported to the form (H1) ──────────────────────────────────────────────────────────────────────

/** A field that cannot be saved yet: an upload running, an upload failed, or a drawn signature not saved. */
export interface UploadBlocker {
  /** Field element id (unique in the renderer). */
  key: string;
  /** Element to focus when Save is blocked. */
  focusId: string;
  label: string;
  kind: 'uploading' | 'failed' | 'unsaved';
}
export const UploadStatusContext = createContext<((key: string, b: UploadBlocker | null) => void) | null>(null);
function useBlocker(key: string, focusId: string, label: string, kind: UploadBlocker['kind'] | null) {
  const report = useContext(UploadStatusContext);
  useEffect(() => {
    report?.(key, kind ? { key, focusId, label, kind } : null);
  }, [report, key, focusId, label, kind]);
  useEffect(() => () => report?.(key, null), [report, key]);
}
/** The message a screen shows when Save is blocked by unfinished uploads (first field named, the rest counted). */
export function blockerText(list: readonly UploadBlocker[]): string {
  if (!list.length) return '';
  const first = t(`upload.block.${list[0].kind}` as MessageKey, { label: list[0].label });
  return list.length > 1 ? `${first} ${t('upload.block.more', { n: list.length - 1 })}` : first;
}

// ── upload rules, shared by every field of the page (L4) ───────────────────────────────────────────────────────────

type PurposesSnap = { list: FilePurpose[] | null; state: 'loading' | 'ready' | 'error' };
class PurposeStore {
  private snap: PurposesSnap = { list: null, state: 'loading' };
  private subs = new Set<() => void>();
  private started = false;
  constructor(private readonly up: Uploader) {}
  get = () => this.snap;
  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    if (!this.started) this.load();
    return () => this.subs.delete(fn);
  };
  load = () => {
    this.started = true;
    this.set({ list: null, state: 'loading' });
    this.up.purposes().then(
      (list) => this.set({ list, state: 'ready' }),
      () => this.set({ list: null, state: 'error' }),
    );
  };
  private set(s: PurposesSnap) {
    this.snap = s;
    this.subs.forEach((f) => f());
  }
}
const purposeStores = new WeakMap<Uploader, PurposeStore>();
type PurposeState = { purpose: FilePurpose | null; state: 'loading' | 'ready' | 'error'; reload: () => void };
function usePurpose(key: string): PurposeState {
  const up = useContext(UploaderContext);
  let store = purposeStores.get(up);
  if (!store) purposeStores.set(up, (store = new PurposeStore(up)));
  const snap = useSyncExternalStore(store.subscribe, store.get);
  return { purpose: snap.list?.find((p) => p.key === key) ?? null, state: snap.state, reload: store.load };
}

const mb = (bytes: number) => (Math.round((bytes / (1024 * 1024)) * 10) / 10).toString();
/** Everyday names of MIME subtypes that read badly when upper-cased (L5). */
const TYPE_ALIASES: Record<string, string> = { plain: 'TXT', 'vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX', 'svg+xml': 'SVG' };
/** Short type names of a purpose's MIME list (image/jpeg → JPEG, application/pdf → PDF, text/plain → TXT). */
export const typeNames = (mimes: string[]) => [...new Set(mimes.map((m) => { const sub = m.split('/')[1] ?? m; return TYPE_ALIASES[sub] ?? sub.toUpperCase(); }))].join(', ');
export function precheckText(issue: PrecheckIssue): string {
  return issue.code === 'TYPE' ? t('upload.typeNotAllowed', { types: typeNames(issue.allowed) }) : t('upload.tooLarge', { max: mb(issue.maxBytes) });
}

interface Pending {
  key: string;
  name: string;
  file: File;
  /** Who picked it (P11-C82). */
  forUserId?: string;
  /** The bytes sent (a photo after re-encoding), kept so a retry sends the same file. */
  blob?: File;
  /** Server file id once presigned: a retry resumes it instead of leaving a PENDING_UPLOAD row (code review LOW 11). */
  fileId?: string;
  progress: number;
  state: 'uploading' | 'failed';
  error: string | null;
  ctrl: AbortController;
}
/** A file refused before upload (precheck after re-encoding, unreadable photo). */
class Refused extends Error {}

/** Name of a stored value: the file's name once its metadata is known, else the reference. */
function useFileMeta(id: string | null): { meta: FileMeta | null; failed: boolean } {
  const up = useContext(UploaderContext);
  const [s, setS] = useState<{ meta: FileMeta | null; failed: boolean }>({ meta: null, failed: false });
  useEffect(() => {
    if (!id) return;
    let live = true;
    up.meta(id).then(
      (meta) => live && setS({ meta, failed: false }),
      () => live && setS({ meta: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [up, id]);
  return s;
}
/**
 * A short-lived download link for an image thumbnail (READY images only). An image that does not load (expired link,
 * a type the browser cannot show such as HEIC) asks once for a new link, then gives up: the caller shows the file icon
 * (M9).
 */
function useThumb(id: string | null, meta: FileMeta | null): { url: string | null; onError: () => void } {
  const up = useContext(UploaderContext);
  const [s, setS] = useState<{ url: string | null; tries: number; broken: boolean }>({ url: null, tries: 0, broken: false });
  const wanted = Boolean(id && meta && meta.status === 'READY' && meta.mime.startsWith('image/'));
  useEffect(() => {
    if (!wanted || !id) return;
    let live = true;
    up.download(id).then(
      (tk) => live && setS((x) => ({ ...x, url: tk.url })),
      () => live && setS((x) => ({ ...x, url: null, broken: true })),
    );
    return () => {
      live = false;
    };
  }, [up, id, wanted, s.tries]);
  const onError = useCallback(() => setS((x) => (x.tries < 1 ? { url: null, tries: x.tries + 1, broken: false } : { ...x, url: null, broken: true })), []);
  return { url: wanted && !s.broken ? s.url : null, onError };
}

/** Bigger touch targets on small screens (L7): 44 px below md. */
const TOUCH = 'max-md:h-11 max-md:w-11';
const TOUCH_BTN = 'max-md:h-11 max-md:px-3';

function StoredFile({ value, disabled, onRemove, onView, testId }: { value: string; disabled: boolean; onRemove?: (name: string) => void; onView: (id: string, title: string) => void; testId: string }) {
  const id = isFileId(value) ? value : null;
  const { meta, failed } = useFileMeta(id);
  const thumb = useThumb(id, meta);
  const name = meta?.fileName ?? (id ? (failed ? t('upload.unavailable') : t('upload.file')) : (value.split('/').pop() ?? value));
  const notReady = meta && meta.status !== 'READY';
  return (
    <li className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5 text-xs" data-testid={`${testId}-stored`} data-file-id={id ?? undefined}>
      {thumb.url ? <img src={thumb.url} alt="" className="h-10 w-10 shrink-0 rounded object-cover" onError={thumb.onError} data-testid={`${testId}-thumb`} /> : <FileText className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />}
      <span className="min-w-0 flex-1 truncate text-ink-1">{name}</span>
      {notReady && <span className="shrink-0 text-amber-700">{hasMessage(`upload.status.${meta.status}`) ? t(`upload.status.${meta.status}` as MessageKey) : meta.status}</span>}
      {id && meta?.status === 'READY' && <IconButton icon={Eye} size="sm" className={TOUCH} label={t('upload.view', { name })} onClick={() => onView(id, name)} data-testid={`${testId}-view`} />}
      {!disabled && onRemove && <IconButton icon={Trash2} size="sm" className={TOUCH} label={t('form.removeFile', { name })} onClick={() => onRemove(name)} data-testid={`${testId}-remove`} />}
    </li>
  );
}

/** Keeps the latest value of a prop for work that ends later (an upload finishing after rows moved — H3). */
function useLatest<T>(v: T) {
  const r = useRef(v);
  useLayoutEffect(() => {
    r.current = v;
  }, [v]);
  return r;
}

/**
 * Photo / file field. `setLatest(next)` writes the value on the form's latest values at the field's current path (an
 * upload ends after the user may have changed other fields or removed an earlier repeat row), `onChange` is the
 * synchronous path (remove).
 */
export function FileField({
  id,
  f,
  value,
  disabled,
  onChange,
  setLatest,
  testId,
  purposeKey,
  label,
  required,
}: {
  id: string;
  f: Field;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
  setLatest: (v: unknown) => void;
  testId: string;
  purposeKey: string;
  label: string;
  required?: boolean;
}) {
  const up = useContext(UploaderContext);
  const p = usePurpose(purposeKey);
  const fieldCtx = useFieldContext();
  const list = Array.isArray(value) ? (value as string[]).filter((x) => typeof x === 'string') : typeof value === 'string' && value ? [value] : [];
  const max = f.maxFiles ?? (f.type === 'photo' ? 5 : 1);
  const single = f.type === 'file' && max === 1;
  const isPhoto = f.type === 'photo';
  const [pending, setPending] = useState<Pending[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [said, setSaid] = useState('');
  const [over, setOver] = useState(false);
  const [view, viewer] = useFileViewer();
  const group = useRef<HTMLDivElement>(null);
  const writeLatest = useLatest(setLatest);
  const groupId = `${id}-group`;
  useBlocker(id, groupId, label, pending.some((q) => q.state === 'uploading') ? 'uploading' : pending.length ? 'failed' : null);
  // Stored ids as of the last change made here (completions can land before the parent re-renders).
  const stored = useRef(list);
  const listKey = list.join('|');
  useEffect(() => {
    stored.current = listKey ? listKey.split('|') : [];
  }, [listKey]);
  const ctrls = useRef(new Set<AbortController>());
  useEffect(() => {
    const set = ctrls.current;
    return () => set.forEach((c) => c.abort());
  }, []);
  /** Focus after a button that disappears (M5): the given element, else the picker, else the field group. */
  const refocus = (selector?: string) =>
    requestAnimationFrame(() => {
      const el = (selector && group.current?.querySelector<HTMLElement>(selector)) || document.getElementById(id) || group.current;
      el?.focus();
    });

  const patch = (key: string, x: Partial<Pending>) => setPending((ps) => ps.map((q) => (q.key === key ? { ...q, ...x } : q)));
  const refuse = (name: string, why: string) => setIssues((xs) => [...xs, `${name}: ${why}`]);
  const run = async (item: Pending) => {
    ctrls.current.add(item.ctrl);
    try {
      let blob = item.blob;
      if (!blob) {
        if (isPhoto) {
          // Always re-encoded (no EXIF); the size limit applies to what is sent (L6).
          blob = await up.compress(item.file).catch((e: unknown) => {
            throw e instanceof PhotoUnreadable ? new Refused(t('upload.photoUnreadable')) : e;
          });
          const bad = p.purpose ? precheck(blob, p.purpose) : null;
          if (bad) throw new Refused(precheckText(bad));
        } else blob = item.file;
        patch(item.key, { blob });
      }
      const meta = await up.upload(blob, {
        purpose: purposeKey,
        fileName: blob.name || item.name,
        signal: item.ctrl.signal,
        fileId: item.fileId,
        forUserId: item.forUserId,
        onFileId: (fid) => patch(item.key, { fileId: fid }),
        onProgress: (fr) => patch(item.key, { progress: fr }),
      });
      setPending((ps) => ps.filter((q) => q.key !== item.key));
      const next = single ? [meta.id] : [...stored.current, meta.id];
      stored.current = next;
      writeLatest.current(single ? meta.id : next);
      setSaid(t('upload.said.uploaded', { name: meta.fileName ?? item.name }));
    } catch (e) {
      if (e instanceof Refused) {
        setPending((ps) => ps.filter((q) => q.key !== item.key));
        refuse(item.name, e.message);
      } else if (e instanceof UploadCancelled || item.ctrl.signal.aborted) setPending((ps) => ps.filter((q) => q.key !== item.key));
      else patch(item.key, { state: 'failed', error: errorMessage(e) });
    } finally {
      ctrls.current.delete(item.ctrl);
    }
  };
  const add = (files: File[]) => {
    setIssues([]);
    if (!p.purpose) return;
    const room = max - stored.current.length - pending.length;
    const out: string[] = [];
    const accepted: Pending[] = [];
    // A photo is checked for its type here and for its size after re-encoding (L6).
    const rule = isPhoto ? { ...p.purpose, allowedMime: p.purpose.allowedMime.filter((m) => m.startsWith('image/')), maxBytes: Number.MAX_SAFE_INTEGER } : p.purpose;
    for (const file of files) {
      const bad = precheck(file, rule);
      if (bad) out.push(`${file.name}: ${precheckText(bad)}`);
      else if (accepted.length >= room) out.push(`${file.name}: ${t('upload.maxReached', { max })}`);
      else accepted.push({ key: uuid(), name: file.name, file, forUserId: signedInUserId(), progress: 0, state: 'uploading', error: null, ctrl: new AbortController() });
    }
    setIssues(out);
    if (!accepted.length) return;
    setPending((ps) => [...ps, ...accepted]);
    for (const a of accepted) void run(a);
  };
  const retry = (q: Pending) => {
    const next = { ...q, state: 'uploading' as const, error: null, progress: 0, ctrl: new AbortController() };
    patch(q.key, next);
    void run(next);
    refocus(`[data-cancel="${q.key}"]`);
  };
  const cancel = (q: Pending) => {
    q.ctrl.abort();
    setSaid(t('upload.said.cancelled', { name: q.name }));
    refocus();
  };
  const dropPending = (q: Pending) => {
    setPending((ps) => ps.filter((x) => x.key !== q.key));
    setSaid(t('upload.said.removed', { name: q.name }));
    refocus();
  };
  const remove = (ref: string, name: string) => {
    const next = stored.current.filter((x) => x !== ref);
    stored.current = next;
    onChange(single ? next[0] : next.length ? next : undefined);
    setSaid(t('upload.said.removed', { name }));
    refocus();
  };
  const room = max - list.length - pending.length;
  const canAdd = !disabled && room > 0 && p.state === 'ready' && Boolean(p.purpose);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canAdd) add(Array.from(e.dataTransfer.files));
  };
  const describedBy = [fieldCtx?.describedBy, issues.length ? `${id}-issue` : null, `${id}-count`].filter(Boolean).join(' ');

  return (
    <div ref={group} id={groupId} tabIndex={-1} className="outline-none" data-testid={testId} aria-labelledby={`${id}-label`} role="group">
      {(list.length > 0 || pending.length > 0) && (
        <ul className="mb-2 space-y-1">
          {list.map((ref) => (
            <StoredFile key={ref} value={ref} disabled={disabled} onRemove={(name) => remove(ref, name)} onView={(fid, name) => void view(fid, name)} testId={testId} />
          ))}
          {pending.map((q) => (
            <li key={q.key} className="rounded-md border border-line px-2 py-1.5 text-xs" data-testid={`${testId}-pending`} data-state={q.state}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-ink-1">{q.name}</span>
                {q.state === 'uploading' ? (
                  <>
                    <span className="shrink-0 tabular-nums text-ink-3">{t('upload.progress', { pct: Math.round(q.progress * 100) })}</span>
                    <IconButton icon={X} size="sm" className={TOUCH} label={t('upload.cancel', { name: q.name })} onClick={() => cancel(q)} data-cancel={q.key} data-testid={`${testId}-cancel`} />
                  </>
                ) : (
                  <>
                    <IconButton icon={RotateCcw} size="sm" className={TOUCH} label={t('upload.retry', { name: q.name })} onClick={() => retry(q)} data-testid={`${testId}-retry`} />
                    <IconButton icon={Trash2} size="sm" className={TOUCH} label={t('form.removeFile', { name: q.name })} onClick={() => dropPending(q)} data-testid={`${testId}-drop-pending`} />
                  </>
                )}
              </div>
              {q.state === 'uploading' ? (
                <Progress value={q.progress * 100} size="sm" className="mt-1" label={t('upload.uploadingName', { name: q.name })} />
              ) : (
                <p className="mt-1 text-red-700" role="alert">
                  {t('upload.failed', { reason: q.error ?? '' })}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && room > 0 && p.state === 'loading' && <Spinner label={t('upload.loadingRules')} className="h-4 w-4" />}
      {!disabled && p.state === 'error' && (
        <p className="text-xs text-red-700" role="alert">
          {t('upload.rulesFailed')}{' '}
          <button type="button" className="font-medium underline" onClick={p.reload} data-testid={`${testId}-rules-retry`}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {!disabled && p.state === 'ready' && !p.purpose && <p className="text-xs text-ink-3">{t('upload.notOffered')}</p>}
      {canAdd && (
        <label
          className={cn(
            'flex cursor-pointer flex-col items-center gap-1 rounded-md border border-dashed px-3 py-3 text-sm text-ink-2 hover:bg-surface-2 focus-within:ring-2 focus-within:ring-brand-600 focus-within:ring-offset-1',
            over ? 'border-brand-600 bg-mint' : fieldCtx?.invalid ? 'border-red-400' : 'border-line-strong',
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          data-testid={`${testId}-drop`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Upload className="h-4 w-4" aria-hidden />
            {isPhoto ? t('form.addPhoto') : t('form.addFile')}
          </span>
          <span className="text-xs text-ink-3">
            {t('upload.dropHint', { types: typeNames(isPhoto ? p.purpose!.allowedMime.filter((m) => m.startsWith('image/')) : p.purpose!.allowedMime), max: mb(p.purpose!.maxBytes) })}
          </span>
          <input
            id={id}
            type="file"
            className="sr-only"
            multiple={!single && room > 1}
            accept={acceptOf(p.purpose, isPhoto)}
            aria-label={`${label}: ${isPhoto ? t('form.addPhoto') : t('form.addFile')}`}
            aria-required={required || undefined}
            aria-invalid={fieldCtx?.invalid || undefined}
            aria-describedby={describedBy || undefined}
            data-testid={`${testId}-input`}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
      )}
      {issues.length > 0 && (
        <div id={`${id}-issue`} className="mt-1 text-xs text-red-700" role="alert" data-testid={`${testId}-issue`}>
          <ul className="space-y-0.5">
            {issues.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <p id={`${id}-count`} className="mt-1 text-xs text-ink-3">
        {t('form.filesCount', { n: list.length, max })}
      </p>
      <span className="sr-only" role="status" aria-live="polite" data-testid={`${testId}-said`}>
        {said}
      </span>
      {viewer}
    </div>
  );
}

/**
 * Read-only view of a stored photo / file / signature value (record and submission details — UI review H2): names,
 * thumbnails and the audited viewer. Table cells keep the short text form (display.ts).
 */
export function StoredFilesView({ type, value, label, testId }: { type: 'photo' | 'file' | 'signature'; value: unknown; label: string; testId: string }) {
  const [view, viewer] = useFileViewer();
  if (type === 'signature') return <SignatureView value={typeof value === 'string' ? value : ''} label={label} testId={testId} />;
  const list = Array.isArray(value) ? (value as unknown[]).filter((x): x is string => typeof x === 'string') : typeof value === 'string' && value ? [value] : [];
  if (!list.length) return <span className="text-ink-3">—</span>;
  return (
    <div data-testid={testId}>
      <ul className="space-y-1">
        {list.map((ref) => (
          <StoredFile key={ref} value={ref} disabled onView={(fid, name) => void view(fid, name)} testId={testId} />
        ))}
      </ul>
      {viewer}
    </div>
  );
}

function SignatureView({ value, label, testId }: { value: string; label: string; testId: string }) {
  const [view, viewer] = useFileViewer();
  const fileId = isFileId(value) ? value : null;
  const { meta, failed } = useFileMeta(fileId);
  const thumb = useThumb(fileId, meta);
  const legacy = value.startsWith('data:image') ? value : null;
  if (!value) return <span className="text-ink-3">—</span>;
  const name = t('upload.signatureOf', { label });
  return (
    <div className="flex max-w-md items-center gap-3 rounded-md border border-line bg-white p-2" data-testid={`${testId}-stored`} data-file-id={fileId ?? undefined}>
      {thumb.url || legacy ? (
        <img src={(thumb.url ?? legacy)!} alt={t('form.signatureCaptured', { label })} className="h-16 max-w-[16rem] object-contain" onError={thumb.url ? thumb.onError : undefined} data-testid={`${testId}-thumb`} />
      ) : (
        <span className="text-sm text-ink-2">{fileId && failed ? t('upload.unavailable') : fileId && !meta ? <Spinner className="h-4 w-4" /> : t('form.signatureCaptured', { label })}</span>
      )}
      {fileId && meta?.status === 'READY' && <IconButton icon={Eye} size="sm" className={TOUCH} label={t('upload.view', { name })} onClick={() => void view(fileId, name)} data-testid={`${testId}-view`} />}
      {viewer}
    </div>
  );
}

const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((res) => (typeof c.toBlob === 'function' ? c.toBlob(res, 'image/png') : res(null)));

/**
 * Signature pad: draw (pointer) or type a name, then "Save signature" uploads the PNG; the value is the file id. A
 * stored signature shows as an image with "Clear" to sign again. A drawing not yet saved blocks the form's Save (H1).
 */
export function SignatureField({
  id,
  value,
  disabled,
  label,
  onChange,
  setLatest,
  testId,
  purposeKey,
  required,
}: {
  id: string;
  value: string;
  disabled: boolean;
  label: string;
  onChange: (v: string | undefined) => void;
  setLatest: (v: string | undefined) => void;
  testId: string;
  purposeKey: string;
  required?: boolean;
}) {
  const up = useContext(UploaderContext);
  const p = usePurpose(purposeKey);
  const fieldCtx = useFieldContext();
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<{ progress: number; ctrl: AbortController } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const writeLatest = useLatest(setLatest);
  const groupId = `${id}-group`;
  useBlocker(id, groupId, label, busy ? 'uploading' : dirty && !value ? 'unsaved' : null);
  // Abort an upload still running when the field goes away (not on every progress update).
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const save = async () => {
    const c = ref.current;
    if (!c) return;
    setFailure(null);
    const blob = await canvasBlob(c);
    if (!blob) return setFailure(t('upload.noCanvas'));
    if (p.purpose) {
      const bad = precheck(blob, p.purpose);
      if (bad) return setFailure(precheckText(bad));
    }
    const ctrl = new AbortController();
    running.current = ctrl;
    setBusy({ progress: 0, ctrl });
    try {
      const m = await up.upload(blob, { purpose: purposeKey, fileName: 'signature.png', signal: ctrl.signal, onProgress: (fr) => setBusy((b) => (b ? { ...b, progress: fr } : b)) });
      setDirty(false);
      writeLatest.current(m.id);
    } catch (e) {
      if (!(e instanceof UploadCancelled) && !ctrl.signal.aborted) setFailure(t('upload.failed', { reason: errorMessage(e) }));
    } finally {
      setBusy(null);
    }
  };
  const clearPad = () => {
    const c = ref.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setDirty(false);
    setTyped('');
    setFailure(null);
  };
  const signTyped = () => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g || !typed.trim()) return;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#111827';
    g.font = 'italic 36px "Segoe Script", "Brush Script MT", cursive';
    g.textBaseline = 'middle';
    g.fillText(typed.trim(), 16, c.height / 2, c.width - 32);
    setDirty(true);
    void save();
  };
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * e.currentTarget.width) / r.width, y: ((e.clientY - r.top) * e.currentTarget.height) / r.height };
  };
  // A stroke ends on pointer up, cancel or lost capture — also when released outside the pad (M7).
  const endStroke = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setDirty(true);
  };

  if (value) {
    return (
      <div data-testid={testId} id={groupId} tabIndex={-1} className="outline-none" data-file-id={isFileId(value) ? value : undefined}>
        <SignatureView value={value} label={label} testId={testId} />
        {!disabled && (
          <Button variant="ghost" size="xs" icon={Eraser} className={cn('mt-1', TOUCH_BTN)} onClick={() => onChange(undefined)} data-testid={`${testId}-clear`}>
            {t('form.clearSignature')}
          </Button>
        )}
      </div>
    );
  }
  if (disabled)
    return (
      <p className="text-sm text-ink-3" data-testid={testId}>
        —
      </p>
    );
  const describedBy = [fieldCtx?.describedBy, dirty && !busy ? `${id}-unsaved` : null, failure ? `${id}-failed` : null].filter(Boolean).join(' ');
  return (
    <div data-testid={testId} id={groupId} tabIndex={-1} className="outline-none">
      <canvas
        id={id}
        ref={ref}
        width={480}
        height={140}
        role="img"
        aria-label={t('form.signatureEmpty', { label })}
        aria-required={required || undefined}
        aria-invalid={fieldCtx?.invalid || undefined}
        aria-describedby={describedBy || undefined}
        className={cn('w-full max-w-md touch-none rounded-md border bg-white', fieldCtx?.invalid ? 'border-red-400' : 'border-line', busy && 'opacity-60')}
        onPointerDown={(e) => {
          if (busy) return;
          drawing.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const g = e.currentTarget.getContext('2d');
          if (!g) return;
          const pt = pos(e);
          g.lineWidth = 2;
          g.lineCap = 'round';
          g.strokeStyle = '#111827';
          g.beginPath();
          g.moveTo(pt.x, pt.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = e.currentTarget.getContext('2d');
          if (!g) return;
          const pt = pos(e);
          g.lineTo(pt.x, pt.y);
          g.stroke();
        }}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
        onLostPointerCapture={endStroke}
        data-testid={`${testId}-pad`}
      />
      {busy ? (
        <div className="mt-1 flex max-w-md items-center gap-2" data-testid={`${testId}-uploading`}>
          <Progress value={busy.progress * 100} size="sm" label={t('upload.uploadingName', { name: t('upload.signatureOf', { label }) })} />
          <IconButton icon={X} size="sm" className={TOUCH} label={t('upload.cancel', { name: t('upload.signatureOf', { label }) })} onClick={() => busy.ctrl.abort()} />
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="xs" icon={Save} className={TOUCH_BTN} disabled={!dirty || p.state !== 'ready'} onClick={() => void save()} data-testid={`${testId}-save`}>
            {failure ? t('upload.retrySave') : t('upload.saveSignature')}
          </Button>
          <Button variant="ghost" size="xs" icon={Eraser} className={TOUCH_BTN} disabled={!dirty} onClick={clearPad}>
            {t('form.clearSignature')}
          </Button>
          {dirty && (
            <span id={`${id}-unsaved`} className="text-xs text-amber-700" data-testid={`${testId}-unsaved`}>
              {t('upload.signatureNotSaved')}
            </span>
          )}
        </div>
      )}
      {failure && (
        <p id={`${id}-failed`} className="mt-1 text-xs text-red-700" role="alert" data-testid={`${testId}-failed`}>
          {failure}
        </p>
      )}
      {p.state === 'error' && (
        <p className="mt-1 text-xs text-red-700" role="alert">
          {t('upload.rulesFailed')}{' '}
          <button type="button" className="font-medium underline" onClick={p.reload}>
            {t('common.retry')}
          </button>
        </p>
      )}
      <div className="mt-1 flex max-w-md flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs text-ink-3">
          {t('form.typeToSign')}
          <Input value={typed} maxLength={80} onChange={(e) => setTyped(e.target.value)} className="mt-0.5" data-testid={`${testId}-typed`} />
        </label>
        <Button variant="secondary" size="sm" className={TOUCH_BTN} disabled={!typed.trim() || Boolean(busy) || p.state !== 'ready'} onClick={signTyped} data-testid={`${testId}-typed-sign`}>
          {t('form.signTyped')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Screens with a form renderer (UI review H1): pass `onPendingChange` to the renderer and call `check()` first in Save /
 * Submit. While a field has an upload running or failed, or a drawn signature not saved, `check()` answers false,
 * shows `message` (render it with UploadGuardMessage) and focuses that field. Nothing is dropped silently.
 */
export function useUploadGuard() {
  const [blockers, setBlockers] = useState<UploadBlocker[]>([]);
  const [asked, setAsked] = useState(false);
  const onPendingChange = useCallback((list: UploadBlocker[]) => setBlockers(list), []);
  const check = useCallback((): boolean => {
    if (!blockers.length) {
      setAsked(false);
      return true;
    }
    setAsked(true);
    const el = document.getElementById(blockers[0].focusId);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus();
    return false;
  }, [blockers]);
  const message = asked && blockers.length ? blockerText(blockers) : null;
  return { onPendingChange, check, message, busy: blockers.length > 0 };
}
export function UploadGuardMessage({ message, className }: { message: string | null; className?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className={cn('rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800', className)} data-testid="upload-blocked">
      {message}
    </p>
  );
}
