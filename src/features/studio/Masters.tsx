/**
 * Organization → Master lists (PHASE6_CONTRACT §1, §7; BUILD_GUIDE D.2 / F.3.6): every configurable list of the
 * organization with its values — add, rename (en/hi/mr), colour, metadata, dependent parent value, deactivate, delete
 * (custom values only), drag-and-drop (or keyboard) reorder, CSV export / import with a dry-run check. View-only
 * holders see the same screen without write controls. Every write carries an audit reason.
 */
import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, Download, GripVertical, ListChecks, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { t } from '@/i18n';
import { Badge, Button, Callout, Card, ColorInput, EmptyState, Field, IconButton, Input, PageHeader, SearchInput, Select, Switch, Textarea } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog, saveDownload, useDialog } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { cn } from '@/lib/utils';
import { mastersApi } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { ActiveBadge, ColorSwatch, Gate, LabelsFields, keyFromLabel, labelsBody, labelsDraft, type LabelsDraft } from './ui';
import type { MasterImportResult, MasterList, MasterListDetail, MasterValue } from './schemas';
import { tokenColor } from '@/lib/tokens';

const LIST_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/**
 * `only`: show just these lists (e.g. Departments & designations — department, designation, grade), with their own
 * title; creating new lists stays on the full Master lists screen.
 */
export function MastersWorkspace({ only, title, description }: { only?: readonly string[]; title?: string; description?: string } = {}) {
  const perms = useStudioPerms();
  const [params, setParams] = useSearchParams();
  const selected = params.get('list');
  const select = (key: string | null) => setParams((p) => {
    const n = new URLSearchParams(p);
    if (key) n.set('list', key);
    else n.delete('list');
    return n;
  }, { replace: true });
  const lists = useStudioCached('masters', () => mastersApi.lists(), perms.mastersView);
  const [q, setQ] = useState('');
  const newList = useDialog();
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (lists.data ?? []).filter((l) => (!only || only.includes(l.key)) && (!s || l.key.includes(s) || labelOf(l.labels, l.key).toLowerCase().includes(s)));
  }, [lists.data, q, only]);
  const current = (selected && (!only || only.includes(selected)) ? selected : null) ?? (only ? (shown[0]?.key ?? null) : (lists.data?.[0]?.key ?? null));

  return (
    <Gate allowed={perms.mastersView} permission="masters.list.view">
      <PageHeader
        icon={ListChecks}
        title={title ?? t('ms.title')}
        description={description ?? t('ms.subtitle')}
        actions={perms.mastersManage && !only && (
          <Button icon={Plus} onClick={() => newList.open(true)} data-testid="ms-new-list">
            {t('ms.newList')}
          </Button>
        )}
      />
      {!perms.mastersManage && <Callout tone="info" className="mb-3">{t('st.readOnly')}</Callout>}
      {lists.error && !lists.data ? (
        <ErrorState error={lists.error} onRetry={lists.reload} />
      ) : !lists.data ? (
        <LoadingState />
      ) : !lists.data.length ? (
        <EmptyState icon={ListChecks} title={t('ms.noLists')} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="border-b border-line p-3">
              <SearchInput value={q} onChange={setQ} placeholder={t('st.search')} />
            </div>
            <nav aria-label={t('ms.lists')}>
              <ul className="max-h-[65vh] overflow-y-auto p-1" data-testid="ms-lists">
                {shown.map((l) => (
                  <li key={l.key}>
                    <button
                      type="button"
                      onClick={() => select(l.key)}
                      aria-current={l.key === current ? 'true' : undefined}
                      className={cn('flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-surface-2', l.key === current && 'bg-brand-50 font-medium text-brand-800')}
                      data-testid={`ms-list-${l.key}`}
                    >
                      <span className="min-w-0 truncate">{labelOf(l.labels, l.key)}</span>
                      <span className="shrink-0 text-xs text-ink-3">{l.activeValueCount}</span>
                    </button>
                  </li>
                ))}
                {!shown.length && <li className="p-3 text-sm text-ink-3">{t('ms.noMatch', { q })}</li>}
              </ul>
            </nav>
          </Card>
          {current ? <ListPanel key={current} listKey={current} lists={lists.data} canManage={perms.mastersManage} onDeleted={() => select(null)} /> : <EmptyState icon={ListChecks} title={t('ms.pick')} />}
        </div>
      )}
      {newList.isOpen && lists.data && <NewListDialog lists={lists.data} onClose={newList.close} onCreated={(k) => { newList.close(); select(k); }} />}
    </Gate>
  );
}

function ListPanel({ listKey, lists, canManage, onDeleted }: { listKey: string; lists: MasterList[]; canManage: boolean; onDeleted: () => void }) {
  const detail = useStudioCached(`master:${listKey}`, () => mastersApi.list(listKey));
  const [order, setOrder] = useState<MasterValue[] | null>(null);
  const valueDlg = useDialog<MasterValue | 'new'>();
  const delValue = useDialog<MasterValue>();
  const toggle = useDialog<MasterValue>();
  const settings = useDialog();
  const delList = useDialog();
  const importDlg = useDialog();
  const saveOrder = useDialog();
  useEffect(() => setOrder(null), [detail.data]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  if (detail.error && !detail.data) return <ErrorState error={detail.error} onRetry={detail.reload} />;
  if (!detail.data) return <LoadingState />;
  const l = detail.data;
  const values = order ?? l.values;
  const parentList = l.parentListKey ? lists.find((x) => x.key === l.parentListKey) : null;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= values.length) return;
    setOrder(arrayMove(values, from, to));
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(values.findIndex((v) => v.id === e.active.id), values.findIndex((v) => v.id === e.over!.id));
  };
  const done = (msg: string) => {
    invalidateStudio();
    toast.success(msg);
  };

  return (
    <div className="min-w-0" data-testid="ms-panel">
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-ink-1">{labelOf(l.labels, l.key)}</h2>
          <p className="font-mono text-xs text-ink-3">{l.key}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {l.isSystem ? <Badge tone="blue">{t('st.system')}</Badge> : <Badge>{t('st.custom')}</Badge>}
            {parentList && <Badge tone="violet">{t('ms.parentList')}: {labelOf(parentList.labels, parentList.key)}</Badge>}
            <span className="text-xs text-ink-3">{t('ms.valueCount', { active: l.activeValueCount, total: l.valueCount })}</span>
          </div>
          {labelOf(l.description) && <p className="mt-1 text-sm text-ink-2">{labelOf(l.description)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={Download} onClick={() => mastersApi.exportCsv(l.key).then((f) => saveDownload(f, `master-${l.key}.csv`)).catch((e) => toast.error(t('st.export'), String((e as Error).message)))} data-testid="ms-export">
            {t('st.export')}
          </Button>
          {canManage && (
            <>
              <Button variant="secondary" size="sm" icon={Upload} onClick={() => importDlg.open(true)} data-testid="ms-import">
                {t('st.import')}
              </Button>
              <Button variant="secondary" size="sm" icon={Pencil} onClick={() => settings.open(true)} data-testid="ms-settings">
                {t('ms.editList')}
              </Button>
              {!l.isSystem && (
                <Button variant="ghost" size="sm" icon={Trash2} onClick={() => delList.open(true)} data-testid="ms-delete-list">
                  {t('ms.deleteList')}
                </Button>
              )}
              <Button size="sm" icon={Plus} onClick={() => valueDlg.open('new')} data-testid="ms-add-value">
                {t('ms.addValue')}
              </Button>
            </>
          )}
        </div>
      </div>

      {canManage && values.length > 1 && <p className="mt-3 text-xs text-ink-3">{t('ms.reorderHint')}</p>}
      {order && (
        <Callout tone="warning" className="mt-3" action={
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOrder(null)}>{t('tm.discard')}</Button>
            <Button size="sm" onClick={() => saveOrder.open(true)} data-testid="ms-save-order">{t('ms.reorder')}</Button>
          </div>
        }>
          {t('ms.orderChanged')}
        </Callout>
      )}

      {!values.length ? (
        <EmptyState icon={ListChecks} title={t('ms.noValues')} description={canManage ? t('ms.noValuesBody') : undefined} />
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={values.map((v) => v.id)} strategy={verticalListSortingStrategy}>
            <ul className="mt-3 divide-y divide-line rounded-lg border border-line" data-testid="ms-values" aria-label={t('ms.values')}>
              {values.map((v, i) => (
                <ValueRow
                  key={v.id}
                  v={v}
                  index={i}
                  count={values.length}
                  canManage={canManage}
                  parent={v.parentValueId && parentList ? v.parentValueId : null}
                  onMove={(to) => move(i, to)}
                  onEdit={() => valueDlg.open(v)}
                  onToggle={() => toggle.open(v)}
                  onDelete={() => delValue.open(v)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      {valueDlg.isOpen && <ValueDialog list={l} value={valueDlg.item === 'new' ? null : valueDlg.item} onClose={valueDlg.close} onSaved={(m) => { valueDlg.close(); done(m); }} />}
      {settings.isOpen && <ListSettingsDialog list={l} onClose={settings.close} onSaved={() => { settings.close(); done(t('st.saved')); }} />}
      <ReasonDialog
        open={toggle.isOpen}
        title={toggle.item?.active ? t('ms.deactivate') : t('ms.activate')}
        description={toggle.item?.active ? t('ms.deactivateBody') : undefined}
        confirmLabel={toggle.item?.active ? t('ms.deactivate') : t('ms.activate')}
        onClose={toggle.close}
        onConfirm={async (reason) => {
          const v = toggle.item!;
          await mastersApi.updateValue(l.key, v.id, { active: !v.active, version: v.version, reason });
          toggle.close();
          done(t('st.saved'));
        }}
      />
      <ReasonDialog
        open={delValue.isOpen}
        tone="danger"
        title={t('ms.deleteValue')}
        description={delValue.item ? t('ms.deleteValueBody', { code: delValue.item.code }) : undefined}
        confirmLabel={t('st.delete')}
        onClose={delValue.close}
        onConfirm={async (reason) => {
          const v = delValue.item!;
          await mastersApi.deleteValue(l.key, v.id, { version: v.version, reason });
          delValue.close();
          done(t('st.deleted'));
        }}
      />
      <ReasonDialog
        open={delList.isOpen}
        tone="danger"
        title={t('ms.deleteList')}
        description={t('ms.deleteListBody')}
        confirmLabel={t('st.delete')}
        onClose={delList.close}
        onConfirm={async (reason) => {
          await mastersApi.deleteList(l.key, { version: l.version, reason });
          delList.close();
          onDeleted();
          done(t('st.deleted'));
        }}
      />
      <ReasonDialog
        open={saveOrder.isOpen}
        title={t('ms.reorder')}
        confirmLabel={t('ms.reorder')}
        onClose={saveOrder.close}
        onConfirm={async (reason) => {
          await mastersApi.reorder(l.key, { ids: values.map((v) => v.id), reason });
          saveOrder.close();
          done(t('ms.reordered'));
        }}
      />
      {importDlg.isOpen && <ImportDialog list={l} onClose={importDlg.close} onDone={(r) => { importDlg.close(); done(t('ms.import.done', { created: r.created, updated: r.updated })); }} />}
    </Card>
    </div>
  );
}

function ValueRow({ v, index, count, canManage, onMove, onEdit, onToggle, onDelete }: { v: MasterValue; index: number; count: number; canManage: boolean; parent: string | null; onMove: (to: number) => void; onEdit: () => void; onToggle: () => void; onDelete: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: v.id, disabled: !canManage });
  const name = labelOf(v.labels, v.code);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('flex flex-wrap items-center gap-3 bg-surface px-3 py-2', isDragging && 'relative z-10 shadow-lg', !v.active && 'opacity-70')} data-testid={`ms-value-${v.code}`}>
      {canManage && (
        <button type="button" className="cursor-grab touch-none rounded p-1 text-ink-3 hover:bg-surface-2" aria-label={t('st.dragHandle', { name })} {...attributes} {...listeners}>
          <GripVertical className="h-4 w-4" aria-hidden />
        </button>
      )}
      <ColorSwatch color={v.color} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-ink-1">{name}</div>
        <div className="font-mono text-xs text-ink-3">{v.code}</div>
      </div>
      {v.isSystem && <Badge tone="blue">{t('st.system')}</Badge>}
      <ActiveBadge active={v.active} />
      {canManage && (
        <div className="flex items-center gap-0.5">
          <IconButton icon={ArrowUp} label={`${t('st.moveUp')}: ${name}`} size="sm" disabled={index === 0} onClick={() => onMove(index - 1)} />
          <IconButton icon={ArrowDown} label={`${t('st.moveDown')}: ${name}`} size="sm" disabled={index === count - 1} onClick={() => onMove(index + 1)} />
          <IconButton icon={Pencil} label={`${t('st.edit')}: ${name}`} size="sm" onClick={onEdit} data-testid={`ms-edit-${v.code}`} />
          <Button variant="ghost" size="xs" onClick={onToggle} data-testid={`ms-toggle-${v.code}`}>
            {v.active ? t('ms.deactivate') : t('ms.activate')}
          </Button>
          {!v.isSystem && <IconButton icon={Trash2} label={`${t('st.delete')}: ${name}`} size="sm" onClick={onDelete} data-testid={`ms-del-${v.code}`} />}
        </div>
      )}
    </li>
  );
}

function ValueDialog({ list, value, onClose, onSaved }: { list: MasterListDetail; value: MasterValue | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft(value?.labels));
  const [code, setCode] = useState(value?.code ?? '');
  const [codeTouched, setCodeTouched] = useState(Boolean(value));
  const [color, setColor] = useState(value?.color ?? '');
  const [meta, setMeta] = useState(value && Object.keys(value.metadata).length ? JSON.stringify(value.metadata, null, 2) : '');
  const [parentValueId, setParentValueId] = useState(value?.parentValueId ?? '');
  const parentValues = useStudioCached(`master-values:${list.parentListKey}`, () => mastersApi.values(list.parentListKey!, { includeInactive: false }), Boolean(list.parentListKey));
  const effCode = codeTouched ? code : keyFromLabel(labels.en, 64).toUpperCase();
  let metadata: Record<string, unknown> | undefined;
  let metaError: string | null = null;
  if (meta.trim()) {
    try {
      const m: unknown = JSON.parse(meta);
      if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('x');
      metadata = m as Record<string, unknown>;
    } catch {
      metaError = t('ms.metadata.invalid');
    }
  } else metadata = value ? {} : undefined;
  const missing = [...(!labels.en.trim() ? [t('st.labels.en')] : []), ...(!CODE_RE.test(effCode) ? [t('st.code')] : []), ...(metaError ? [t('ms.metadata')] : [])];
  return (
    <ReasonDialog
      open
      title={value ? t('ms.editValue') : t('ms.addValue')}
      confirmLabel={value ? t('st.save') : t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        const common = { labels: labelsBody(labels), color: color || null, ...(metadata !== undefined ? { metadata } : {}), ...(list.parentListKey ? { parentValueId: parentValueId || null } : {}), reason };
        if (value) await mastersApi.updateValue(list.key, value.id, { ...common, version: value.version });
        else await mastersApi.createValue(list.key, { ...common, code: effCode });
        onSaved(value ? t('st.saved') : t('ms.valueAdded'));
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="ms-value-labels" />
        <Field label={t('st.code')} hint={value ? undefined : t('st.key.hint')} required>
          <Input value={effCode} disabled={Boolean(value)} maxLength={64} onChange={(e) => { setCodeTouched(true); setCode(e.target.value); }} invalid={!CODE_RE.test(effCode) && codeTouched} data-testid="ms-value-code" />
        </Field>
        <Field label={t('st.color')}>
          <ColorInput value={color || tokenColor('--brand')} onChange={setColor} />
        </Field>
        {color && <Button variant="link" size="xs" onClick={() => setColor('')}>{t('st.noColor')}</Button>}
        {list.parentListKey && (
          <Field label={t('ms.parentValue')}>
            <Select value={parentValueId} onChange={setParentValueId} placeholder="—" options={(parentValues.data ?? []).map((p) => ({ value: p.id, label: labelOf(p.labels, p.code) }))} />
          </Field>
        )}
        <Field label={t('ms.metadata')} hint={t('ms.metadata.hint')} error={metaError}>
          <Textarea rows={3} className="font-mono text-xs" value={meta} onChange={(e) => setMeta(e.target.value)} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

function NewListDialog({ lists, onClose, onCreated }: { lists: MasterList[]; onClose: () => void; onCreated: (key: string) => void }) {
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft());
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [allowCustom, setAllowCustom] = useState(true);
  const [parent, setParent] = useState('');
  const effKey = keyTouched ? key : keyFromLabel(labels.en, 64);
  const missing = [...(!labels.en.trim() ? [t('st.labels.en')] : []), ...(!LIST_KEY_RE.test(effKey) ? [t('st.key')] : [])];
  return (
    <ReasonDialog
      open
      title={t('ms.newList')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        await mastersApi.createList({ key: effKey, labels: labelsBody(labels), allowCustom, parentListKey: parent || null, reason });
        invalidateStudio();
        toast.success(t('ms.created'));
        onCreated(effKey);
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="ms-list-labels" />
        <Field label={t('st.key')} hint={t('st.key.hint')} required>
          <Input value={effKey} maxLength={64} onChange={(e) => { setKeyTouched(true); setKey(e.target.value); }} data-testid="ms-list-key" />
        </Field>
        <Switch checked={allowCustom} onChange={setAllowCustom} label={t('ms.allowCustom')} description={t('ms.allowCustom.hint')} />
        <Field label={t('ms.parentList')} hint={t('ms.parentList.hint')}>
          <Select value={parent} onChange={setParent} placeholder={t('ms.parentList.none')} options={lists.map((l) => ({ value: l.key, label: labelOf(l.labels, l.key) }))} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

function ListSettingsDialog({ list, onClose, onSaved }: { list: MasterListDetail; onClose: () => void; onSaved: () => void }) {
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft(list.labels));
  const [desc, setDesc] = useState(list.description.en ?? '');
  const [allowCustom, setAllowCustom] = useState(list.allowCustom);
  return (
    <ReasonDialog
      open
      title={t('ms.editList')}
      confirmLabel={t('st.save')}
      onClose={onClose}
      canConfirm={Boolean(labels.en.trim())}
      missing={labels.en.trim() ? [] : [t('st.labels.en')]}
      onConfirm={async (reason) => {
        await mastersApi.updateList(list.key, { labels: labelsBody(labels), description: { ...list.description, en: desc.trim() }, allowCustom, version: list.version, reason });
        onSaved();
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="ms-settings-labels" />
        <Field label={t('ms.description')}>
          <Input value={desc} maxLength={300} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Switch checked={allowCustom} onChange={setAllowCustom} label={t('ms.allowCustom')} description={t('ms.allowCustom.hint')} />
      </div>
    </ReasonDialog>
  );
}

function ImportDialog({ list, onClose, onDone }: { list: MasterListDetail; onClose: () => void; onDone: (r: MasterImportResult) => void }) {
  const [csv, setCsv] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [check, setCheck] = useState<MasterImportResult | null>(null);
  const [checkError, setCheckError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setCheck(null);
    setCheckError(null);
    if (!f) return;
    if (f.size > 2_000_000) return setFileError(t('ms.import.tooLarge'));
    setFileError(null);
    void f.text().then(setCsv);
  };
  const runCheck = async () => {
    setBusy(true);
    setCheckError(null);
    try {
      setCheck(await mastersApi.importCsv(list.key, { csv, dryRun: true, reason: t('ms.import.check') }));
    } catch (e) {
      setCheckError(e);
    } finally {
      setBusy(false);
    }
  };
  const ready = Boolean(check && !check.errors.length && check.created + check.updated > 0);
  return (
    <ReasonDialog
      open
      title={t('ms.import.title')}
      description={t('ms.import.body')}
      confirmLabel={t('ms.import.run')}
      onClose={onClose}
      canConfirm={ready}
      missing={ready ? [] : [t('ms.import.check')]}
      onConfirm={async (reason) => {
        const r = await mastersApi.importCsv(list.key, { csv, dryRun: false, reason });
        if (r.errors.length) {
          setCheck(r);
          throw new Error(t('ms.import.errors', { n: r.errors.length }));
        }
        onDone(r);
      }}
    >
      <div className="space-y-3">
        <Field label={t('ms.import.file')} error={fileError}>
          <input type="file" accept=".csv,text/csv" onChange={onFile} className="block w-full text-sm" data-testid="ms-import-file" />
        </Field>
        <Button variant="secondary" size="sm" disabled={!csv || busy} loading={busy} onClick={() => void runCheck()} data-testid="ms-import-check">
          {t('ms.import.check')}
        </Button>
        <ActionError error={checkError} />
        {check && (
          <div data-testid="ms-import-result">
            <p className="text-sm text-ink-2">{t('ms.import.summary', { rows: check.rows, created: check.created, updated: check.updated, unchanged: check.unchanged })}</p>
            {!check.errors.length && check.created + check.updated === 0 && <p className="text-sm text-ink-3">{t('ms.import.noChanges')}</p>}
            {check.errors.length > 0 && (
              <Callout tone="danger" className="mt-2" title={t('ms.import.errors', { n: check.errors.length })}>
                <ul className="max-h-40 list-disc overflow-y-auto pl-4 text-xs">
                  {check.errors.slice(0, 50).map((e) => (
                    <li key={`${e.row}-${e.field}`}>{t('ms.import.row', { row: e.row, field: e.field, message: e.message })}</li>
                  ))}
                </ul>
              </Callout>
            )}
          </div>
        )}
      </div>
    </ReasonDialog>
  );
}
