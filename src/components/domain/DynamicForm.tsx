/**
 * Metadata-driven form renderer (PRD §2.1 Dynamic Form & UI Engine). The same FieldDef[] that the
 * Form Builder edits renders here on web and inside the mobile prototype, with identical
 * conditional-visibility and validation rules (lib/forms).
 */
import { useEffect, useRef, useState } from 'react';
import { Camera, Eraser, MapPin, QrCode, Star, X } from 'lucide-react';
import type { FieldDef, LatLng } from '@/types';
import { isFieldVisible } from '@/lib/forms';
import { cn, hashString } from '@/lib/utils';
import { fmtTime, nowISO } from '@/lib/time';
import { Checkbox, Field, Input, NumberInput, Select, Textarea, type SelectOption } from '@/components/ui';

export interface DynamicFormProps {
  fields: FieldDef[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  errors?: Record<string, string>;
  readOnly?: boolean;
  /** Single column, larger touch targets (mobile prototype). */
  mobile?: boolean;
  /** Options for 'reference' fields, by entity key. */
  referenceOptions?: (entityKey: string) => SelectOption[];
  /** Location used by simulated geo capture. */
  currentLocation?: LatLng;
  /** Show hidden (conditional) fields greyed out — used by the builder preview. */
  showHidden?: boolean;
}

export function DynamicForm({ fields, values, onChange, errors = {}, readOnly, mobile, referenceOptions, currentLocation, showHidden }: DynamicFormProps) {
  const set = (key: string, v: unknown) => onChange({ ...values, [key]: v });
  return (
    <div className={cn('grid gap-x-4 gap-y-4', mobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
      {fields.map((f) => {
        const visible = isFieldVisible(f, values, fields);
        if (!visible && !showHidden) return null;
        return (
          <div key={f.id} className={cn(!mobile && (f.width !== 'half' || ['textarea', 'photo', 'signature', 'multiselect', 'geo'].includes(f.type)) && 'sm:col-span-2', !visible && 'opacity-40')}>
            <Field label={f.label} required={f.required} error={errors[f.key]} hint={!visible ? `Hidden — shown when ${f.visibleIf?.fieldKey} ${f.visibleIf?.operator} ${String(f.visibleIf?.value ?? '')}` : f.helpText}>
              <DynamicField field={f} value={values[f.key]} onChange={(v) => set(f.key, v)} readOnly={readOnly || !visible} mobile={mobile} invalid={Boolean(errors[f.key])} referenceOptions={referenceOptions} currentLocation={currentLocation} />
            </Field>
          </div>
        );
      })}
    </div>
  );
}

export function DynamicField({
  field: f,
  value,
  onChange,
  readOnly,
  mobile,
  invalid,
  referenceOptions,
  currentLocation,
}: {
  field: FieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly?: boolean;
  mobile?: boolean;
  invalid?: boolean;
  referenceOptions?: (entityKey: string) => SelectOption[];
  currentLocation?: LatLng;
}) {
  const h = mobile ? 'h-11 text-[15px]' : undefined;
  switch (f.type) {
    case 'textarea':
      return <Textarea value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={readOnly} invalid={invalid} />;
    case 'number':
      return <NumberInput value={value === undefined || value === '' ? null : Number(value)} onChange={(v) => onChange(v ?? '')} min={f.min} max={f.max} disabled={readOnly} />;
    case 'currency':
      return <NumberInput value={value === undefined || value === '' ? null : Number(value)} onChange={(v) => onChange(v ?? '')} min={f.min ?? 0} unit="₹" disabled={readOnly} />;
    case 'date':
      return <Input type="date" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} disabled={readOnly} invalid={invalid} className={h} />;
    case 'time':
      return <Input type="time" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} disabled={readOnly} invalid={invalid} className={h} />;
    case 'dropdown':
      return <Select value={String(value ?? '')} onChange={onChange} options={f.options ?? []} placeholder="Select…" disabled={readOnly} invalid={invalid} />;
    case 'multiselect': {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {(f.options ?? []).map((o) => {
            const on = arr.includes(o);
            return (
              <button
                key={o}
                type="button"
                disabled={readOnly}
                onClick={() => onChange(on ? arr.filter((x) => x !== o) : [...arr, o])}
                className={cn('rounded-full border px-2.5 text-[13px] transition-colors', mobile ? 'py-1.5' : 'py-1', on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong bg-surface text-ink-2 hover:bg-slate-50')}
              >
                {o}
              </button>
            );
          })}
        </div>
      );
    }
    case 'checkbox':
      return (
        <div className="flex gap-2">
          {[true, false].map((b) => (
            <button
              key={String(b)}
              type="button"
              disabled={readOnly}
              onClick={() => onChange(b)}
              className={cn('flex-1 rounded-lg border px-3 text-sm font-medium', mobile ? 'h-11' : 'h-9', value === b ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2 hover:bg-slate-50')}
            >
              {b ? 'Yes' : 'No'}
            </button>
          ))}
        </div>
      );
    case 'rating': {
      const n = Number(value ?? 0);
      const max = f.max ?? 5;
      return (
        <div className="flex gap-1">
          {Array.from({ length: max }, (_, i) => (
            <button key={i} type="button" disabled={readOnly} onClick={() => onChange(i + 1)} aria-label={`${i + 1} star`} className="p-0.5">
              <Star size={mobile ? 28 : 22} className={i < n ? 'fill-amber-400 text-amber-400' : 'text-slate-300'} />
            </button>
          ))}
        </div>
      );
    }
    case 'photo':
      return <PhotoCapture value={value} onChange={onChange} readOnly={readOnly} mobile={mobile} max={f.max ?? 3} />;
    case 'signature':
      return <SignaturePad value={typeof value === 'string' ? value : ''} onChange={onChange} readOnly={readOnly} />;
    case 'qr':
      return (
        <div className="flex gap-2">
          <Input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder="Scan or type code" disabled={readOnly} className={cn('font-mono', h)} />
          <button
            type="button"
            disabled={readOnly}
            onClick={() => onChange(`QR-${(hashString(nowISO()) % 900000) + 100000}`)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] font-medium text-ink-2 hover:bg-slate-50"
          >
            <QrCode size={15} /> Scan
          </button>
        </div>
      );
    case 'geo': {
      const g = value as { lat: number; lng: number; accuracy?: number } | undefined;
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              const base = currentLocation ?? { lat: 18.5204, lng: 73.8567 };
              onChange({ lat: +(base.lat + ((hashString(nowISO()) % 100) - 50) * 0.000002).toFixed(6), lng: +(base.lng + ((hashString(nowISO() + 'x') % 100) - 50) * 0.000002).toFixed(6), accuracy: 8 + (hashString(nowISO()) % 14) });
            }}
            className={cn('inline-flex items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] font-medium text-ink-2 hover:bg-slate-50', mobile ? 'h-11' : 'h-9')}
          >
            <MapPin size={15} /> {g ? 'Recapture location' : 'Capture location'}
          </button>
          {g ? (
            <span className="tabular text-xs text-ink-2">
              {g.lat.toFixed(5)}, {g.lng.toFixed(5)} · ±{g.accuracy ?? 10} m
            </span>
          ) : (
            <span className="text-xs text-ink-3">Simulated GPS fix</span>
          )}
        </div>
      );
    }
    case 'reference': {
      const opts = referenceOptions?.(f.referenceEntity ?? '') ?? [];
      return <Select value={String(value ?? '')} onChange={onChange} options={opts} placeholder={opts.length ? 'Select record…' : 'No records'} disabled={readOnly} invalid={invalid} />;
    }
    case 'phone':
      return <Input type="tel" inputMode="numeric" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder ?? '10-digit mobile'} disabled={readOnly} invalid={invalid} className={h} />;
    case 'email':
      return <Input type="email" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={readOnly} invalid={invalid} className={h} />;
    default:
      return <Input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} disabled={readOnly} invalid={invalid} className={h} />;
  }
}

/** Simulated camera capture — produces placeholder evidence tiles with a time/GPS watermark. */
export function PhotoCapture({ value, onChange, readOnly, mobile, max = 3 }: { value: unknown; onChange: (v: unknown) => void; readOnly?: boolean; mobile?: boolean; max?: number }) {
  const photos: string[] = Array.isArray(value) ? (value as string[]) : typeof value === 'number' ? Array.from({ length: value }, (_, i) => `IMG_${1000 + i}`) : typeof value === 'string' && value ? [value] : [];
  return (
    <div className="flex flex-wrap gap-2">
      {photos.map((p, i) => (
        <PhotoTile key={p + i} name={p} onRemove={readOnly ? undefined : () => onChange(photos.filter((_, j) => j !== i))} size={mobile ? 84 : 72} />
      ))}
      {!readOnly && photos.length < max && (
        <button
          type="button"
          onClick={() => onChange([...photos, `IMG_${fmtTime(nowISO()).replace(/\W/g, '')}_${(hashString(nowISO() + photos.length) % 9000) + 1000}`])}
          className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong text-xs text-ink-3 hover:border-brand-400 hover:text-brand-700"
          style={{ width: mobile ? 84 : 72, height: mobile ? 84 : 72 }}
        >
          <Camera size={18} />
          Capture
        </button>
      )}
      {photos.length === 0 && readOnly && <span className="text-xs text-ink-3">No photos</span>}
    </div>
  );
}

const PHOTO_TINTS = ['#dbeafe', '#dcfce7', '#fef3c7', '#ede9fe', '#e0f2fe', '#fce7f3'];

export function PhotoTile({ name, onRemove, size = 72 }: { name: string; onRemove?: () => void; size?: number }) {
  const tint = PHOTO_TINTS[hashString(name) % PHOTO_TINTS.length];
  return (
    <div className="relative overflow-hidden rounded-lg border border-line" style={{ width: size, height: size, background: tint }} title={`${name} (simulated capture)`}>
      <svg viewBox="0 0 72 72" className="absolute inset-0 h-full w-full opacity-60" aria-hidden>
        <path d="M0 58 L20 38 L34 50 L48 32 L72 56 L72 72 L0 72 Z" fill="#94a3b8" opacity="0.5" />
        <circle cx="52" cy="18" r="7" fill="#f8fafc" opacity="0.9" />
      </svg>
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1 py-0.5 text-[8px] leading-tight text-white">{name}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} className="absolute top-0.5 right-0.5 rounded-full bg-black/50 p-0.5 text-white" aria-label="Remove photo">
          <X size={11} />
        </button>
      )}
    </div>
  );
}

/** Real canvas signature pad (pointer events); value is a PNG data URL. */
export function SignaturePad({ value, onChange, readOnly, height = 140 }: { value: string; onChange: (v: string) => void; readOnly?: boolean; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(Boolean(value));
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = height * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#101828';
    if (value && value.startsWith('data:')) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, c.offsetWidth, height);
      img.src = value;
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clear = () => {
    const c = ref.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
    onChange('');
  };
  return (
    <div>
      <div className="relative rounded-lg border border-line-strong bg-white">
        <canvas
          ref={ref}
          style={{ height, width: '100%', touchAction: 'none' }}
          className={cn('block rounded-lg', readOnly ? 'cursor-default' : 'cursor-crosshair')}
          onPointerDown={(e) => {
            if (readOnly) return;
            drawing.current = true;
            const ctx = ref.current!.getContext('2d')!;
            const p = pos(e);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const ctx = ref.current!.getContext('2d')!;
            const p = pos(e);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            if (!hasInk) setHasInk(true);
          }}
          onPointerUp={() => {
            if (!drawing.current) return;
            drawing.current = false;
            onChange(ref.current!.toDataURL('image/png'));
          }}
        />
        {!hasInk && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-ink-4">{readOnly ? 'Not signed' : 'Sign here'}</span>}
        <span className="pointer-events-none absolute right-3 bottom-6 left-3 border-b border-dashed border-slate-200" />
      </div>
      {!readOnly && hasInk && (
        <button type="button" onClick={clear} className="mt-1 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink">
          <Eraser size={12} /> Clear signature
        </button>
      )}
    </div>
  );
}

export function FieldTypeChip({ type }: { type: FieldDef['type'] }) {
  return <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-ink-3 uppercase">{type}</span>;
}

/** Checkbox list helper used in builders. */
export function CheckList({ options, value, onChange }: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {options.map((o) => (
        <Checkbox key={o} checked={value.includes(o)} onChange={(c) => onChange(c ? [...value, o] : value.filter((x) => x !== o))} label={o} />
      ))}
    </div>
  );
}
