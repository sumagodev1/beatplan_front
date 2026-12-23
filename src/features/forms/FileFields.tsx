/**
 * Phase 10 (PHASE10_CONTRACT §8.1) — photo / file / signature fields of the web form renderer. Each file goes through
 * the files API (./uploads: presign → PUT → complete) and only a READY file id is put into the form value. States per
 * file: checking the type / size against the purpose, uploading (progress, cancel), failed (reason, retry, remove),
 * stored (name, thumbnail for images, view in the audited file dialog, remove).
 *
 * Values: photo = file id list; file = one id (maxFiles 1) or a list; signature = one id (the PNG of the pad). Values
 * written by older clients (`upload:<id>/<name>` mock references, data-URL signatures) still display.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type DragEvent } from 'react';
import { Eraser, Eye, FileText, RotateCcw, Save, Trash2, Upload, X } from 'lucide-react';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { Button, IconButton, Input, Progress, Spinner } from '@/components/ui';
import { cn, uuid } from '@/lib/utils';
import { errorMessage } from '@/features/platform/errors';
import { filesApi } from '@/features/fieldwork/api';
import { useFileViewer } from '@/features/fieldwork/FileViewer';
import type { FileMeta } from '@/features/fieldwork/schemas';
import type { Field } from './engine';
import { acceptOf, compressImage, isFileId, loadFilePurposes, precheck, UploadCancelled, uploadBlob, type FilePurpose, type PrecheckIssue, type UploadOptions } from './uploads';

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

type PurposeState = { purpose: FilePurpose | null; state: 'loading' | 'ready' | 'error'; reload: () => void };
function usePurpose(key: string): PurposeState {
  const up = useContext(UploaderContext);
  const [s, setS] = useState<{ purpose: FilePurpose | null; state: 'loading' | 'ready' | 'error' }>({ purpose: null, state: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    up.purposes().then(
      (list) => live && setS({ purpose: list.find((p) => p.key === key) ?? null, state: 'ready' }),
      () => live && setS({ purpose: null, state: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [up, key, tick]);
  const reload = useCallback(() => {
    setS({ purpose: null, state: 'loading' });
    setTick((n) => n + 1);
  }, []);
  return { ...s, reload };
}

const mb = (bytes: number) => (Math.round((bytes / (1024 * 1024)) * 10) / 10).toString();
/** Short type names of a purpose's MIME list (image/jpeg → JPEG, application/pdf → PDF). */
const typeNames = (mimes: string[]) => [...new Set(mimes.map((m) => (m.split('/')[1] ?? m).replace(/^vnd\..*sheet$/, 'xlsx').toUpperCase()))].join(', ');
export function precheckText(issue: PrecheckIssue): string {
  return issue.code === 'TYPE' ? t('upload.typeNotAllowed', { types: typeNames(issue.allowed) }) : t('upload.tooLarge', { max: mb(issue.maxBytes) });
}

interface Pending {
  key: string;
  name: string;
  file: File;
  progress: number;
  state: 'uploading' | 'failed';
  error: string | null;
  ctrl: AbortController;
}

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
/** A short-lived download link for an image thumbnail (READY images only). */
function useThumb(id: string | null, meta: FileMeta | null): string | null {
  const up = useContext(UploaderContext);
  const [url, setUrl] = useState<string | null>(null);
  const wanted = Boolean(id && meta && meta.status === 'READY' && meta.mime.startsWith('image/'));
  useEffect(() => {
    if (!wanted || !id) return;
    let live = true;
    up.download(id).then(
      (tk) => live && setUrl(tk.url),
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
  }, [up, id, wanted]);
  return wanted ? url : null;
}

function StoredFile({ value, disabled, onRemove, onView, testId }: { value: string; disabled: boolean; onRemove: () => void; onView: (id: string, title: string) => void; testId: string }) {
  const id = isFileId(value) ? value : null;
  const { meta, failed } = useFileMeta(id);
  const thumb = useThumb(id, meta);
  const name = meta?.fileName ?? (id ? (failed ? t('upload.unavailable') : t('upload.file')) : (value.split('/').pop() ?? value));
  const notReady = meta && meta.status !== 'READY';
  return (
    <li className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5 text-xs" data-testid={`${testId}-stored`} data-file-id={id ?? undefined}>
      {thumb ? <img src={thumb} alt="" className="h-10 w-10 shrink-0 rounded object-cover" /> : <FileText className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />}
      <span className="min-w-0 flex-1 truncate text-ink-1">{name}</span>
      {notReady && <span className="shrink-0 text-amber-700">{hasMessage(`upload.status.${meta.status}`) ? t(`upload.status.${meta.status}` as MessageKey) : meta.status}</span>}
      {id && meta?.status === 'READY' && <IconButton icon={Eye} size="sm" label={t('upload.view', { name })} onClick={() => onView(id, name)} data-testid={`${testId}-view`} />}
      {!disabled && <IconButton icon={Trash2} size="sm" label={t('form.removeFile', { name })} onClick={onRemove} data-testid={`${testId}-remove`} />}
    </li>
  );
}

/**
 * Photo / file field. `setLatest(next)` writes the value on the form's latest values (an upload ends after the user may
 * have changed other fields), `onChange` is the synchronous path (remove).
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
}) {
  const up = useContext(UploaderContext);
  const p = usePurpose(purposeKey);
  const list = Array.isArray(value) ? (value as string[]).filter((x) => typeof x === 'string') : typeof value === 'string' && value ? [value] : [];
  const max = f.maxFiles ?? (f.type === 'photo' ? 5 : 1);
  const single = f.type === 'file' && max === 1;
  const isPhoto = f.type === 'photo';
  const [pending, setPending] = useState<Pending[]>([]);
  const [issue, setIssue] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [view, viewer] = useFileViewer();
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

  const patch = (key: string, x: Partial<Pending>) => setPending((ps) => ps.map((q) => (q.key === key ? { ...q, ...x } : q)));
  const run = async (item: Pending) => {
    ctrls.current.add(item.ctrl);
    try {
      const blob = isPhoto ? await up.compress(item.file) : item.file;
      const meta = await up.upload(blob, {
        purpose: purposeKey,
        fileName: blob instanceof File ? blob.name : item.name,
        signal: item.ctrl.signal,
        onProgress: (fr) => patch(item.key, { progress: fr }),
      });
      setPending((ps) => ps.filter((q) => q.key !== item.key));
      const next = single ? [meta.id] : [...stored.current, meta.id];
      stored.current = next;
      setLatest(single ? meta.id : next);
    } catch (e) {
      if (e instanceof UploadCancelled || item.ctrl.signal.aborted) setPending((ps) => ps.filter((q) => q.key !== item.key));
      else patch(item.key, { state: 'failed', error: errorMessage(e) });
    } finally {
      ctrls.current.delete(item.ctrl);
    }
  };
  const add = (files: File[]) => {
    setIssue(null);
    if (!p.purpose) return;
    const room = max - stored.current.length - pending.length;
    if (room <= 0) return setIssue(t('upload.maxReached', { max }));
    const accepted: Pending[] = [];
    for (const file of files.slice(0, room)) {
      const bad = precheck(file, isPhoto ? { ...p.purpose, allowedMime: p.purpose.allowedMime.filter((m) => m.startsWith('image/')) } : p.purpose);
      if (bad) {
        setIssue(`${file.name}: ${precheckText(bad)}`);
        continue;
      }
      accepted.push({ key: uuid(), name: file.name, file, progress: 0, state: 'uploading', error: null, ctrl: new AbortController() });
    }
    if (files.length > room) setIssue(t('upload.maxReached', { max }));
    if (!accepted.length) return;
    setPending((ps) => [...ps, ...accepted]);
    for (const a of accepted) void run(a);
  };
  const retry = (q: Pending) => {
    const next = { ...q, state: 'uploading' as const, error: null, progress: 0, ctrl: new AbortController() };
    patch(q.key, next);
    void run(next);
  };
  const remove = (ref: string) => {
    const next = stored.current.filter((x) => x !== ref);
    stored.current = next;
    onChange(single ? next[0] : next.length ? next : undefined);
  };
  const room = max - list.length - pending.length;
  const canAdd = !disabled && room > 0 && p.state === 'ready' && Boolean(p.purpose);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canAdd) add(Array.from(e.dataTransfer.files));
  };

  return (
    <div data-testid={testId} aria-labelledby={`${id}-label`} role="group">
      {(list.length > 0 || pending.length > 0) && (
        <ul className="mb-2 space-y-1">
          {list.map((ref) => (
            <StoredFile key={ref} value={ref} disabled={disabled} onRemove={() => remove(ref)} onView={(fid, name) => void view(fid, name)} testId={testId} />
          ))}
          {pending.map((q) => (
            <li key={q.key} className="rounded-md border border-line px-2 py-1.5 text-xs" data-testid={`${testId}-pending`} data-state={q.state}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-ink-1">{q.name}</span>
                {q.state === 'uploading' ? (
                  <>
                    <span className="shrink-0 tabular-nums text-ink-3">{t('upload.progress', { pct: Math.round(q.progress * 100) })}</span>
                    <IconButton icon={X} size="sm" label={t('upload.cancel', { name: q.name })} onClick={() => q.ctrl.abort()} data-testid={`${testId}-cancel`} />
                  </>
                ) : (
                  <>
                    <IconButton icon={RotateCcw} size="sm" label={t('upload.retry', { name: q.name })} onClick={() => retry(q)} data-testid={`${testId}-retry`} />
                    <IconButton icon={Trash2} size="sm" label={t('form.removeFile', { name: q.name })} onClick={() => setPending((ps) => ps.filter((x) => x.key !== q.key))} />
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
            over ? 'border-brand-600 bg-mint' : 'border-line-strong',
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
            data-testid={`${testId}-input`}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
      )}
      {issue && (
        <p className="mt-1 text-xs text-red-700" role="alert" data-testid={`${testId}-issue`}>
          {issue}
        </p>
      )}
      <p className="mt-1 text-xs text-ink-3">{t('form.filesCount', { n: list.length, max })}</p>
      {viewer}
    </div>
  );
}

const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((res) => (typeof c.toBlob === 'function' ? c.toBlob(res, 'image/png') : res(null)));

/**
 * Signature pad: draw (pointer) or type a name, then "Save signature" uploads the PNG; the value is the file id. A
 * stored signature shows as an image with "Clear" to sign again.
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
}: {
  id: string;
  value: string;
  disabled: boolean;
  label: string;
  onChange: (v: string | undefined) => void;
  setLatest: (v: string | undefined) => void;
  testId: string;
  purposeKey: string;
}) {
  const up = useContext(UploaderContext);
  const p = usePurpose(purposeKey);
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<{ progress: number; ctrl: AbortController } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [view, viewer] = useFileViewer();
  const fileId = isFileId(value) ? value : null;
  const { meta, failed } = useFileMeta(fileId);
  const thumb = useThumb(fileId, meta);
  const legacy = value.startsWith('data:image') ? value : null;
  const hasValue = Boolean(value);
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
      setLatest(m.id);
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

  if (hasValue) {
    const name = t('upload.signatureOf', { label });
    return (
      <div data-testid={testId} data-file-id={fileId ?? undefined}>
        <div className="flex max-w-md items-center gap-3 rounded-md border border-line bg-white p-2" data-testid={`${testId}-stored`}>
          {thumb || legacy ? (
            <img src={(thumb ?? legacy)!} alt={t('form.signatureCaptured', { label })} className="h-16 max-w-[16rem] object-contain" />
          ) : (
            <span className="text-sm text-ink-2">{fileId && failed ? t('upload.unavailable') : fileId && !meta ? <Spinner className="h-4 w-4" /> : t('form.signatureCaptured', { label })}</span>
          )}
          {fileId && meta?.status === 'READY' && <IconButton icon={Eye} size="sm" label={t('upload.view', { name })} onClick={() => void view(fileId, name)} data-testid={`${testId}-view`} />}
        </div>
        {!disabled && (
          <Button variant="ghost" size="xs" icon={Eraser} className="mt-1" onClick={() => onChange(undefined)} data-testid={`${testId}-clear`}>
            {t('form.clearSignature')}
          </Button>
        )}
        {viewer}
      </div>
    );
  }
  if (disabled)
    return (
      <p className="text-sm text-ink-3" data-testid={testId}>
        —
      </p>
    );
  return (
    <div data-testid={testId}>
      <canvas
        id={id}
        ref={ref}
        width={480}
        height={140}
        role="img"
        aria-label={t('form.signatureEmpty', { label })}
        className={cn('w-full max-w-md touch-none rounded-md border border-line bg-white', busy && 'opacity-60')}
        onPointerDown={(e) => {
          if (busy) return;
          drawing.current = true;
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
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          setDirty(true);
        }}
      />
      {busy ? (
        <div className="mt-1 flex max-w-md items-center gap-2" data-testid={`${testId}-uploading`}>
          <Progress value={busy.progress * 100} size="sm" label={t('upload.uploadingName', { name: t('upload.signatureOf', { label }) })} />
          <IconButton icon={X} size="sm" label={t('upload.cancel', { name: t('upload.signatureOf', { label }) })} onClick={() => busy.ctrl.abort()} />
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap gap-2">
          <Button variant="secondary" size="xs" icon={Save} disabled={!dirty || p.state !== 'ready'} onClick={() => void save()} data-testid={`${testId}-save`}>
            {failure ? t('upload.retrySave') : t('upload.saveSignature')}
          </Button>
          <Button variant="ghost" size="xs" icon={Eraser} disabled={!dirty} onClick={clearPad}>
            {t('form.clearSignature')}
          </Button>
        </div>
      )}
      {failure && (
        <p className="mt-1 text-xs text-red-700" role="alert" data-testid={`${testId}-failed`}>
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
        <Button variant="secondary" size="sm" disabled={!typed.trim() || Boolean(busy) || p.state !== 'ready'} onClick={signTyped} data-testid={`${testId}-typed-sign`}>
          {t('form.signTyped')}
        </Button>
      </div>
    </div>
  );
}
