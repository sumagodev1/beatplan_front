/**
 * Form schema designer (PHASE6_CONTRACT §3, §7) shared by the form builder, the entity builder and custom fields:
 * palette → canvas → inspector with dnd-kit (drag a field type onto the canvas, drag to reorder; every drag has a
 * keyboard / button alternative), conditions (visual JSONLogic builder + raw JSON), form rules, engine schema issues
 * on the field they belong to, and a live preview (web and phone frame) rendered by the same engine.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent, type DragStartEvent, type ScreenReaderInstructions, type UniqueIdentifier } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlignLeft, ArrowDown, ArrowUp, Calculator, Calendar, CalendarClock, CheckSquare, CircleDot, Clock, Copy, FileUp, Hash, Heading, Image, IndianRupee, Link2, List, ListChecks, MapPin, Monitor, PenLine, Plus, QrCode, Repeat, Smartphone, Star, Trash2, Type, GripVertical, AlertTriangle, Percent, Eye,
  type LucideIcon,
} from 'lucide-react';
import { getLocale, t, type MessageKey } from '@/i18n';
import { getOrgTimeZone, orgInstantToInput } from '@/lib/time';
import { Badge, Button, Callout, Card, Checkbox, Field as FieldBox, IconButton, Input, Segmented, Select, Switch, Tabs } from '@/components/ui';
import { cn } from '@/lib/utils';
import { checkSchema, labelIn, type Field, type FieldOption, type FieldType, type FormRule, type FormSchema, type Labels, type Logic, type SchemaIssue } from './engine';
import { ConditionEditor, contextSummary, contextVars, CTX_ROLES_SOURCE, describeCondition, varKind, type ConditionOptionLoader, type ConditionVar } from './ConditionEditor';
import { FormulaEditor } from './FormulaEditor';
import { keyFromLabel } from './keys';
import { DateTimeInput, FormRenderer, type OptionLoader, type Values } from './FormRenderer';
import { unfinishedText } from './unfinished';

const KEY_RE = /^[a-z][a-zA-Z0-9_]{0,63}$/;
export const PALETTE: { type: FieldType; icon: LucideIcon }[] = [
  { type: 'text', icon: Type },
  { type: 'longtext', icon: AlignLeft },
  { type: 'number', icon: Hash },
  { type: 'decimal', icon: Percent },
  { type: 'currency', icon: IndianRupee },
  { type: 'date', icon: Calendar },
  { type: 'time', icon: Clock },
  { type: 'datetime', icon: CalendarClock },
  { type: 'dropdown', icon: List },
  { type: 'radio', icon: CircleDot },
  { type: 'multiselect', icon: ListChecks },
  { type: 'checkbox', icon: CheckSquare },
  { type: 'rating', icon: Star },
  { type: 'photo', icon: Image },
  { type: 'file', icon: FileUp },
  { type: 'signature', icon: PenLine },
  { type: 'qr', icon: QrCode },
  { type: 'geo', icon: MapPin },
  { type: 'lookup', icon: Link2 },
  { type: 'calculated', icon: Calculator },
  { type: 'repeat', icon: Repeat },
  { type: 'section', icon: Heading },
];
const iconOf = (type: string) => PALETTE.find((p) => p.type === type)?.icon ?? Type;
export const typeName = (type: string) => t(`fd.type.${type}` as MessageKey);
const L = (l: Labels | undefined, fb = '') => labelIn(l, getLocale(), fb);

export interface DesignerSources {
  masters: { key: string; label: string }[];
  entities: { key: string; label: string }[];
}

/** A new field of a type with a unique key and sensible defaults. */
export function newField(type: FieldType, taken: Set<string>): Field {
  let n = 1;
  while (taken.has(`${type}${n}`)) n++;
  const f: Field = { key: `${type}${n}`, type, labels: { en: `${typeName(type)} ${n}` } };
  if (['dropdown', 'radio', 'multiselect'].includes(type)) f.options = [{ value: 'OPTION_1', labels: { en: t('fd.option', { n: 1 }) } }, { value: 'OPTION_2', labels: { en: t('fd.option', { n: 2 }) } }];
  if (type === 'repeat') f.fields = [{ key: 'item', type: 'text', labels: { en: typeName('text') } }];
  if (type === 'calculated') f.expression = { '+': [0, 0] };
  if (type === 'rating') f.max = 5;
  if (type === 'lookup') f.lookup = { master: '' };
  return f;
}

type Sel = { i: number; j?: number } | null;
const keysOf = (fields: Field[]) => new Set(fields.flatMap((f) => [f.key, ...(f.fields ?? []).map((c) => c.key)]));

/** Engine issue path (`fields.3.options.1`, `fields.2.fields.0.key`) → field position. */
function issuePos(path: string): { i: number; j?: number } | null {
  const m = /^fields\.(\d+)(?:\.fields\.(\d+))?/.exec(path);
  return m ? { i: Number(m[1]), j: m[2] === undefined ? undefined : Number(m[2]) } : null;
}

/** Label of the field an engine path points to (`fields.3…`, `definition.schema.fields.2.fields.0…`), or null. */
export function schemaPathLabel(schema: FormSchema | null | undefined, path: string): string | null {
  const m = /(?:^|\.)fields\.(\d+)(?:\.fields\.(\d+))?/.exec(path);
  if (!m || !schema) return null;
  const f = schema.fields[Number(m[1])];
  if (!f) return null;
  const c = m[2] === undefined ? undefined : f.fields?.[Number(m[2])];
  return c ? `${L(f.labels, f.key)} › ${L(c.labels, c.key)}` : L(f.labels, f.key);
}

/** Every `{var}` reference to `from` (also `$parent.from`, `from.x`), sections and rule targets follow a renamed key. */
export function renameKey(schema: FormSchema, from: string, to: string): FormSchema {
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const o = n as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.var === 'string') {
      const v = o.var;
      const fix = (p: string) => (p === from ? to : p.startsWith(`${from}.`) ? `${to}${p.slice(from.length)}` : p);
      return { var: v.startsWith('$parent.') ? `$parent.${fix(v.slice(8))}` : fix(v) };
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
  };
  const fixField = (f: Field): Field => ({
    ...f,
    ...(f.visibleIf !== undefined ? { visibleIf: walk(f.visibleIf) } : {}),
    ...(f.requiredIf !== undefined ? { requiredIf: walk(f.requiredIf) } : {}),
    ...(f.readOnlyIf !== undefined ? { readOnlyIf: walk(f.readOnlyIf) } : {}),
    ...(f.expression !== undefined ? { expression: walk(f.expression) } : {}),
    ...(f.section === from ? { section: to } : {}),
    ...(f.fields ? { fields: f.fields.map(fixField) } : {}),
  });
  return {
    ...schema,
    fields: schema.fields.map(fixField),
    ...(schema.rules ? { rules: schema.rules.map((r) => ({ ...r, condition: walk(r.condition), ...(r.fields ? { fields: r.fields.map((k) => (k === from ? to : k)) } : {}) })) } : {}),
  };
}

/** A key the designer made itself (`text3`, `dropdown1`): it follows the English label until published. */
const isGeneratedKey = (f: Field) => new RegExp(`^${f.type}\\d+$`).test(f.key);

export function issueText(i: SchemaIssue): string {
  const reason = typeof i.params?.reason === 'string' ? `fd.issue.${i.code}.${i.params.reason}` : null;
  const k = (reason && t(reason as MessageKey) !== reason ? reason : `fd.issue.${i.code}`) as MessageKey;
  const params = Object.fromEntries(Object.entries(i.params ?? {}).map(([a, b]) => [a, String(b)]));
  return t(k) === k ? i.code : t(k, params);
}

/**
 * `lockedKeys`: keys of fields that are already published — they never change by themselves (answers are stored
 * under them). Other keys follow the English label until someone edits the key by hand.
 */
export function SchemaDesigner({ value, onChange, readOnly, sources, loadOptions, lockedKeys, onKeyRename, testId = 'designer' }: { value: FormSchema; onChange: (s: FormSchema) => void; readOnly?: boolean; sources: DesignerSources; loadOptions?: OptionLoader; lockedKeys?: ReadonlySet<string>; onKeyRename?: (from: string, to: string) => void; testId?: string }) {
  const [sel, setSel] = useState<Sel>(value.fields.length ? { i: 0 } : null);
  const [tab, setTab] = useState<'design' | 'rules' | 'preview'>('design');
  const uids = useRef<string[]>([]);
  const counter = useRef(0);
  // stable ids for the sortable list (keys change while typing)
  if (uids.current.length !== value.fields.length) uids.current = value.fields.map((_, i) => uids.current[i] ?? `u${counter.current++}`);
  const issues = useMemo(() => checkSchema(value), [value]);
  const issuesAt = (i: number, j?: number) => issues.filter((x) => {
    const p = issuePos(x.path);
    return p && p.i === i && p.j === j;
  });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const [dragType, setDragType] = useState<FieldType | null>(null);
  /** Field keys someone typed by hand: they no longer follow the label. */
  const manualKeys = useRef(new Set<string>());
  const condLoader: ConditionOptionLoader | undefined = useMemo(() => (loadOptions ? (src: string) => loadOptions(src).then((rows) => rows.map((r) => ({ value: r.value, label: r.label }))) : undefined), [loadOptions]);
  // Screen-reader announcements of drag and drop, in the user's language and with field labels (not internal ids).
  const dragName = (id: UniqueIdentifier) => {
    const s = String(id);
    if (s.startsWith('palette:')) return t('fd.dnd.newField', { type: typeName(s.slice(8)) });
    const i = uids.current.indexOf(s);
    return i >= 0 ? L(value.fields[i].labels, value.fields[i].key) : t('fd.canvas');
  };
  const overText = (id: UniqueIdentifier | undefined) => {
    if (id === undefined) return null;
    const i = uids.current.indexOf(String(id));
    return i >= 0 ? t('fd.dnd.position', { n: i + 1, count: value.fields.length }) : t('fd.dnd.endOfForm');
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('fd.dnd.picked', { name: dragName(active.id) }),
    onDragOver: ({ active, over }) => (over ? t('fd.dnd.over', { name: dragName(active.id), where: overText(over.id) ?? '' }) : t('fd.dnd.outside', { name: dragName(active.id) })),
    onDragEnd: ({ active, over }) => (over ? t('fd.dnd.dropped', { name: dragName(active.id), where: overText(over.id) ?? '' }) : t('fd.dnd.cancelled', { name: dragName(active.id) })),
    onDragCancel: ({ active }) => t('fd.dnd.cancelled', { name: dragName(active.id) }),
  };
  const instructions: ScreenReaderInstructions = { draggable: t('fd.dnd.instructions') };

  const setFields = (fields: Field[], ids?: string[]) => {
    if (ids) uids.current = ids;
    onChange({ ...value, fields });
  };
  const add = (type: FieldType, at?: number) => {
    const f = newField(type, keysOf(value.fields));
    const pos = at ?? (sel ? sel.i + 1 : value.fields.length);
    const fields = [...value.fields];
    fields.splice(pos, 0, f);
    const ids = [...uids.current];
    ids.splice(pos, 0, `u${counter.current++}`);
    setFields(fields, ids);
    setSel({ i: pos });
  };
  const update = (s: NonNullable<Sel>, patch: Partial<Field> | null) => {
    const cur = s.j === undefined ? value.fields[s.i] : value.fields[s.i]?.fields?.[s.j];
    if (!cur || !patch) return;
    const p = { ...patch };
    const taken = keysOf(value.fields);
    taken.delete(cur.key);
    // The key follows the English label while it is unpublished and not edited by hand.
    if (p.key === undefined && p.labels && p.labels.en !== cur.labels?.en && !lockedKeys?.has(cur.key) && !manualKeys.current.has(cur.key) && (isGeneratedKey(cur) || cur.key === keyFromLabel(cur.labels?.en ?? ''))) {
      let k = keyFromLabel(p.labels.en ?? '');
      if (k) {
        const stem = k;
        for (let n = 2; taken.has(k); n++) k = `${stem}_${n}`.slice(0, 64);
        p.key = k;
      }
    } else if (p.key !== undefined && p.key !== cur.key) manualKeys.current.add(p.key);
    const fields = value.fields.map((f, i) => {
      if (i !== s.i) return f;
      if (s.j === undefined) return clean({ ...f, ...p });
      return { ...f, fields: (f.fields ?? []).map((c, j) => (j === s.j ? clean({ ...c, ...p }) : c)) };
    });
    const next = { ...value, fields };
    // references (conditions, formulas, sections, rules) follow a renamed key, unless another field has it
    const renamed = Boolean(p.key && p.key !== cur.key && KEY_RE.test(p.key) && !taken.has(p.key));
    onChange(renamed ? renameKey(next, cur.key, p.key!) : next);
    // settings outside the schema that name the key (entity title / search / list columns) follow too
    if (renamed && s.j === undefined) onKeyRename?.(cur.key, p.key!);
  };
  const remove = (s: NonNullable<Sel>) => {
    if (s.j !== undefined) {
      setFields(value.fields.map((f, i) => (i === s.i ? { ...f, fields: (f.fields ?? []).filter((_, j) => j !== s.j) } : f)));
      setSel({ i: s.i });
      return;
    }
    setFields(value.fields.filter((_, i) => i !== s.i), uids.current.filter((_, i) => i !== s.i));
    setSel(value.fields.length > 1 ? { i: Math.max(0, s.i - 1) } : null);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.fields.length) return;
    setFields(arrayMove(value.fields, from, to), arrayMove(uids.current, from, to));
    setSel({ i: to });
  };
  const duplicate = (i: number) => {
    const src = value.fields[i];
    const copy = newField(src.type, keysOf(value.fields));
    const f = { ...structuredClone(src), key: copy.key };
    const fields = [...value.fields];
    fields.splice(i + 1, 0, f);
    const ids = [...uids.current];
    ids.splice(i + 1, 0, `u${counter.current++}`);
    setFields(fields, ids);
    setSel({ i: i + 1 });
  };
  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    setDragType(id.startsWith('palette:') ? (id.slice(8) as FieldType) : null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDragType(null);
    const id = String(e.active.id);
    if (!e.over) return;
    const overIdx = uids.current.indexOf(String(e.over.id));
    if (id.startsWith('palette:')) return add(id.slice(8) as FieldType, overIdx >= 0 ? overIdx : value.fields.length);
    const from = uids.current.indexOf(id);
    if (from >= 0 && overIdx >= 0 && from !== overIdx) move(from, overIdx);
  };
  const selected = sel ? (sel.j === undefined ? value.fields[sel.i] : value.fields[sel.i]?.fields?.[sel.j]) : undefined;

  return (
    <div data-testid={testId}>
      <Tabs
        value={tab}
        onChange={(k) => setTab(k)}
        items={[
          { key: 'design', label: t('fd.tab.design') },
          { key: 'rules', label: t('fd.tab.rules'), count: value.rules?.length ?? 0 },
          { key: 'preview', label: t('fd.tab.preview') },
        ]}
      />
      {issues.length > 0 && tab !== 'preview' && (
        <Callout tone="warning" className="mt-3" title={t('fd.issues', { n: issues.length })}>
          <ul className="list-disc pl-4 text-xs" data-testid={`${testId}-issues`}>
            {issues.slice(0, 8).map((x, k) => {
              const pos = issuePos(x.path);
              const name = schemaPathLabel(value, x.path);
              return (
                <li key={k} title={x.path || undefined}>
                  {pos && name ? (
                    <button type="button" className="font-medium text-brand-700 underline-offset-2 hover:underline" onClick={() => { setTab('design'); setSel(pos); }} data-testid={`${testId}-issue-link-${k}`}>
                      {name}
                    </button>
                  ) : (
                    <span className="font-medium">{x.path.startsWith('rules') ? t('fd.tab.rules') : t('fd.wholeForm')}</span>
                  )}
                  : {issueText(x)}
                </li>
              );
            })}
          </ul>
        </Callout>
      )}
      {tab === 'design' && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd} accessibility={{ announcements, screenReaderInstructions: instructions }}>
          <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[180px_minmax(0,1fr)_360px]">
            {!readOnly && (
              <Card className="md:col-span-2 2xl:col-span-1 2xl:self-start" padded={false}>
                <h3 className="border-b border-line px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-3">{t('fd.palette')}</h3>
                <ul className="flex flex-wrap gap-1 p-2 2xl:flex-col" aria-label={t('fd.palette')} data-testid={`${testId}-palette`}>
                  {PALETTE.map((p) => (
                    <PaletteItem key={p.type} type={p.type} icon={p.icon} onAdd={() => add(p.type)} />
                  ))}
                </ul>
                <p className="px-3 pb-2 text-[11px] text-ink-3">{t('fd.paletteHint')}</p>
              </Card>
            )}
            <Canvas
              ids={uids.current}
              fields={value.fields}
              schema={value}
              sel={sel}
              setSel={setSel}
              readOnly={readOnly}
              issuesAt={issuesAt}
              onMove={move}
              onRemove={remove}
              onDuplicate={duplicate}
              onAddChild={(i, type) => {
                const f = value.fields[i];
                const c = newField(type, keysOf(value.fields));
                setFields(value.fields.map((x, k) => (k === i ? { ...x, fields: [...(f.fields ?? []), c] } : x)));
                setSel({ i, j: (f.fields ?? []).length });
              }}
              onMoveChild={(i, j, to) => {
                const kids = value.fields[i].fields ?? [];
                if (to < 0 || to >= kids.length) return;
                setFields(value.fields.map((x, k) => (k === i ? { ...x, fields: arrayMove(kids, j, to) } : x)));
                setSel({ i, j: to });
              }}
              testId={testId}
            />
            <Card className="min-w-0 md:sticky md:top-4 md:max-h-[calc(100vh-2rem)] md:self-start md:overflow-y-auto" data-testid={`${testId}-inspector`}>
              {selected && sel ? (
                <Inspector key={`${sel.i}-${sel.j ?? ''}-${uids.current[sel.i]}`} f={selected} sel={sel} schema={value} readOnly={readOnly} sources={sources} issues={issuesAt(sel.i, sel.j)} onPatch={(p) => update(sel, p)} keyLocked={Boolean(lockedKeys?.has(selected.key))} loadOptions={condLoader} testId={testId} />
              ) : (
                <p className="text-sm text-ink-3">{value.fields.length ? t('fd.pickField') : t('fd.empty')}</p>
              )}
            </Card>
          </div>
          <DragOverlay>{dragType ? <div className="rounded-md border border-brand-300 bg-surface px-3 py-2 text-sm shadow-lg">{typeName(dragType)}</div> : null}</DragOverlay>
        </DndContext>
      )}
      {tab === 'rules' && <RulesEditor schema={value} readOnly={readOnly} loadOptions={condLoader} onChange={(rules) => onChange({ ...value, rules: rules.length ? rules : undefined })} testId={testId} />}
      {tab === 'preview' && <Preview schema={value} loadOptions={loadOptions} testId={testId} />}
    </div>
  );
}

/** Drops undefined / empty optional properties so the saved schema stays minimal. */
function clean(f: Field): Field {
  const out = { ...f } as Record<string, unknown>;
  for (const [k, v] of Object.entries(out)) if (v === undefined || v === '' || (v === false && ['required', 'readOnly', 'hidden', 'unique'].includes(k))) delete out[k];
  return out as Field;
}

function PaletteItem({ type, icon: Icon, onAdd }: { type: FieldType; icon: LucideIcon; onAdd: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `palette:${type}` });
  return (
    <li>
      <div className={cn('flex items-center rounded-md border border-line bg-surface text-[13px]', isDragging && 'opacity-50')}>
        <span ref={setNodeRef} {...attributes} {...listeners} className="cursor-grab touch-none p-1.5 text-ink-3" aria-label={t('fd.dragType', { type: typeName(type) })} role="button" tabIndex={0}>
          <GripVertical className="h-3.5 w-3.5" aria-hidden />
        </span>
        <button type="button" onClick={onAdd} className="flex flex-1 items-center gap-1.5 py-1.5 pr-2 text-left hover:text-brand-700" data-testid={`palette-${type}`}>
          <Icon className="h-4 w-4 text-ink-3" aria-hidden />
          <span>{typeName(type)}</span>
          <span className="sr-only">{t('fd.addType')}</span>
        </button>
      </div>
    </li>
  );
}

function Canvas({ ids, fields, schema, sel, setSel, readOnly, issuesAt, onMove, onRemove, onDuplicate, onAddChild, onMoveChild, testId }: {
  ids: string[];
  fields: Field[];
  schema: FormSchema;
  sel: Sel;
  setSel: (s: Sel) => void;
  readOnly?: boolean;
  issuesAt: (i: number, j?: number) => SchemaIssue[];
  onMove: (from: number, to: number) => void;
  onRemove: (s: NonNullable<Sel>) => void;
  onDuplicate: (i: number) => void;
  onAddChild: (i: number, type: FieldType) => void;
  onMoveChild: (i: number, j: number, to: number) => void;
  testId: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'canvas' });
  return (
    <Card padded={false} className={cn('min-w-0', isOver && 'ring-2 ring-brand-300')}>
      <h3 className="border-b border-line px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-3">{t('fd.canvas')}</h3>
      <div ref={setNodeRef} className="min-h-40 p-2" data-testid={`${testId}-canvas`}>
        {!fields.length && <p className="rounded-md border border-dashed border-line p-6 text-center text-sm text-ink-3">{t('fd.dropHere')}</p>}
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="space-y-1.5" aria-label={t('fd.canvas')}>
            {fields.map((f, i) => (
              <CanvasRow key={ids[i]} id={ids[i]} f={f} i={i} summary={conditionSummary(schema, { i })} count={fields.length} selected={sel?.i === i && sel.j === undefined} sel={sel} setSel={setSel} readOnly={readOnly} issues={issuesAt(i).length} childIssues={(j) => issuesAt(i, j).length} onMove={onMove} onRemove={onRemove} onDuplicate={onDuplicate} onAddChild={onAddChild} onMoveChild={onMoveChild} />
            ))}
          </ul>
        </SortableContext>
      </div>
    </Card>
  );
}

function CanvasRow({ id, f, i, summary, count, selected, sel, setSel, readOnly, issues, childIssues, onMove, onRemove, onDuplicate, onAddChild, onMoveChild }: {
  id: string;
  f: Field;
  i: number;
  summary: string | null;
  count: number;
  selected: boolean;
  sel: Sel;
  setSel: (s: Sel) => void;
  readOnly?: boolean;
  issues: number;
  childIssues: (j: number) => number;
  onMove: (from: number, to: number) => void;
  onRemove: (s: NonNullable<Sel>) => void;
  onDuplicate: (i: number) => void;
  onAddChild: (i: number, type: FieldType) => void;
  onMoveChild: (i: number, j: number, to: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: readOnly });
  const Icon = iconOf(f.type);
  const name = L(f.labels, f.key);
  const [childType, setChildType] = useState<FieldType>('text');
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('rounded-md border bg-surface', selected ? 'border-brand-400 ring-1 ring-brand-300' : 'border-line', isDragging && 'relative z-10 shadow-lg')} data-testid={`canvas-${f.key}`}>
      <div className="flex flex-wrap items-center gap-1.5 px-1.5 py-1.5">
        {!readOnly && (
          <button type="button" className="cursor-grab touch-none rounded p-1 text-ink-3 hover:bg-surface-2" aria-label={t('st.dragHandle', { name })} {...attributes} {...listeners}>
            <GripVertical className="h-4 w-4" aria-hidden />
          </button>
        )}
        <button type="button" onClick={() => setSel({ i })} aria-pressed={selected} className="flex min-w-40 flex-1 items-center gap-2 text-left">
          <Icon className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-ink-1">
              {name}
              {f.required && <span className="text-red-600"> *</span>}
            </span>
            <span className="block truncate text-[11px] text-ink-3">
              {typeName(f.type)}
              {summary && <span className="text-violet-700"> · {summary}</span>}
            </span>
          </span>
          {summary && (
            <span title={summary} className="inline-flex">
              <Badge tone="violet">{t('fd.conditional')}</Badge>
              <span className="sr-only">{summary}</span>
            </span>
          )}
          {issues > 0 && (
            <Badge tone="amber" icon={<AlertTriangle className="h-3 w-3" aria-hidden />}>
              {issues}
            </Badge>
          )}
        </button>
        {!readOnly && (
          <div className="ml-auto flex shrink-0 items-center">
            <IconButton icon={ArrowUp} size="sm" label={`${t('st.moveUp')}: ${name}`} disabled={i === 0} onClick={() => onMove(i, i - 1)} />
            <IconButton icon={ArrowDown} size="sm" label={`${t('st.moveDown')}: ${name}`} disabled={i === count - 1} onClick={() => onMove(i, i + 1)} />
            <IconButton icon={Copy} size="sm" label={`${t('fd.duplicate')}: ${name}`} onClick={() => onDuplicate(i)} />
            <IconButton icon={Trash2} size="sm" label={`${t('st.delete')}: ${name}`} onClick={() => onRemove({ i })} data-testid={`remove-${f.key}`} />
          </div>
        )}
      </div>
      {f.type === 'repeat' && (
        <div className="border-t border-line bg-surface-2 px-3 py-2">
          <ul className="space-y-1" aria-label={t('fd.childFields', { name })}>
            {(f.fields ?? []).map((c, j) => {
              const CI = iconOf(c.type);
              const on = sel?.i === i && sel.j === j;
              const cname = L(c.labels, c.key);
              return (
                <li key={j} className={cn('flex items-center gap-1 rounded border bg-surface px-1.5 py-1', on ? 'border-brand-400' : 'border-line')} data-testid={`canvas-${f.key}-${c.key}`}>
                  <button type="button" onClick={() => setSel({ i, j })} aria-pressed={on} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px]">
                    <CI className="h-3.5 w-3.5 text-ink-3" aria-hidden />
                    <span className="truncate">{cname}</span>
                    <span className="truncate font-mono text-[11px] text-ink-3">{c.key}</span>
                    {childIssues(j) > 0 && <Badge tone="amber">{childIssues(j)}</Badge>}
                  </button>
                  {!readOnly && (
                    <>
                      <IconButton icon={ArrowUp} size="sm" label={`${t('st.moveUp')}: ${cname}`} disabled={j === 0} onClick={() => onMoveChild(i, j, j - 1)} />
                      <IconButton icon={ArrowDown} size="sm" label={`${t('st.moveDown')}: ${cname}`} disabled={j === (f.fields ?? []).length - 1} onClick={() => onMoveChild(i, j, j + 1)} />
                      <IconButton icon={Trash2} size="sm" label={`${t('st.delete')}: ${cname}`} onClick={() => onRemove({ i, j })} />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {!readOnly && (
            <div className="mt-1.5 flex items-center gap-1.5">
              <Select selectSize="sm" aria-label={t('fd.childType')} value={childType} onChange={(v) => setChildType(v as FieldType)} options={PALETTE.filter((p) => !['repeat', 'section'].includes(p.type)).map((p) => ({ value: p.type, label: typeName(p.type) }))} className="w-40" />
              <Button size="xs" variant="secondary" icon={Plus} onClick={() => onAddChild(i, childType)} data-testid={`add-child-${f.key}`}>
                {t('fd.addChild')}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Condition variables for a field: the other value fields (siblings; in a repeat row also `$parent.<key>`), then the
 * person filling the form (`$ctx.roles`, `$ctx.channel`, §11.9.4).
 */
export function conditionVars(schema: FormSchema, sel: { i: number; j?: number }): ConditionVar[] {
  return [...fieldVars(schema, sel), ...contextVars()];
}
function fieldVars(schema: FormSchema, sel: { i: number; j?: number }): ConditionVar[] {
  const toVar = (f: Field, prefix = ''): ConditionVar | null => {
    if (['section', 'repeat', 'photo', 'file', 'signature', 'geo'].includes(f.type)) return null;
    const options = Array.isArray(f.options) ? f.options.map((o) => ({ value: o.value, label: L(o.labels, o.value) })) : undefined;
    return { path: `${prefix}${f.key}`, label: `${prefix ? '↑ ' : ''}${L(f.labels, f.key)}`, kind: varKind(f.type), options, optionSource: typeof f.options === 'string' ? f.options : undefined };
  };
  if (sel.j === undefined) return schema.fields.filter((_, i) => i !== sel.i).map((f) => toVar(f)).filter((v): v is ConditionVar => v !== null);
  const parent = schema.fields[sel.i];
  const siblings = (parent.fields ?? []).filter((_, j) => j !== sel.j).map((f) => toVar(f));
  const up = schema.fields.filter((_, i) => i !== sel.i).map((f) => toVar(f, '$parent.'));
  return [...siblings, ...up].filter((v): v is ConditionVar => v !== null);
}

/** "Shown when Category is Vehicle · Required when …" of a field (null when it has no condition). */
export function conditionSummary(schema: FormSchema, sel: { i: number; j?: number }): string | null {
  const f = sel.j === undefined ? schema.fields[sel.i] : schema.fields[sel.i]?.fields?.[sel.j];
  if (!f) return null;
  const vars = conditionVars(schema, sel);
  const parts: string[] = [];
  for (const [k, msg] of [['visibleIf', 'fd.sum.visibleIf'], ['requiredIf', 'fd.sum.requiredIf'], ['readOnlyIf', 'fd.sum.readOnlyIf']] as const) {
    if (f[k] === undefined) continue;
    const ctx = contextSummary(f[k], k, vars);
    const text = ctx ? null : describeCondition(f[k], vars);
    if (ctx) parts.push(ctx);
    else if (text) parts.push(t(msg, { text }));
  }
  return parts.length ? parts.join(' · ') : null;
}

/**
 * A datetime bound (Phase 10 review): picked on the organization's clock and stored as an instant with an offset, so the
 * server, the web and the phone compare against the same moment. A stored bound that is not such an instant (typed by
 * hand before) is shown as it is, marked, and kept until it is changed — never silently dropped or shifted.
 */
function DateTimeBound({ label, value, onChange, testId }: { label: string; value: unknown; onChange: (v: string | undefined) => void; testId: string }) {
  // P10-W49: a bound left unfinished is kept as typed and marked; it is never replaced by an old value (and never sent).
  const open = unfinishedText(value) !== null;
  const raw = typeof value === 'string' && value !== '' && !open && !orgInstantToInput(value);
  return (
    <FieldBox label={label} error={raw ? t('fd.dtBoundRaw') : open ? t('form.error.TYPE.datetime') : null}>
      {raw ? (
        <Input type="text" value={value} onChange={(e) => onChange(e.target.value || undefined)} data-testid={testId} />
      ) : (
        <DateTimeInput value={value} onChange={onChange} invalid={open} data-testid={testId} />
      )}
    </FieldBox>
  );
}

function Inspector({ f, sel, schema, readOnly, sources, issues, onPatch, keyLocked, loadOptions, testId }: { f: Field; sel: { i: number; j?: number }; schema: FormSchema; readOnly?: boolean; sources: DesignerSources; issues: SchemaIssue[]; onPatch: (p: Partial<Field>) => void; keyLocked: boolean; loadOptions?: ConditionOptionLoader; testId: string }) {
  const vars = conditionVars(schema, sel);
  const numeric = ['number', 'decimal', 'currency', 'rating'].includes(f.type);
  const dated = ['date', 'time', 'datetime'].includes(f.type);
  const texty = ['text', 'longtext', 'qr'].includes(f.type);
  const choice = ['dropdown', 'radio', 'multiselect'].includes(f.type);
  const sectionKeys = schema.fields.filter((x) => x.type === 'section').map((x) => ({ value: x.key, label: L(x.labels, x.key) }));
  const lbl = (k: 'labels' | 'help' | 'placeholder', lang: 'en' | 'hi' | 'mr', v: string) => {
    const cur = { ...(f[k] ?? {}) } as Record<string, string>;
    if (v) cur[lang] = v;
    else delete cur[lang];
    onPatch({ [k]: Object.keys(cur).length ? cur : undefined } as Partial<Field>);
  };
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
  const ro = Boolean(readOnly);
  return (
    <fieldset disabled={ro} className="space-y-3" data-testid={`${testId}-inspector-form`}>
      <legend className="flex items-center gap-2 text-sm font-semibold text-ink-1">
        {typeName(f.type)}
        {sel.j !== undefined && <Badge>{t('fd.inRepeat')}</Badge>}
      </legend>
      {issues.length > 0 && (
        <Callout tone="warning">
          {issues.map((x, k) => (
            <div key={k} className="text-xs">{issueText(x)}</div>
          ))}
        </Callout>
      )}
      <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-1 2xl:grid-cols-3">
        {(['en', 'hi', 'mr'] as const).map((lang) => (
          <FieldBox key={lang} label={`${t('fd.label')} · ${t(`st.labels.${lang}` as MessageKey)}`} required={lang === 'en'}>
            <Input lang={lang} value={f.labels?.[lang] ?? ''} maxLength={120} onChange={(e) => lbl('labels', lang, e.target.value)} data-testid={`${testId}-label-${lang}`} />
          </FieldBox>
        ))}
      </div>
      <details className="rounded-md border border-line px-2.5 py-1.5" open={!KEY_RE.test(f.key) || undefined} data-testid={`${testId}-key-advanced`}>
        <summary className="cursor-pointer text-xs text-ink-3">
          {t('fd.keyAdvanced')} <span className="font-mono text-ink-2">{f.key}</span>
        </summary>
        <FieldBox className="mt-2" label={t('fd.key')} hint={keyLocked ? t('fd.keyLockedHint') : t('fd.keyHint')} error={KEY_RE.test(f.key) ? null : t('fd.keyInvalid')}>
          <Input value={f.key} maxLength={64} onChange={(e) => onPatch({ key: e.target.value })} className="font-mono" data-testid={`${testId}-key`} />
        </FieldBox>
      </details>
      {f.type !== 'section' && (
        <FieldBox label={t('fd.help')}>
          <Input value={f.help?.en ?? ''} maxLength={300} onChange={(e) => lbl('help', 'en', e.target.value)} />
        </FieldBox>
      )}
      {texty && (
        <FieldBox label={t('fd.placeholder')}>
          <Input value={f.placeholder?.en ?? ''} maxLength={120} onChange={(e) => lbl('placeholder', 'en', e.target.value)} />
        </FieldBox>
      )}
      {f.type !== 'section' && f.type !== 'calculated' && (
        <div className="grid grid-cols-2 gap-2">
          <Switch checked={Boolean(f.required)} onChange={(v) => onPatch({ required: v || undefined })} label={t('fd.required')} />
          <Switch checked={Boolean(f.readOnly)} onChange={(v) => onPatch({ readOnly: v || undefined })} label={t('fd.readOnly')} />
          <Switch checked={Boolean(f.hidden)} onChange={(v) => onPatch({ hidden: v || undefined })} label={t('fd.hidden')} />
          {sel.j === undefined && !['repeat', 'photo', 'file', 'signature', 'geo'].includes(f.type) && <Switch checked={Boolean(f.unique)} onChange={(v) => onPatch({ unique: v || undefined })} label={t('fd.unique')} />}
        </div>
      )}
      {(numeric || dated) && (
        <div className="grid grid-cols-2 gap-2">
          {f.type === 'datetime' ? (
            <>
              <DateTimeBound label={t('fd.min')} value={f.min} onChange={(v) => onPatch({ min: v })} testId={`${testId}-min`} />
              <DateTimeBound label={t('fd.max')} value={f.max} onChange={(v) => onPatch({ max: v })} testId={`${testId}-max`} />
              <p className="col-span-2 text-xs text-ink-3" data-testid={`${testId}-bound-zone`}>{t('fd.dtBoundZone', { zone: getOrgTimeZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone })}</p>
            </>
          ) : (
            <>
              <FieldBox label={t('fd.min')}>
                <Input type={dated ? f.type : 'text'} inputMode={numeric ? 'decimal' : undefined} value={f.min === undefined ? '' : String(f.min)} onChange={(e) => onPatch({ min: numeric ? num(e.target.value) : e.target.value || undefined })} data-testid={`${testId}-min`} />
              </FieldBox>
              <FieldBox label={t('fd.max')}>
                <Input type={dated ? f.type : 'text'} inputMode={numeric ? 'decimal' : undefined} value={f.max === undefined ? '' : String(f.max)} onChange={(e) => onPatch({ max: numeric ? num(e.target.value) : e.target.value || undefined })} />
              </FieldBox>
            </>
          )}
          {(f.type === 'decimal' || f.type === 'currency') && (
            <FieldBox label={t('fd.step')}>
              <Input inputMode="decimal" value={f.step ?? ''} onChange={(e) => onPatch({ step: num(e.target.value) })} />
            </FieldBox>
          )}
        </div>
      )}
      {texty && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <FieldBox label={t('fd.minLength')}>
              <Input inputMode="numeric" value={f.minLength ?? ''} onChange={(e) => onPatch({ minLength: num(e.target.value) })} />
            </FieldBox>
            <FieldBox label={t('fd.maxLength')}>
              <Input inputMode="numeric" value={f.maxLength ?? ''} onChange={(e) => onPatch({ maxLength: num(e.target.value) })} />
            </FieldBox>
          </div>
          <FieldBox label={t('fd.regex')} hint={t('fd.regexHint')}>
            <Input className="font-mono" value={f.regex ?? ''} maxLength={200} onChange={(e) => onPatch({ regex: e.target.value || undefined })} data-testid={`${testId}-regex`} />
          </FieldBox>
        </>
      )}
      {(f.type === 'photo' || f.type === 'file') && (
        <FieldBox label={t('fd.maxFiles')}>
          <Input inputMode="numeric" value={f.maxFiles ?? ''} onChange={(e) => onPatch({ maxFiles: num(e.target.value) })} />
        </FieldBox>
      )}
      {(f.type === 'photo' || f.type === 'signature' || f.type === 'geo') && (
        <div className="flex flex-wrap gap-3">
          {(['gps', 'timestamp', 'watermark'] as const).map((k) => (
            <Checkbox key={k} checked={Boolean(f.evidence?.[k])} onChange={(v) => onPatch({ evidence: { ...f.evidence, [k]: v || undefined } })} label={t(`fd.evidence.${k}` as MessageKey)} />
          ))}
        </div>
      )}
      {f.type === 'repeat' && (
        <div className="grid grid-cols-2 gap-2">
          <FieldBox label={t('fd.minRows')}>
            <Input inputMode="numeric" value={f.minRows ?? ''} onChange={(e) => onPatch({ minRows: num(e.target.value) })} />
          </FieldBox>
          <FieldBox label={t('fd.maxRows')}>
            <Input inputMode="numeric" value={f.maxRows ?? ''} onChange={(e) => onPatch({ maxRows: num(e.target.value) })} />
          </FieldBox>
        </div>
      )}
      {choice && <OptionsEditor f={f} sources={sources} onPatch={onPatch} testId={testId} />}
      {f.type === 'lookup' && (
        <div className="space-y-2">
          <FieldBox label={t('fd.lookupSource')}>
            <Select
              value={f.lookup?.entity ? `entity:${f.lookup.entity}` : f.lookup?.master !== undefined ? `master:${f.lookup.master}` : ''}
              onChange={(v) => {
                const [kind, key] = v.split(':');
                onPatch({ lookup: { ...(kind === 'entity' ? { entity: key } : { master: key ?? '' }), multiple: f.lookup?.multiple || undefined } });
              }}
              placeholder="—"
              options={[...sources.masters.map((m) => ({ value: `master:${m.key}`, label: `${t('fd.masterList')}: ${m.label}` })), ...sources.entities.map((e) => ({ value: `entity:${e.key}`, label: `${t('fd.entity')}: ${e.label}` }))]}
              data-testid={`${testId}-lookup`}
            />
          </FieldBox>
          <Switch checked={Boolean(f.lookup?.multiple)} onChange={(v) => onPatch({ lookup: { ...f.lookup, multiple: v || undefined } })} label={t('fd.multiple')} />
        </div>
      )}
      {f.type === 'calculated' && <FormulaEditor value={f.expression} onChange={(expression) => onPatch({ expression: expression ?? undefined })} vars={vars} />}
      {sectionKeys.length > 0 && sel.j === undefined && f.type !== 'section' && (
        <FieldBox label={t('fd.section')}>
          <Select value={f.section ?? ''} onChange={(v) => onPatch({ section: v || undefined })} placeholder={t('fd.noSection')} options={sectionKeys} />
        </FieldBox>
      )}
      {!['checkbox', 'multiselect', 'repeat', 'section', 'calculated', 'photo', 'file', 'signature', 'geo', 'lookup', 'rating'].includes(f.type) && (
        <FieldBox label={t('fd.default')}>
          <Input value={f.default === undefined ? '' : String(f.default)} onChange={(e) => onPatch({ default: e.target.value === '' ? undefined : numeric ? num(e.target.value) : e.target.value })} />
        </FieldBox>
      )}
      <ConditionEditor label={t('fd.visibleIf')} value={f.visibleIf as Logic | undefined} onChange={(l) => onPatch({ visibleIf: l ?? undefined })} vars={vars} loadOptions={loadOptions} testId={`${testId}-visibleIf`} summaryFor="visibleIf" />
      {f.type !== 'section' && f.type !== 'calculated' && (
        <>
          <ConditionEditor label={t('fd.requiredIf')} value={f.requiredIf as Logic | undefined} onChange={(l) => onPatch({ requiredIf: l ?? undefined })} vars={vars} loadOptions={loadOptions} testId={`${testId}-requiredIf`} summaryFor="requiredIf" />
          <ConditionEditor label={t('fd.readOnlyIf')} value={f.readOnlyIf as Logic | undefined} onChange={(l) => onPatch({ readOnlyIf: l ?? undefined })} vars={vars} loadOptions={loadOptions} testId={`${testId}-readOnlyIf`} summaryFor="readOnlyIf" />
        </>
      )}
    </fieldset>
  );
}

function OptionsEditor({ f, sources, onPatch, testId }: { f: Field; sources: DesignerSources; onPatch: (p: Partial<Field>) => void; testId: string }) {
  const fromMaster = typeof f.options === 'string';
  const opts: FieldOption[] = Array.isArray(f.options) ? f.options : [];
  const setOpt = (i: number, patch: Partial<FieldOption>) => onPatch({ options: opts.map((o, k) => (k === i ? { ...o, ...patch } : o)) });
  return (
    <div className="space-y-2" data-testid={`${testId}-options`}>
      <Segmented ariaLabel={t('fd.optionsSource')}
        size="sm"
        value={fromMaster ? 'master' : 'static'}
        onChange={(m) => onPatch({ options: m === 'master' ? `master:${sources.masters[0]?.key ?? ''}` : [{ value: 'OPTION_1', labels: { en: t('fd.option', { n: 1 }) } }] })}
        options={[
          { key: 'static', label: t('fd.staticOptions') },
          { key: 'master', label: t('fd.masterOptions') },
        ]}
      />
      {fromMaster ? (
        <FieldBox label={t('fd.masterList')}>
          <Select value={(f.options as string).slice(7)} onChange={(v) => onPatch({ options: `master:${v}` })} options={sources.masters.map((m) => ({ value: m.key, label: m.label }))} data-testid={`${testId}-master`} />
        </FieldBox>
      ) : (
        <ul className="space-y-1.5">
          {opts.map((o, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <Input aria-label={t('fd.optionValue', { n: i + 1 })} className="h-8 w-28 font-mono text-xs" value={o.value} maxLength={64} onChange={(e) => setOpt(i, { value: e.target.value })} data-testid={`${testId}-opt-value-${i}`} />
              <Input aria-label={t('fd.optionLabel', { n: i + 1 })} className="h-8 flex-1 text-[13px]" value={o.labels?.en ?? ''} maxLength={120} onChange={(e) => setOpt(i, { labels: { ...o.labels, en: e.target.value } })} data-testid={`${testId}-opt-label-${i}`} />
              <IconButton icon={Trash2} size="sm" label={t('fd.removeOption', { n: i + 1 })} onClick={() => onPatch({ options: opts.filter((_, k) => k !== i) })} />
            </li>
          ))}
          <li>
            <Button size="xs" variant="ghost" icon={Plus} onClick={() => onPatch({ options: [...opts, { value: `OPTION_${opts.length + 1}`, labels: { en: t('fd.option', { n: opts.length + 1 }) } }] })} data-testid={`${testId}-add-option`}>
              {t('fd.addOption')}
            </Button>
          </li>
        </ul>
      )}
    </div>
  );
}

/** "Always true": the engine needs a condition on every rule; the builder shows it as "no condition". */
const ALWAYS: Logic = { '==': [1, 1] };
const nextRuleKey = (rules: FormRule[]) => {
  let n = rules.length + 1;
  while (rules.some((r) => r.key === `rule${n}`)) n++;
  return `rule${n}`;
};

function RulesEditor({ schema, readOnly, onChange, loadOptions, testId }: { schema: FormSchema; readOnly?: boolean; onChange: (r: FormRule[]) => void; loadOptions?: ConditionOptionLoader; testId: string }) {
  const rules = schema.rules ?? [];
  const vars = conditionVars(schema, { i: -1 });
  const set = (i: number, patch: Partial<FormRule>) => onChange(rules.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const fieldOpts = schema.fields.filter((f) => f.type !== 'section').map((f) => ({ value: f.key, label: L(f.labels, f.key) }));
  return (
    <div className="mt-3 space-y-3" data-testid={`${testId}-rules`}>
      <p className="text-sm text-ink-2">{t('fd.rulesHint')}</p>
      {!rules.length && <p className="text-sm text-ink-3">{t('fd.noRules')}</p>}
      {rules.map((r, i) => (
        <Card key={i}>
          <fieldset disabled={readOnly} className="space-y-2">
            <div className="flex items-end gap-2">
              <FieldBox label={t('fd.key')} className="w-48">
                <Input className="font-mono" value={r.key} onChange={(e) => set(i, { key: e.target.value })} />
              </FieldBox>
              <FieldBox label={t('fd.ruleField')} className="flex-1">
                <Select value={r.fields?.[0] ?? ''} onChange={(v) => set(i, { fields: v ? [v] : undefined })} placeholder={t('fd.wholeForm')} options={fieldOpts} />
              </FieldBox>
              <IconButton icon={Trash2} label={t('fd.removeRule', { n: i + 1 })} onClick={() => onChange(rules.filter((_, k) => k !== i))} />
            </div>
            <ConditionEditor label={t('fd.ruleCondition')} value={r.condition} onChange={(l) => set(i, { condition: l ?? ALWAYS })} vars={vars} loadOptions={loadOptions} testId={`${testId}-rule-${i}`} />
            <FieldBox label={t('fd.ruleMessage')}>
              <Input value={typeof r.message === 'string' ? r.message : (r.message?.en ?? '')} maxLength={200} onChange={(e) => set(i, { message: { ...(typeof r.message === 'object' ? r.message : {}), en: e.target.value } })} />
            </FieldBox>
          </fieldset>
        </Card>
      ))}
      {!readOnly && (
        <Button variant="secondary" size="sm" icon={Plus} onClick={() => onChange([...rules, { key: nextRuleKey(rules), condition: ALWAYS, message: { en: '' } }])} data-testid={`${testId}-add-rule`}>
          {t('fd.addRule')}
        </Button>
      )}
    </div>
  );
}

function Preview({ schema, loadOptions, testId }: { schema: FormSchema; loadOptions?: OptionLoader; testId: string }) {
  const [frame, setFrame] = useState<'web' | 'phone'>('web');
  const [values, setValues] = useState<Values>({});
  const [check, setCheck] = useState(false);
  // §11.9.4: the phone frame previews `$ctx.channel` MOBILE; a role-bound form can be previewed as one role.
  const usesRoles = useMemo(() => JSON.stringify(schema).includes('$ctx.roles'), [schema]);
  const [asRole, setAsRole] = useState('');
  const [roleOpts, setRoleOpts] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    if (!usesRoles || !loadOptions) return;
    let live = true;
    loadOptions(CTX_ROLES_SOURCE).then((rows) => live && setRoleOpts(rows.map((r) => ({ value: r.value, label: r.label }))), () => undefined);
    return () => {
      live = false;
    };
  }, [usesRoles, loadOptions]);
  const context = useMemo(() => ({ data: { channel: frame === 'phone' ? 'MOBILE' : 'WEB', ...(asRole ? { roles: [asRole] } : {}) } }), [frame, asRole]);
  const broken = checkSchema(schema).length > 0;
  const body: ReactNode = broken ? (
    <Callout tone="warning">{t('fd.previewBroken')}</Callout>
  ) : (
    <FormRenderer schema={schema} values={values} onChange={setValues} loadOptions={loadOptions} showAllErrors={check} compact={frame === 'phone'} idPrefix="preview" context={context} />
  );
  return (
    <div className="mt-3" data-testid={`${testId}-preview`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented ariaLabel={t('fd.previewOn')} size="sm" value={frame} onChange={setFrame} options={[{ key: 'web', label: t('fd.web'), icon: Monitor }, { key: 'phone', label: t('fd.phone'), icon: Smartphone }]} />
        {usesRoles && (
          <Select selectSize="sm" aria-label={t('fd.previewRole')} value={asRole} onChange={setAsRole} options={[{ value: '', label: t('fd.previewAsMe') }, ...roleOpts]} className="w-48" data-testid={`${testId}-preview-role`} />
        )}
        <Button size="sm" variant="secondary" icon={Eye} onClick={() => setCheck(true)} data-testid={`${testId}-preview-check`}>
          {t('fd.previewCheck')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { setValues({}); setCheck(false); }}>
          {t('fd.previewReset')}
        </Button>
      </div>
      {frame === 'web' ? (
        <Card>{body}</Card>
      ) : (
        <div className="mx-auto w-[390px] max-w-full rounded-[2.2rem] border-[10px] border-ink-1 bg-surface p-4 shadow-xl" data-testid={`${testId}-phone`}>
          <div className="mx-auto mb-3 h-1.5 w-20 rounded-full bg-line" aria-hidden />
          <div className="max-h-[560px] overflow-y-auto">{body}</div>
        </div>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-ink-3">{t('fd.previewValues')}</summary>
        <pre className="mt-1 overflow-x-auto rounded bg-surface-2 p-2 text-xs" data-testid={`${testId}-preview-values`}>{JSON.stringify(values, null, 2)}</pre>
      </details>
    </div>
  );
}
