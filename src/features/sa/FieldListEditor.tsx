import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Lock, Plus, Trash2 } from 'lucide-react';
import type { FieldDef, FieldType, VisibilityOperator } from '@/types';
import { cn, slugify } from '@/lib/utils';
import { FIELD_TYPES } from '@/lib/forms';
import { DynIcon } from '@/lib/icons';
import { Badge, Button, Checkbox, Field, IconButton, Input, NumberInput, Select } from '@/components/ui';

const OPERATORS: { value: VisibilityOperator; label: string }[] = [
  { value: 'eq', label: 'equals' },
  { value: 'neq', label: 'not equals' },
  { value: 'gt', label: 'greater than' },
  { value: 'lt', label: 'less than' },
  { value: 'in', label: 'is one of' },
  { value: 'filled', label: 'is filled' },
  { value: 'empty', label: 'is empty' },
];

const TYPE_OPTIONS = (Object.keys(FIELD_TYPES) as FieldType[]).map((t) => ({ value: t, label: `${FIELD_TYPES[t].label} · ${FIELD_TYPES[t].group}` }));

function uniqueKey(base: string, fields: FieldDef[]) {
  let k = slugify(base) || 'field';
  let i = 2;
  const keys = new Set(fields.map((f) => f.key));
  while (keys.has(k)) k = `${slugify(base) || 'field'}_${i++}`;
  return k;
}

/** Compact metadata field editor used for blueprint entities and forms. */
export function FieldListEditor({ fields, onChange, showListToggle, referenceEntities = [] }: { fields: FieldDef[]; onChange: (f: FieldDef[]) => void; showListToggle?: boolean; referenceEntities?: { key: string; label: string }[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [newType, setNewType] = useState<FieldType>('text');
  const update = (id: string, patch: Partial<FieldDef>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= fields.length) return;
    const next = [...fields];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const add = () => {
    const key = uniqueKey(`new_${newType}`, fields);
    const f: FieldDef = { id: `f_${key}_${Date.now().toString(36)}`, key, label: `New ${FIELD_TYPES[newType].label.toLowerCase()} field`, type: newType, required: false, ...(newType === 'dropdown' || newType === 'multiselect' ? { options: ['Option A', 'Option B'] } : {}), ...(newType === 'rating' ? { min: 1, max: 5 } : {}) };
    onChange([...fields, f]);
    setOpen(f.id);
  };

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg border border-line">
        {fields.length === 0 && <div className="px-3 py-6 text-center text-[13px] text-ink-3">No fields yet — add one below.</div>}
        {fields.map((f, i) => {
          const expanded = open === f.id;
          return (
            <div key={f.id} className="border-b border-line last:border-0">
              <div className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                <button type="button" onClick={() => setOpen(expanded ? null : f.id)} className="rounded p-0.5 text-ink-3 hover:bg-slate-100" aria-label={expanded ? 'Collapse field' : 'Expand field'}>
                  {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-100 text-ink-3" title={FIELD_TYPES[f.type].label}>
                  <DynIcon name={FIELD_TYPES[f.type].icon} size={13} />
                </span>
                <Input inputSize="sm" value={f.label} onChange={(e) => update(f.id, { label: e.target.value })} className="min-w-[140px] flex-1" aria-label="Field label" />
                <span className="hidden font-mono text-[11px] text-ink-4 md:inline">{f.key}</span>
                {f.system && (
                  <Badge tone="neutral" icon={<Lock size={10} />}>
                    core
                  </Badge>
                )}
                {f.visibleIf && <Badge tone="violet">conditional</Badge>}
                <Checkbox checked={f.required} onChange={(v) => update(f.id, { required: v })} label={<span className="text-xs">Required</span>} disabled={f.system} />
                {showListToggle && <Checkbox checked={Boolean(f.showInList)} onChange={(v) => update(f.id, { showInList: v })} label={<span className="text-xs">In list</span>} />}
                <div className="ml-auto flex items-center">
                  <IconButton icon={ArrowUp} label="Move up" size="xs" disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton icon={ArrowDown} label="Move down" size="xs" disabled={i === fields.length - 1} onClick={() => move(i, 1)} />
                  <IconButton icon={Trash2} label="Remove field" size="xs" variant="danger" disabled={f.system} onClick={() => onChange(fields.filter((x) => x.id !== f.id))} />
                </div>
              </div>
              {expanded && (
                <div className="grid grid-cols-1 gap-3 border-t border-line bg-slate-50/60 px-3 py-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Type">
                    <Select selectSize="sm" value={f.type} disabled={f.system} onChange={(v) => update(f.id, { type: v as FieldType })} options={TYPE_OPTIONS} />
                  </Field>
                  <Field label="Key" hint="Stable identifier in JSON schema">
                    <Input inputSize="sm" value={f.key} disabled={f.system} className="font-mono" onChange={(e) => update(f.id, { key: slugify(e.target.value) })} />
                  </Field>
                  <Field label="Help text">
                    <Input inputSize="sm" value={f.helpText ?? ''} onChange={(e) => update(f.id, { helpText: e.target.value || undefined })} />
                  </Field>
                  {(f.type === 'dropdown' || f.type === 'multiselect') && (
                    <Field label="Options" hint="Comma separated" className="sm:col-span-2 lg:col-span-3">
                      <Input inputSize="sm" value={(f.options ?? []).join(', ')} onChange={(e) => update(f.id, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                    </Field>
                  )}
                  {(f.type === 'number' || f.type === 'currency' || f.type === 'rating' || f.type === 'photo') && (
                    <>
                      <Field label={f.type === 'photo' ? 'Min photos' : 'Min'}>
                        <NumberInput value={f.min ?? null} onChange={(v) => update(f.id, { min: v ?? undefined })} />
                      </Field>
                      <Field label={f.type === 'photo' ? 'Max photos' : 'Max'}>
                        <NumberInput value={f.max ?? null} onChange={(v) => update(f.id, { max: v ?? undefined })} />
                      </Field>
                    </>
                  )}
                  {(f.type === 'text' || f.type === 'phone') && (
                    <Field label="Pattern (regex)">
                      <Input inputSize="sm" value={f.pattern ?? ''} className="font-mono" onChange={(e) => update(f.id, { pattern: e.target.value || undefined })} />
                    </Field>
                  )}
                  {f.type === 'reference' && (
                    <Field label="Referenced entity">
                      <Select selectSize="sm" value={f.referenceEntity ?? ''} onChange={(v) => update(f.id, { referenceEntity: v })} placeholder="Select…" options={referenceEntities.map((r) => ({ value: r.key, label: r.label }))} />
                    </Field>
                  )}
                  <div className="sm:col-span-2 lg:col-span-3">
                    <div className="mb-1 text-[13px] font-medium text-ink-2">Show this field only when</div>
                    <div className="flex flex-wrap gap-2">
                      <Select
                        selectSize="sm"
                        value={f.visibleIf?.fieldKey ?? ''}
                        onChange={(v) => update(f.id, { visibleIf: v ? { fieldKey: v, operator: f.visibleIf?.operator ?? 'eq', value: f.visibleIf?.value } : null })}
                        placeholder="Always visible"
                        options={fields.filter((x) => x.id !== f.id).map((x) => ({ value: x.key, label: x.label }))}
                        className="w-48"
                      />
                      {f.visibleIf && (
                        <>
                          <Select selectSize="sm" value={f.visibleIf.operator} onChange={(v) => update(f.id, { visibleIf: { ...f.visibleIf!, operator: v as VisibilityOperator } })} options={OPERATORS} className="w-36" />
                          {f.visibleIf.operator !== 'filled' && f.visibleIf.operator !== 'empty' && (
                            <Input
                              inputSize="sm"
                              value={Array.isArray(f.visibleIf.value) ? f.visibleIf.value.join(', ') : String(f.visibleIf.value ?? '')}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = f.visibleIf!.operator === 'in' ? raw.split(',').map((x) => x.trim()).filter(Boolean) : raw === 'true' ? true : raw === 'false' ? false : raw !== '' && !Number.isNaN(Number(raw)) && (f.visibleIf!.operator === 'gt' || f.visibleIf!.operator === 'lt') ? Number(raw) : raw;
                                update(f.id, { visibleIf: { ...f.visibleIf!, value: val } });
                              }}
                              placeholder="Value"
                              className="w-48"
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select selectSize="sm" value={newType} onChange={(v) => setNewType(v as FieldType)} options={TYPE_OPTIONS} className="w-56" />
        <Button size="sm" icon={Plus} onClick={add}>
          Add field
        </Button>
        <span className={cn('text-xs text-ink-3')}>{fields.length} fields</span>
      </div>
    </div>
  );
}
