/**
 * Shared field designer used by the Entity builder and the Form builder:
 * a draggable field palette, a drop/reorder canvas and a property panel.
 */
import { useState, type DragEvent } from 'react';
import { ArrowDown, ArrowUp, Copy, EyeOff, GripVertical, Lock, MousePointerClick, Plus, Trash2 } from 'lucide-react';
import type { FieldDef, FieldType, VisibilityOperator, VisibilityRule } from '@/types';
import { FIELD_TYPES } from '@/lib/forms';
import { DynIcon } from '@/lib/icons';
import { cn, uid } from '@/lib/utils';
import { Badge, Button, Checkbox, Field, IconButton, Input, NumberInput, Select, Switch, Textarea } from '@/components/ui';
import { describeRule, FIELD_DRAG_TYPE, FIELD_MOVE_TYPE, moveItem, newField, OPERATOR_LABEL, uniqueKey } from './fieldUtils';

const GROUPS = ['Basic', 'Choice', 'Media & evidence', 'Location', 'Advanced'] as const;

/* ---------------------------------------------------------------- palette */
export function FieldPalette({ onAdd, disabled, compact }: { onAdd: (type: FieldType) => void; disabled?: boolean; compact?: boolean }) {
  const chip = (t: FieldType) => (
    <button
      key={t}
      type="button"
      draggable={!disabled}
      disabled={disabled}
      onDragStart={(e) => {
        e.dataTransfer.setData(FIELD_DRAG_TYPE, t);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => onAdd(t)}
      title={`${FIELD_TYPES[t].description} — drag onto the canvas or click to add`}
      className="flex min-w-0 cursor-grab items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-xs font-medium text-ink-2 shadow-card hover:border-brand-300 hover:text-brand-700 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
    >
      <DynIcon name={FIELD_TYPES[t].icon} size={14} className="shrink-0 text-ink-3" />
      <span className="truncate">{FIELD_TYPES[t].label}</span>
    </button>
  );
  if (compact) {
    return <div className="flex flex-wrap gap-1.5">{(Object.keys(FIELD_TYPES) as FieldType[]).map(chip)}</div>;
  }
  return (
    <div className="space-y-3">
      {GROUPS.map((g) => {
        const types = (Object.keys(FIELD_TYPES) as FieldType[]).filter((t) => FIELD_TYPES[t].group === g);
        return (
          <div key={g}>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">{g}</div>
            <div className="grid grid-cols-2 gap-1.5">{types.map(chip)}</div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- canvas */
export interface FieldCanvasProps {
  fields: FieldDef[];
  onChange: (fields: FieldDef[]) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  readOnly?: boolean;
  /** Extra badges per field (e.g. "in list"). */
  renderBadges?: (f: FieldDef) => React.ReactNode;
  emptyHint?: string;
}

export function FieldCanvas({ fields, onChange, selectedId, onSelect, readOnly, renderBadges, emptyHint }: FieldCanvasProps) {
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const acceptDrag = (e: DragEvent) => !readOnly && (e.dataTransfer.types.includes(FIELD_DRAG_TYPE) || e.dataTransfer.types.includes(FIELD_MOVE_TYPE));

  const handleDrop = (e: DragEvent, index: number) => {
    e.preventDefault();
    setDropIndex(null);
    if (readOnly) return;
    const type = e.dataTransfer.getData(FIELD_DRAG_TYPE) as FieldType;
    const moveId = e.dataTransfer.getData(FIELD_MOVE_TYPE);
    if (type && FIELD_TYPES[type]) {
      const f = newField(type, fields);
      const next = fields.slice();
      next.splice(index, 0, f);
      onChange(next);
      onSelect(f.id);
    } else if (moveId) {
      const from = fields.findIndex((f) => f.id === moveId);
      if (from < 0) return;
      const to = from < index ? index - 1 : index;
      if (to !== from) onChange(moveItem(fields, from, to));
    }
  };

  const rowDragOver = (e: DragEvent<HTMLDivElement>, i: number) => {
    if (!acceptDrag(e)) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    setDropIndex(e.clientY < r.top + r.height / 2 ? i : i + 1);
  };

  if (fields.length === 0) {
    return (
      <div
        onDragOver={(e) => {
          if (acceptDrag(e)) {
            e.preventDefault();
            setDropIndex(0);
          }
        }}
        onDragLeave={() => setDropIndex(null)}
        onDrop={(e) => handleDrop(e, 0)}
        className={cn('flex min-h-48 flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center text-[13px] text-ink-3', dropIndex !== null ? 'border-brand-400 bg-brand-50' : 'border-line-strong')}
      >
        <MousePointerClick size={20} className="mb-2 text-ink-4" />
        {emptyHint ?? 'Drag a field type here, or click one in the palette.'}
      </div>
    );
  }

  return (
    <div
      className="space-y-0"
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropIndex(null);
      }}
    >
      {fields.map((f, i) => {
        const selected = f.id === selectedId;
        const rule = describeRule(f, fields);
        return (
          <div key={f.id} onDragOver={(e) => rowDragOver(e, i)} onDrop={(e) => handleDrop(e, dropIndex ?? i)} className="relative py-1">
            {dropIndex === i && <DropLine />}
            <div
              draggable={!readOnly}
              onDragStart={(e) => {
                e.dataTransfer.setData(FIELD_MOVE_TYPE, f.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={() => onSelect(selected ? null : f.id)}
              className={cn(
                'group flex cursor-pointer items-center gap-2 rounded-lg border bg-surface px-2 py-2 shadow-card transition-colors',
                selected ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line hover:border-line-strong',
              )}
            >
              <GripVertical size={15} className={cn('shrink-0 text-ink-4', !readOnly && 'cursor-grab')} aria-hidden />
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-ink-2">
                <DynIcon name={FIELD_TYPES[f.type].icon} size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-ink">{f.label}</span>
                  {f.required && <span className="text-xs font-semibold text-red-600" title="Mandatory">*</span>}
                  {f.system && (
                    <Badge tone="neutral" icon={<Lock size={10} />}>
                      Core
                    </Badge>
                  )}
                  {f.visibleIf && (
                    <Badge tone="violet" icon={<EyeOff size={10} />}>
                      Conditional
                    </Badge>
                  )}
                  {renderBadges?.(f)}
                </div>
                <div className="truncate text-xs text-ink-3">
                  <span className="font-mono">{f.key}</span> · {FIELD_TYPES[f.type].label}
                  {f.width === 'half' ? ' · half width' : ''}
                  {rule ? ` · ${rule}` : ''}
                </div>
              </div>
              {!readOnly && (
                <div className="flex shrink-0 items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
                  <IconButton icon={ArrowUp} label="Move up" size="xs" disabled={i === 0} onClick={() => onChange(moveItem(fields, i, i - 1))} />
                  <IconButton icon={ArrowDown} label="Move down" size="xs" disabled={i === fields.length - 1} onClick={() => onChange(moveItem(fields, i, i + 1))} />
                  {!f.system && (
                    <IconButton
                      icon={Copy}
                      label="Duplicate field"
                      size="xs"
                      onClick={() => {
                        const copy: FieldDef = { ...structuredClone(f), id: uid('fld'), key: uniqueKey(f.key, fields.map((x) => x.key)), label: `${f.label} (copy)`, system: false };
                        const next = fields.slice();
                        next.splice(i + 1, 0, copy);
                        onChange(next);
                        onSelect(copy.id);
                      }}
                    />
                  )}
                  {!f.system && (
                    <IconButton
                      icon={Trash2}
                      label="Remove field"
                      size="xs"
                      variant="danger"
                      onClick={() => {
                        onChange(fields.filter((x) => x.id !== f.id).map((x) => (x.visibleIf?.fieldKey === f.key ? { ...x, visibleIf: null } : x)));
                        if (selected) onSelect(null);
                      }}
                    />
                  )}
                </div>
              )}
            </div>
            {dropIndex === fields.length && i === fields.length - 1 && <DropLine bottom />}
          </div>
        );
      })}
      {!readOnly && (
        <div
          onDragOver={(e) => {
            if (acceptDrag(e)) {
              e.preventDefault();
              setDropIndex(fields.length);
            }
          }}
          onDrop={(e) => handleDrop(e, fields.length)}
          className={cn('mt-1 flex h-12 items-center justify-center rounded-lg border border-dashed text-xs text-ink-4', dropIndex === fields.length ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-line-strong')}
        >
          <Plus size={13} className="mr-1" /> Drop here to add at the end
        </div>
      )}
    </div>
  );
}

function DropLine({ bottom }: { bottom?: boolean }) {
  return <div className={cn('pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded bg-brand-600', bottom ? '-bottom-px' : '-top-px')} />;
}

/* ---------------------------------------------------------------- properties */
export interface FieldPropertiesProps {
  field: FieldDef;
  fields: FieldDef[];
  onChange: (patch: Partial<FieldDef>) => void;
  onDelete?: () => void;
  readOnly?: boolean;
  /** Entity keys selectable for reference fields. */
  entityOptions?: { value: string; label: string }[];
  /** Entity builder shows list/unique options; form builder hides them. */
  mode: 'entity' | 'form';
}

const OPERATORS: VisibilityOperator[] = ['eq', 'neq', 'gt', 'lt', 'in', 'filled', 'empty'];

export function FieldProperties({ field: f, fields, onChange, onDelete, readOnly, entityOptions = [], mode }: FieldPropertiesProps) {
  const locked = readOnly || f.system;
  const hasOptions = f.type === 'dropdown' || f.type === 'multiselect';
  const numeric = f.type === 'number' || f.type === 'currency' || f.type === 'rating';
  const textual = f.type === 'text' || f.type === 'phone';
  const index = fields.findIndex((x) => x.id === f.id);
  // A field can only depend on fields placed above it (keeps evaluation order simple on mobile).
  const sources = fields.slice(0, index).filter((x) => !['photo', 'signature', 'geo', 'qr'].includes(x.type));
  const otherKeys = fields.filter((x) => x.id !== f.id).map((x) => x.key);
  const keyClash = otherKeys.includes(f.key);
  const keyInvalid = !f.system && !/^[a-z][a-z0-9_]*$/.test(f.key);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
          <DynIcon name={FIELD_TYPES[f.type].icon} size={16} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{f.label || 'Untitled field'}</div>
          <div className="text-xs text-ink-3">{FIELD_TYPES[f.type].description}</div>
        </div>
      </div>
      {f.system && (
        <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs text-ink-2">
          <Lock size={13} className="mt-0.5 shrink-0" /> Core system field — key, type and validation are locked because platform modules depend on it. Help text, width and list visibility can be changed.
        </div>
      )}

      <Field label="Label" required>
        <Input value={f.label} disabled={locked} onChange={(e) => onChange({ label: e.target.value })} />
      </Field>
      <Field label="Key" hint="Stored in JSONB data and used in rules & APIs. Lowercase, digits, underscore." error={keyClash ? 'Key already used in this definition' : keyInvalid ? 'Use lowercase letters, digits and _' : null}>
        <Input value={f.key} disabled={locked} className="font-mono" onChange={(e) => onChange({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} invalid={keyClash || keyInvalid} />
      </Field>
      <Field label="Field type">
        <Select
          value={f.type}
          disabled={locked}
          onChange={(v) => {
            const t = v as FieldType;
            const patch: Partial<FieldDef> = { type: t };
            if ((t === 'dropdown' || t === 'multiselect') && !f.options?.length) patch.options = ['Option 1', 'Option 2'];
            if (t === 'reference' && !f.referenceEntity) patch.referenceEntity = 'customer';
            onChange(patch);
          }}
          options={(Object.keys(FIELD_TYPES) as FieldType[]).map((t) => ({ value: t, label: `${FIELD_TYPES[t].label} — ${FIELD_TYPES[t].group}` }))}
        />
      </Field>

      <Switch checked={f.required} disabled={locked} onChange={(v) => onChange({ required: v })} label="Mandatory" description={f.visibleIf ? 'Only enforced while the field is visible' : 'User cannot submit without a value'} />

      <div className="grid grid-cols-2 gap-3">
        <Field label="Width">
          <Select value={f.width ?? 'full'} disabled={readOnly} onChange={(v) => onChange({ width: v as FieldDef['width'] })} options={[{ value: 'full', label: 'Full row' }, { value: 'half', label: 'Half row' }]} />
        </Field>
        {!['photo', 'signature', 'geo', 'checkbox', 'rating', 'multiselect'].includes(f.type) && (
          <Field label="Placeholder">
            <Input value={f.placeholder ?? ''} disabled={readOnly} onChange={(e) => onChange({ placeholder: e.target.value || undefined })} />
          </Field>
        )}
      </div>
      <Field label="Help text">
        <Input value={f.helpText ?? ''} disabled={readOnly} onChange={(e) => onChange({ helpText: e.target.value || undefined })} placeholder="Shown under the field" />
      </Field>

      {hasOptions && (
        <Field label="Options" hint="One option per line">
          <Textarea
            rows={4}
            disabled={locked}
            value={(f.options ?? []).join('\n')}
            onChange={(e) => onChange({ options: e.target.value.split('\n').map((s) => s.trimStart()).filter((s, i, arr) => s !== '' || i === arr.length - 1) })}
          />
        </Field>
      )}

      {(numeric || f.type === 'photo') && (
        <div className="grid grid-cols-2 gap-3">
          {f.type !== 'photo' && (
            <Field label="Minimum">
              <NumberInput value={f.min ?? null} disabled={locked} onChange={(v) => onChange({ min: v ?? undefined })} />
            </Field>
          )}
          <Field label={f.type === 'photo' ? 'Max photos' : f.type === 'rating' ? 'Stars' : 'Maximum'}>
            <NumberInput value={f.max ?? null} disabled={locked} min={f.type === 'photo' || f.type === 'rating' ? 1 : undefined} onChange={(v) => onChange({ max: v ?? undefined })} />
          </Field>
        </div>
      )}

      {textual && (
        <Field label="Validation pattern (regex)" hint={f.type === 'phone' ? 'Default: Indian 10-digit mobile' : 'Optional, e.g. ^[A-Z]{3}\\d{4}$'}>
          <Input value={f.pattern ?? ''} disabled={locked} className="font-mono" onChange={(e) => onChange({ pattern: e.target.value || undefined })} />
        </Field>
      )}

      {f.type === 'reference' && (
        <Field label="References entity">
          <Select value={f.referenceEntity ?? ''} disabled={locked} onChange={(v) => onChange({ referenceEntity: v })} options={entityOptions} placeholder="Select entity…" />
        </Field>
      )}

      {!['photo', 'signature', 'geo', 'qr', 'reference', 'multiselect'].includes(f.type) && (
        <Field label="Default value">
          {f.type === 'checkbox' ? (
            <Select value={f.defaultValue === undefined ? '' : String(f.defaultValue)} disabled={readOnly} onChange={(v) => onChange({ defaultValue: v === '' ? undefined : v === 'true' })} options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} placeholder="None" />
          ) : hasOptions ? (
            <Select value={String(f.defaultValue ?? '')} disabled={readOnly} onChange={(v) => onChange({ defaultValue: v || undefined })} options={f.options ?? []} placeholder="None" />
          ) : (
            <Input
              value={f.defaultValue === undefined ? '' : String(f.defaultValue)}
              disabled={readOnly}
              type={numeric ? 'number' : f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text'}
              onChange={(e) => onChange({ defaultValue: e.target.value === '' ? undefined : numeric ? Number(e.target.value) : e.target.value })}
            />
          )}
        </Field>
      )}

      {mode === 'entity' && (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <Checkbox checked={!!f.showInList} disabled={readOnly} onChange={(v) => onChange({ showInList: v })} label="Show as a list column" description="Used by record lists and exports" />
          <Checkbox checked={!!f.unique} disabled={locked} onChange={(v) => onChange({ unique: v })} label="Unique value" description="Duplicate values are rejected on save" />
        </div>
      )}

      <VisibilityEditor field={f} sources={sources} readOnly={locked} onChange={(rule) => onChange({ visibleIf: rule })} />

      {onDelete && !f.system && !readOnly && (
        <Button variant="ghost" size="sm" icon={Trash2} className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={onDelete}>
          Remove field
        </Button>
      )}
    </div>
  );
}

function VisibilityEditor({ field, sources, readOnly, onChange }: { field: FieldDef; sources: FieldDef[]; readOnly?: boolean; onChange: (r: VisibilityRule | null) => void }) {
  const rule = field.visibleIf ?? null;
  const src = sources.find((s) => s.key === rule?.fieldKey);
  const needsValue = rule && rule.operator !== 'filled' && rule.operator !== 'empty';
  return (
    <div className="rounded-lg border border-line p-3">
      <Switch
        checked={!!rule}
        disabled={readOnly || (sources.length === 0 && !rule)}
        onChange={(on) => onChange(on ? { fieldKey: sources[sources.length - 1]?.key ?? '', operator: 'filled' } : null)}
        label="Conditional visibility"
        description={sources.length === 0 && !rule ? 'Add a field above this one to use it as a condition' : 'Show this field only when a rule matches'}
      />
      {rule && (
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-ink-3">Show when</div>
          <Select
            selectSize="sm"
            disabled={readOnly}
            value={rule.fieldKey}
            onChange={(v) => {
              const s = sources.find((x) => x.key === v);
              onChange({ fieldKey: v, operator: s?.type === 'checkbox' ? 'eq' : rule.operator, value: s?.type === 'checkbox' ? true : undefined });
            }}
            options={sources.map((s) => ({ value: s.key, label: s.label }))}
            placeholder="Choose field…"
          />
          <Select
            selectSize="sm"
            disabled={readOnly}
            value={rule.operator}
            onChange={(v) => onChange({ ...rule, operator: v as VisibilityOperator, value: v === 'in' ? (src?.options?.slice(0, 1) ?? []) : v === 'filled' || v === 'empty' ? undefined : rule.value })}
            options={OPERATORS.filter((o) => (src && ['number', 'currency', 'rating'].includes(src.type)) || (o !== 'gt' && o !== 'lt')).map((o) => ({ value: o, label: OPERATOR_LABEL[o] }))}
          />
          {needsValue && src?.type === 'checkbox' && (
            <Select selectSize="sm" disabled={readOnly} value={String(rule.value ?? true)} onChange={(v) => onChange({ ...rule, value: v === 'true' })} options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} />
          )}
          {needsValue && src && src.type !== 'checkbox' && rule.operator === 'in' && src.options?.length ? (
            <div className="flex flex-wrap gap-1.5">
              {src.options.map((o) => {
                const arr = Array.isArray(rule.value) ? (rule.value as string[]) : [];
                const on = arr.includes(o);
                return (
                  <button
                    key={o}
                    type="button"
                    disabled={readOnly}
                    onClick={() => onChange({ ...rule, value: on ? arr.filter((x) => x !== o) : [...arr, o] })}
                    className={cn('rounded-full border px-2 py-0.5 text-xs', on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}
                  >
                    {o}
                  </button>
                );
              })}
            </div>
          ) : needsValue && src && src.type !== 'checkbox' && src.options?.length ? (
            <Select selectSize="sm" disabled={readOnly} value={String(rule.value ?? '')} onChange={(v) => onChange({ ...rule, value: v })} options={src.options} placeholder="Value…" />
          ) : needsValue && src && src.type !== 'checkbox' ? (
            <Input
              inputSize="sm"
              disabled={readOnly}
              type={['number', 'currency', 'rating'].includes(src.type) ? 'number' : 'text'}
              value={Array.isArray(rule.value) ? rule.value.join(', ') : String(rule.value ?? '')}
              onChange={(e) => onChange({ ...rule, value: ['number', 'currency', 'rating'].includes(src.type) && e.target.value !== '' ? Number(e.target.value) : e.target.value })}
              placeholder={rule.operator === 'in' ? 'Comma-separated values' : 'Value'}
            />
          ) : null}
          {!src && <p className="text-xs text-amber-700">The source field is missing or below this field — pick another.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- misc */
export function JsonBlock({ value, className }: { value: unknown; className?: string }) {
  return <pre className={cn('max-h-[520px] overflow-auto rounded-lg border border-line bg-slate-50 p-3 font-mono text-[11.5px] leading-5 text-ink-2', className)}>{JSON.stringify(value, null, 2)}</pre>;
}

/** Simple phone frame for mobile previews inside builders. */
export function PhoneFrame({ children, title, brand }: { children: React.ReactNode; title?: string; brand?: string }) {
  return (
    <div className="mx-auto w-full max-w-[360px] rounded-[2rem] border-[6px] border-slate-800 bg-slate-800 shadow-pop">
      <div className="overflow-hidden rounded-[1.6rem] bg-canvas">
        <div className="flex items-center justify-between bg-slate-800 px-5 pt-1 pb-1.5 text-[10px] text-white/80">
          <span>9:41</span>
          <span className="h-3.5 w-16 rounded-full bg-slate-900" />
          <span>5G ▮▮▮</span>
        </div>
        {title && (
          <div className="px-4 py-3 text-sm font-semibold text-white" style={{ background: brand ?? 'var(--brand)' }}>
            {title}
          </div>
        )}
        <div className="max-h-[560px] min-h-[420px] overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}
