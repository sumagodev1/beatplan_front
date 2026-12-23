/**
 * Records of a studio entity (PHASE6_CONTRACT §2 / §11.3 / §11.5): list with full-text search, state filter and keyset
 * paging; create / edit through the shared form renderer (server errors land on their fields); a detail drawer with
 * the values, the workflow (state, the actions the caller may run now, evidence, approval, history) and relations;
 * CSV export (scoped) and CSV import as a job with a dry-run preview and an error report. Every action is offered
 * from the server's `can` flags and `available` transitions — the server stays the judge of each call.
 */
import { humanize, useApprovalLabels } from '@/features/approvals/labels';
import { rememberUserName, useUserNames } from './userNames';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { Boxes, Download, FileUp, GitBranch, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import { fmtDateTimeIn, t } from '@/i18n';
import { ApiError } from '@/api/errors';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, DataTable, Dialog, Drawer, EmptyState, Field as FieldBox, FilterBar, IconButton, KeyValue, PageHeader, SearchInput, Select, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { ActionError, ErrorState, ExportButton, LoadingState, ReasonDialog, useDebounced, useDialog } from '@/features/platform/ui';
import { errorMessage } from '@/features/platform/errors';
import { cachedOptions, useOptionEpoch } from '@/features/forms/optionCache';
import { FormRenderer, type ResolvedOption, type Values } from '@/features/forms/FormRenderer';
import { UploadGuardMessage, useUploadGuard } from '@/features/forms/FileFields';
import { DetailValue, wideValue } from './DetailValue';
import type { Field, FieldError, FormSchema } from '@/features/forms/engine';
import { hierarchyApi } from '@/features/hierarchy/api';
import { orgAdminApi } from '@/features/platform/api';
import { toast } from '@/store/toast';
import { uuid } from '@/lib/utils';
import { formsApi, loadSourceOptions, recordsApi, RECORD_SORTABLE_TYPES, userNamesApi, type RecordQuery } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioEpoch } from './hooks';
import { loadOptions } from './publish';
import { displayValue, fieldLabel, fieldMap, sourcesOf, type OptionMaps } from './display';
import type { AvailableTransition, DataJob, EntityRecord, PublishedEntity, RecordWorkflowView, RelationDef } from './schemas';

/* ---------------- shared helpers ---------------- */
type Detail = { path?: string; code?: string; params?: Record<string, unknown> };
/** 400 VALIDATION_FAILED details as engine errors for the renderer (prefix such as `data.` stripped). */
export function serverFieldErrors(e: unknown, prefix = ''): FieldError[] {
  if (!(e instanceof ApiError) || e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return [];
  return (e.details as Detail[])
    .filter((d) => d.code && d.path)
    .map((d) => ({ path: prefix && d.path!.startsWith(prefix) ? d.path!.slice(prefix.length) : d.path!, code: d.code as FieldError['code'], params: d.params }));
}

const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * §11.7.2: titles of entity-lookup values that are not in the loaded option page (records beyond the first 100) come
 * from `GET /entities/:key/records?ids=` (scoped; unknown ids stay as they are). People: `GET /admin/users/names`.
 */
function useLookupTitles(fields: readonly Field[], records: readonly { data: Record<string, unknown> }[], maps: OptionMaps): OptionMaps {
  const [extra, setExtra] = useState<OptionMaps>({});
  const want = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const f of fields) {
      if (f.type !== 'lookup') continue;
      const src = sourcesOf([f])[0];
      if (!src?.startsWith('entity:') || src === 'entity:customer' || !maps[src]) continue;
      const known = new Set([...(maps[src] ?? []), ...(extra[src] ?? [])].map((o) => o.value));
      for (const r of records) for (const v of [r.data[f.key]].flat()) if (typeof v === 'string' && UUIDISH.test(v) && !known.has(v)) (out[src] ??= []).includes(v) || out[src].push(v);
    }
    return out;
  }, [fields, records, maps, extra]);
  const wantKey = JSON.stringify(want);
  useEffect(() => {
    let live = true;
    for (const [src, ids] of Object.entries(JSON.parse(wantKey) as Record<string, string[]>)) {
      const key = src.slice('entity:'.length);
      const load: Promise<ResolvedOption[]> =
        key === 'user'
          ? userNamesApi.names(ids).then((rows) => rows.map((u) => ({ value: u.id, label: u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name })))
          : recordsApi.byIds(key, ids).then((rows) => rows.map((r) => ({ value: r.id, label: r.title || r.id })));
      // ids that do not resolve are remembered as themselves, so they are not asked for again
      load.then(
        (rows) => live && setExtra((m) => ({ ...m, [src]: [...(m[src] ?? []), ...rows, ...ids.filter((id) => !rows.some((r) => r.value === id)).map((id) => ({ value: id, label: id }))] })),
        () => live && setExtra((m) => ({ ...m, [src]: [...(m[src] ?? []), ...ids.map((id) => ({ value: id, label: id }))] })),
      );
    }
    return () => {
      live = false;
    };
  }, [wantKey]);
  return useMemo(() => {
    if (!Object.keys(extra).length) return maps;
    const out: OptionMaps = { ...maps };
    for (const [src, rows] of Object.entries(extra)) out[src] = [...(maps[src] ?? []), ...(rows ?? []).filter((r) => r.label !== r.value)];
    return out;
  }, [maps, extra]);
}

/** Option lists of the fields' sources, from the shared option cache (code review L4). */
export function useOptionMaps(fields: readonly Field[]): OptionMaps {
  const sources = useMemo(() => sourcesOf(fields), [fields]);
  const [maps, setMaps] = useState<OptionMaps>({});
  const epoch = useOptionEpoch((s) => s.epoch);
  useEffect(() => {
    let live = true;
    for (const s of sources) cachedOptions(loadOptions, s).then((rows: ResolvedOption[]) => live && setMaps((m) => ({ ...m, [s]: rows })), () => undefined);
    return () => {
      live = false;
    };
  }, [sources, epoch]);
  return maps;
}

/**
 * State labels of the entity's workflow (code review M7, §11.10.1): the published workflow comes with the record-facing
 * entity read, so every record user — not only configurators — sees labels, colours and categories (retired states of
 * older versions included). No studio read.
 */
type StateInfo = { label: string; color: string | null; category?: string };
function useStateLabels(entity: PublishedEntity): Map<string, StateInfo> {
  return useMemo(() => new Map((entity.workflow?.states ?? []).map((s) => [s.code, { label: labelOf(s.labels, humanize(s.code)), color: s.color ?? null, category: s.category }])), [entity.workflow]);
}

export function StateBadge({ code, label, color }: { code: string | null; label?: string; color?: string | null }) {
  if (!code) return <span className="text-ink-3">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-ink-1" data-testid="state-badge" data-state={code}>
      <span className="h-2 w-2 rounded-full" style={{ background: color ?? 'var(--color-state-open)' }} aria-hidden />
      {label ?? code}
    </span>
  );
}

/* ---------------- workspace ---------------- */
export function RecordsWorkspace({ entityKey }: { entityKey: string }) {
  const ent = useStudioCached(`rt-entity:${entityKey}`, () => recordsApi.entity(entityKey));
  if (ent.error && !ent.data) {
    const notFound = ent.error instanceof ApiError && ent.error.status === 404;
    return (
      <>
        <PageHeader icon={Boxes} title={t('rec.title')} />
        {notFound ? <EmptyState icon={Boxes} title={t('rec.notFound', { key: entityKey })} description={t('rec.notFoundBody')} /> : <ErrorState error={ent.error} onRetry={ent.reload} />}
      </>
    );
  }
  if (!ent.data) return <LoadingState />;
  return <RecordsLoaded key={`${ent.data.key}:${ent.data.version}`} entity={ent.data} />;
}

function RecordsLoaded({ entity }: { entity: PublishedEntity }) {
  const def = entity.definition;
  const fields = useMemo(() => fieldMap(def.schema as FormSchema), [def.schema]);
  const columns = useMemo(() => (def.listColumns.length ? def.listColumns : [...fields.keys()].slice(0, 4)).map((k) => fields.get(k)).filter((f): f is Field => Boolean(f)), [def.listColumns, fields]);
  const loadedMaps = useOptionMaps(columns);
  const states = useStateLabels(entity);
  const epoch = useStudioEpoch((s) => s.epoch);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [state, setState] = useState('');
  // Phase 10 §11.2: column sort on the server (keyset pages per sort + order); none = newest change first.
  // UI review L8: the order is kept in the address (`?sort=<column>&order=asc|desc`), so reload and Back keep it.
  const [params, setParams] = useSearchParams();
  const sortKey = params.get('sort');
  const sort = useMemo(() => (sortKey ? { key: sortKey, dir: params.get('order') === 'desc' ? ('desc' as const) : ('asc' as const) } : null), [sortKey, params]);
  const setSort = (next: { key: string; dir: 'asc' | 'desc' } | null) => {
    const p = new URLSearchParams(params);
    if (next) {
      p.set('sort', next.key);
      p.set('order', next.dir);
    } else {
      p.delete('sort');
      p.delete('order');
    }
    setParams(p, { replace: true });
  };
  const sortParam = sort ? (sort.key === 'state' ? 'status' : sort.key.startsWith('f.') ? sort.key.slice(2) : sort.key) : undefined;
  const query: RecordQuery = { search: q || undefined, state: state || undefined, ...(sort ? { sort: sortParam, order: sort.dir } : {}) };
  const [extra, setExtra] = useState<{ items: EntityRecord[]; cursor: string | null; hasMore: boolean } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const first = useAsync(() => recordsApi.list(entity.key, query, null, 50), [entity.key, q, state, epoch, sortParam, sort?.dir]);
  useEffect(() => setExtra(null), [first.data]);
  const rows = [...(first.data?.items ?? []), ...(extra?.items ?? [])];
  const maps = useLookupTitles(columns, rows, loadedMaps);
  const hasMore = extra ? extra.hasMore : Boolean(first.data?.hasMore);
  const cursor = extra ? extra.cursor : (first.data?.nextCursor ?? null);
  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const p = await recordsApi.list(entity.key, query, cursor, 50);
      setExtra((x) => ({ items: [...(x?.items ?? []), ...p.items], cursor: p.nextCursor, hasMore: p.hasMore }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setMoreBusy(false);
    }
  };
  // Phase 10 §11.5: a notification link opens the record (`?record=<id>`); the drawer re-checks access. The open
  // record follows the address (UI review M2): a row click writes it, closing removes it, Back / links change it.
  const openId = params.get('record');
  const setOpenId = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next, { replace: !id });
  };
  const editor = useDialog<EntityRecord | 'new'>();
  const importer = useDialog();
  const title = labelOf(entity.pluralLabels, entity.key);
  const stateOptions = useMemo(() => {
    const codes = new Set([...states.keys(), ...rows.map((r) => r.stateKey).filter((s): s is string => Boolean(s)), ...(state ? [state] : [])]);
    return [{ value: '', label: t('rec.allStates') }, ...[...codes].map((c) => ({ value: c, label: states.get(c)?.label ?? humanize(c) }))];
  }, [states, rows, state]);
  // Keyset pages in the server's order (L7): a header click asks the server for another order (Phase 10 §11.2); the
  // title is not a stored field, and field types the server cannot order stay unsortable.
  const cols: Column<EntityRecord>[] = [
    { key: 'title', header: t('rec.record'), cell: (r) => <span className="font-medium text-ink-1">{r.title || r.id.slice(0, 8)}</span>, sortable: false },
    ...columns.map((f) => ({ key: `f.${f.key}`, header: fieldLabel(f), cell: (r: EntityRecord) => displayValue(f, r.data[f.key], maps), sortable: RECORD_SORTABLE_TYPES.has(f.type), hideBelow: 'md' as const })),
    ...(def.workflowKey ? [{ key: 'state', header: t('rec.state'), cell: (r: EntityRecord) => <span className="inline-flex items-center gap-1"><StateBadge code={r.stateKey} label={states.get(r.stateKey ?? '')?.label ?? humanize(r.stateKey)} color={states.get(r.stateKey ?? '')?.color} />{r.pendingApprovalRequestId && <Badge tone="amber">{t('rec.awaitingApproval')}</Badge>}</span>, sortable: true }] : []),
    { key: 'updatedAt', header: t('st.updated'), cell: (r) => fmtDateTimeIn(r.updatedAt), sortable: true, hideBelow: 'lg' },
  ];
  return (
    <>
      <PageHeader
        icon={Boxes}
        title={title}
        description={t('rec.subtitle', { name: labelOf(entity.labels, entity.key) })}
        actions={
          <div className="flex flex-wrap gap-2">
            {entity.can.export && <ExportButton onExport={() => recordsApi.exportCsv(entity.key, query)} fileName={`${entity.key}.csv`} testId="rec-export" />}
            {entity.can.import && <Button variant="secondary" icon={FileUp} onClick={() => importer.open(true)} data-testid="rec-import">{t('st.import')}</Button>}
            {entity.can.create && <Button icon={Plus} onClick={() => editor.open('new')} data-testid="rec-new">{t('rec.new', { name: labelOf(entity.labels, entity.key) })}</Button>}
          </div>
        }
      />
      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder={t('rec.search')} className="w-full sm:w-72" />
        {def.workflowKey && <Select value={state} onChange={setState} options={stateOptions} aria-label={t('rec.state')} data-testid="rec-state-filter" className="w-48" />}
        {/* L8: below md the sortable columns are hidden, so the order is picked here. */}
        <Select
          value={sort ? `${sort.key}:${sort.dir}` : ''}
          onChange={(v) => {
            const [key, dir] = v.split(':');
            setSort(key ? { key, dir: dir === 'desc' ? 'desc' : 'asc' } : null);
          }}
          options={[{ value: '', label: t('rec.sortDefault') }, ...cols.filter((c) => c.sortable === true).flatMap((c) => [{ value: `${c.key}:asc`, label: t('rec.sortAsc', { col: String(c.header) }) }, { value: `${c.key}:desc`, label: t('rec.sortDesc', { col: String(c.header) }) }])]}
          aria-label={t('rec.sortBy')}
          data-testid="rec-sort-select"
          className="w-full sm:w-56 md:hidden"
        />
      </FilterBar>
      {first.error && !first.data ? (
        <ErrorState error={first.error} onRetry={first.reload} />
      ) : !first.data ? (
        <LoadingState />
      ) : (
        <Card padded={false}>
          <DataTable
            rows={rows}
            columns={cols}
            rowKey={(r) => r.id}
            sortMode="server"
            sort={sort}
            onSortChange={setSort}
            onRowClick={(r) => setOpenId(r.id)}
            rowLabel={(r) => t('rec.open', { name: r.title || r.id })}
            // every loaded keyset page stays on screen ("Load more" appends); no client-side paging on top
            pageSize={Math.max(50, rows.length)}
            emptyTitle={q || state ? t('rec.noMatch') : t('rec.none', { name: title })}
            emptyDescription={q || state ? undefined : entity.can.create ? t('rec.noneBody') : undefined}
            footer={hasMore ? <div className="p-3 text-center"><Button variant="secondary" size="sm" loading={moreBusy} onClick={() => void loadMore()} data-testid="rec-more">{t('common.loadMore')}</Button></div> : undefined}
          />
        </Card>
      )}
      {openId && <RecordDrawer entity={entity} id={openId} states={states} onClose={() => setOpenId(null)} onEdit={(r) => editor.open(r)} />}
      {editor.item && <RecordEditor entity={entity} record={editor.item === 'new' ? null : editor.item} onClose={editor.close} onSaved={(r) => { editor.close(); invalidateStudio(); setOpenId(r.id); }} />}
      {importer.isOpen && <ImportDialog entity={entity} onClose={importer.close} />}
    </>
  );
}

/* ---------------- create / edit ---------------- */
function RecordEditor({ entity, record, onClose, onSaved }: { entity: PublishedEntity; record: EntityRecord | null; onClose: () => void; onSaved: (r: EntityRecord) => void }) {
  const def = entity.definition;
  const schema = def.schema as FormSchema;
  const [values, setValues] = useState<Values>(() => structuredClone(record?.data ?? {}));
  const [nodeId, setNodeId] = useState(record?.nodeId ?? '');
  const [ownerUserId, setOwner] = useState(record?.ownerUserId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [hasErrors, setHasErrors] = useState(false);
  const [tried, setTried] = useState(false);
  const [idem] = useState(() => uuid());
  const name = labelOf(entity.labels, entity.key);
  const recordCtx = useMemo(() => ({ data: { entityKey: entity.key, recordId: record?.id ?? null, state: record?.stateKey ?? null } }), [entity.key, record?.id, record?.stateKey]);
  const uploads = useUploadGuard();
  const save = async () => {
    setTried(true);
    if (!uploads.check() || hasErrors) return;
    setBusy(true);
    setError(null);
    setErrors([]);
    try {
      let saved: EntityRecord;
      if (record) {
        // PATCH merges: keys the form dropped are cleared with null.
        const data: Record<string, unknown> = { ...values };
        for (const k of Object.keys(record.data)) if (!(k in values) || values[k] === undefined) data[k] = null;
        saved = await recordsApi.update(entity.key, record.id, { data, ...(def.nodeTreeKey ? { nodeId: nodeId || null } : {}), ...(def.ownerMode === 'ASSIGNED' && ownerUserId ? { ownerUserId } : {}), version: record.version });
      } else {
        // §11.9.3: the numbered field is the server's — never sent on create.
        const data = { ...values };
        if (def.autoNumber) delete data[def.autoNumber.field];
        saved = await recordsApi.create(entity.key, { data, ...(def.nodeTreeKey && nodeId ? { nodeId } : {}), ...(def.ownerMode === 'ASSIGNED' && ownerUserId ? { ownerUserId } : {}) }, idem);
      }
      toast.success(record ? t('rec.updated') : t('rec.created'));
      onSaved(saved);
    } catch (e) {
      const fe = serverFieldErrors(e, 'data.');
      setErrors(fe);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={() => !busy && onClose()}
      width="lg"
      title={record ? t('rec.editTitle', { name: record.title || name }) : t('rec.new', { name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button loading={busy} onClick={() => void save()} data-testid="rec-save">{record ? t('st.save') : t('rec.create')}</Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="rec-editor">
        {record && record.lockedFields.length > 0 && <div data-testid="rec-locked-fields"><Callout tone="info">{record.lockedFields.includes('*') ? t('rec.lockedAll') : t('rec.lockedSome')}</Callout></div>}
        <FormRenderer schema={schema} values={values} onChange={setValues} loadOptions={loadOptions} showAllErrors={tried} serverErrors={errors} idPrefix="rec" onEvaluate={(ev) => setHasErrors(ev.errors.length > 0)} lockedFields={record?.lockedFields} autoNumberField={def.autoNumber?.field} context={recordCtx} onPendingChange={uploads.onPendingChange} />
        {def.nodeTreeKey && <NodePicker treeKey={def.nodeTreeKey} value={nodeId} onChange={setNodeId} />}
        {def.ownerMode === 'ASSIGNED' && <UserPicker label={t('rec.owner')} value={ownerUserId} onChange={setOwner} testId="rec-owner" />}
        <UploadGuardMessage message={uploads.message} />
        {tried && hasErrors && <Callout tone="danger">{t('rec.fixErrors')}</Callout>}
        <ActionError error={errors.length ? null : error} />
      </div>
    </Drawer>
  );
}

function NodePicker({ treeKey, value, onChange }: { treeKey: string; value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const nodes = useAsync(() => hierarchyApi.nodes(treeKey, { search: dq || undefined, status: 'ACTIVE' }, 1, 50), [treeKey, dq]);
  const opts = (nodes.data?.rows ?? []).map((n) => ({ value: n.id, label: n.name }));
  const known = useUserNames(value ? [value] : []);
  if (value && !opts.some((o) => o.value === value)) opts.unshift({ value, label: known.get(value) ?? t('rec.unknownPerson') });
  return (
    <FieldBox label={t('rec.node')} hint={t('rec.nodeHint')}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={setQ} placeholder={t('rec.nodeSearch')} className="sm:w-56" />
        <Select value={value} onChange={onChange} placeholder="—" options={opts} aria-label={t('rec.node')} data-testid="rec-node" />
      </div>
      {nodes.error ? <p className="mt-1 text-xs text-red-700">{t('rec.nodesFailed')}</p> : null}
    </FieldBox>
  );
}

export function UserPicker({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const users = useAsync(() => orgAdminApi.users({ search: dq || undefined, status: 'ACTIVE', pageSize: 50 }), [dq]);
  const opts = (users.data?.rows ?? []).map((u) => ({ value: u.id, label: u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name }));
  const known = useUserNames(value ? [value] : []);
  if (value && !opts.some((o) => o.value === value)) opts.unshift({ value, label: known.get(value) ?? t('rec.unknownPerson') });
  return (
    <FieldBox label={label}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={setQ} placeholder={t('rec.userSearch')} className="sm:w-56" />
        <Select
          value={value}
          onChange={(v) => {
            rememberUserName(v, opts.find((o) => o.value === v)?.label ?? '');
            onChange(v);
          }}
          placeholder="—"
          options={opts}
          aria-label={label}
          data-testid={testId}
        />
      </div>
    </FieldBox>
  );
}

/* ---------------- detail ---------------- */
type DrawerTab = 'details' | 'workflow' | 'relations';
function RecordDrawer({ entity, id, states, onClose, onEdit }: { entity: PublishedEntity; id: string; states: Map<string, StateInfo>; onClose: () => void; onEdit: (r: EntityRecord) => void }) {
  const epoch = useStudioEpoch((s) => s.epoch);
  const rec = useAsync(() => recordsApi.get(entity.key, id), [entity.key, id, epoch]);
  const def = entity.definition;
  const [tab, setTab] = useState<DrawerTab>(def.workflowKey ? 'workflow' : 'details');
  const del = useDialog();
  // The approvals inbox of the portal the records page is in (org or manager, §11.8).
  const portalBase = useLocation().pathname.startsWith('/mgr') ? '/mgr' : '/org';
  const r = rec.data;
  // §11.8.2 edit policy: records in a locked state category cannot be edited. The server sends the policy with the
  // published definition; the fallback only mirrors the server default for an older definition (UI hint — the server
  // refuses the edit either way, 409 RECORD_LOCKED).
  const lockedCats = def.editPolicy?.lockedCategories ?? SERVER_DEFAULT_LOCKED_CATEGORIES;
  const category = r?.stateKey ? states.get(r.stateKey)?.category : undefined;
  const stateLocked = Boolean(category && (lockedCats as string[]).includes(category));
  const tabs = [
    { key: 'details' as const, label: t('rec.tab.details') },
    ...(def.workflowKey ? [{ key: 'workflow' as const, label: t('rec.tab.workflow') }] : []),
    ...(def.relations.length ? [{ key: 'relations' as const, label: t('rec.tab.relations') }] : []),
  ];
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={r ? r.title || r.id.slice(0, 8) : t('rec.record')}
      description={labelOf(entity.labels, entity.key)}
      headerExtra={r && def.workflowKey ? <StateBadge code={r.stateKey} label={states.get(r.stateKey ?? '')?.label ?? humanize(r.stateKey)} color={states.get(r.stateKey ?? '')?.color} /> : undefined}
      footer={
        r ? (
          <>
            {entity.can.delete && <Button variant="danger" icon={Trash2} onClick={() => del.open(true)} data-testid="rec-delete">{t('st.delete')}</Button>}
            {entity.can.update && (
              <Button icon={Pencil} disabled={Boolean(r.pendingApprovalRequestId) || stateLocked} title={r.pendingApprovalRequestId ? t('rec.lockedByApproval') : stateLocked ? t('rec.lockedByState', { state: states.get(r.stateKey ?? '')?.label ?? r.stateKey ?? '' }) : undefined} onClick={() => onEdit(r)} data-testid="rec-edit">{t('st.edit')}</Button>
            )}
          </>
        ) : undefined
      }
    >
      {rec.error && !r ? (
        <ErrorState error={rec.error} onRetry={rec.reload} compact />
      ) : !r ? (
        <LoadingState />
      ) : (
        <div className="space-y-4" data-testid="rec-drawer">
          {r.pendingApprovalRequestId && (
            <Callout tone="warning" title={t('rec.awaitingApproval')}>
              {t('rec.awaitingBody')} <Link className="font-medium underline" to={`${portalBase}/approvals?request=${r.pendingApprovalRequestId}`}>{t('rec.openRequest')}</Link>
            </Callout>
          )}
          {stateLocked && entity.can.update && <div data-testid="rec-state-locked"><Callout tone="info">{t('rec.lockedByState', { state: states.get(r.stateKey ?? '')?.label ?? r.stateKey ?? '' })}</Callout></div>}
          {tabs.length > 1 && <Tabs items={tabs} value={tab} onChange={setTab} size="sm" />}
          {tab === 'details' && <RecordValues entity={entity} record={r} />}
          {tab === 'workflow' && <RecordWorkflow entity={entity} record={r} states={states} />}
          {tab === 'relations' && <RecordRelations entity={entity} record={r} />}
        </div>
      )}
      {r && (
        <ReasonDialog
          open={del.isOpen}
          tone="danger"
          title={t('rec.deleteTitle', { name: r.title || r.id.slice(0, 8) })}
          confirmLabel={t('st.delete')}
          onClose={del.close}
          onConfirm={async (reason) => {
            await recordsApi.remove(entity.key, r.id, { version: r.version, reason });
            del.close();
            toast.success(t('st.deleted'));
            invalidateStudio();
            onClose();
          }}
        >
          <p className="text-sm text-ink-2">{t('rec.deleteBody')}</p>
        </ReasonDialog>
      )}
    </Drawer>
  );
}

function RecordValues({ entity, record }: { entity: PublishedEntity; record: EntityRecord }) {
  const fields = useMemo(() => [...fieldMap(entity.definition.schema as FormSchema).values()], [entity.definition.schema]);
  const maps = useLookupTitles(fields, [record], useOptionMaps(fields));
  const shown = fields.filter((f) => record.data[f.key] !== undefined);
  return (
    <div className="space-y-3" data-testid="rec-values">
      {shown.length ? <KeyValue cols={2} items={shown.map((f) => ({ label: fieldLabel(f), value: <DetailValue f={f} value={record.data[f.key]} maps={maps} testId={`rec-value-${f.key}`} />, full: wideValue(f) }))} /> : <p className="text-sm text-ink-3">{t('rec.noValues')}</p>}
      <p className="text-xs text-ink-3">
        {t('rec.meta', { v: record.version, ev: record.entityVersion, at: fmtDateTimeIn(record.updatedAt) })}
      </p>
    </div>
  );
}

/* ---------------- workflow ---------------- */
function RecordWorkflow({ entity, record, states }: { entity: PublishedEntity; record: EntityRecord; states: Map<string, StateInfo> }) {
  const epoch = useStudioEpoch((s) => s.epoch);
  const view = useAsync(() => recordsApi.workflow(entity.key, record.id), [entity.key, record.id, record.version, epoch]);
  const [run, setRun] = useState<AvailableTransition | null>(null);
  const labels = useApprovalLabels();
  const v = view.data;
  if (view.error && !v) return <ErrorState error={view.error} onRetry={view.reload} compact />;
  if (!v) return <LoadingState />;
  const stateLabel = (code: string | null) => (code ? (states.get(code)?.label ?? (v.state?.code === code ? labelOf(v.state.labels, code) : humanize(code))) : '—');
  const actionLabel = (a: string) => labelOf(v.available.find((x) => x.action === a)?.labels, '') || labelOf(entity.workflow?.transitions.find((x) => x.action === a)?.labels, '') || labels.action(entity.key, a);
  return (
    <div className="space-y-4" data-testid="rec-workflow">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-3">{t('rec.state')}:</span>
        {v.state ? <StateBadge code={v.state.code} label={labelOf(v.state.labels, v.state.code)} color={v.state.color} /> : <span>—</span>}
        {v.workflowVersion && <Badge>{t('rec.wfVersion', { n: v.workflowVersion })}</Badge>}
      </div>
      <section aria-labelledby="rec-actions-h">
        <h3 id="rec-actions-h" className="mb-2 text-sm font-semibold text-ink-1">{t('rec.actions')}</h3>
        {v.pendingApprovalRequestId ? (
          <p className="text-sm text-ink-3">{t('rec.actionsLocked')}</p>
        ) : v.available.length ? (
          <div className="flex flex-wrap gap-2" data-testid="rec-transitions">
            {v.available.map((a) => (
              <Button key={a.action} variant="secondary" icon={GitBranch} onClick={() => setRun(a)} data-testid={`rec-tr-${a.action}`}>
                {labelOf(a.labels, a.action)}
                {a.needsApproval && <Badge tone="amber" className="ml-1">{t('rec.needsApproval')}</Badge>}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-3">{t('rec.noActions')}</p>
        )}
      </section>
      <section aria-labelledby="rec-history-h">
        <h3 id="rec-history-h" className="mb-2 text-sm font-semibold text-ink-1">{t('rec.history')}</h3>
        {v.history.length ? (
          <div data-testid="rec-history">
            <Timeline
              items={v.history.map((h) => ({
                id: h.id,
                title: `${actionLabel(h.action)} · ${stateLabel(h.fromState)} → ${stateLabel(h.toState)}`,
                body: [t(`rec.outcome.${h.outcome}` as 'rec.outcome.APPLIED'), h.comment].filter(Boolean).join(' — '),
                meta: `${h.actorName ?? '—'} · ${fmtDateTimeIn(h.createdAt)}`,
                tone: h.outcome === 'REJECTED' || h.outcome === 'CANCELLED' ? 'red' : h.outcome === 'PENDING_APPROVAL' ? 'amber' : 'green',
              }))}
            />
          </div>
        ) : (
          <p className="text-sm text-ink-3">{t('rec.noHistory')}</p>
        )}
      </section>
      {run && <TransitionDialog entity={entity} record={record} view={v} transition={run} toLabel={stateLabel(run.to)} onClose={() => setRun(null)} />}
    </div>
  );
}

/**
 * Evidence the transition asks for, rendered by the same form renderer (geo / comment). Photos and signatures are
 * file ids since §11.8.3 and the upload API comes in Phase 9, so on the web they are captured in the mobile app.
 */
function evidenceSchema(a: AvailableTransition): FormSchema {
  const ev = a.evidence;
  const L = (en: string) => ({ en });
  const fields: Field[] = [];
  if (ev.gps) fields.push({ key: 'gps', type: 'geo', labels: L(t('rec.ev.gps')), help: L(t('rec.ev.gpsHint')), required: true });
  fields.push({ key: 'comment', type: 'longtext', labels: L(a.reasonRequired ? t('rec.ev.reason') : t('rec.ev.comment')), required: Boolean(ev.comment || a.reasonRequired), maxLength: 2000 });
  return { schemaVersion: 1, fields };
}

export function TransitionDialog({ entity, record, view, transition, toLabel, onClose }: { entity: PublishedEntity; record: EntityRecord; view: RecordWorkflowView; transition: AvailableTransition; toLabel: string; onClose: () => void }) {
  const schema = useMemo(() => evidenceSchema(transition), [transition]);
  const formKey = typeof transition.evidence.form === 'string' ? transition.evidence.form : null;
  const form = useAsync(formKey ? () => formsApi.published(formKey) : null, [formKey]);
  const [ev, setEvRaw] = useState<Values>({});
  // When the location was taken (the server needs accuracy + capturedAt, §11.8.3).
  const [gpsAt, setGpsAt] = useState<string | null>(null);
  const setEv = (x: Values) => {
    if (x.gps !== ev.gps) setGpsAt(x.gps ? new Date().toISOString() : null);
    setEvRaw(x);
  };
  const mobileOnly = Boolean(transition.evidence.photo || transition.evidence.signature);
  const gps = ev.gps as { lat: number; lng: number; accuracy?: number } | undefined;
  const gpsNoAccuracy = Boolean(transition.evidence.gps && gps && typeof gps.accuracy !== 'number');
  const [fv, setFv] = useState<Values>({});
  const [evBad, setEvBad] = useState(false);
  const [fvBad, setFvBad] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [formErrors, setFormErrors] = useState<FieldError[]>([]);
  // One operation id per dialog: a retried submit replays the first result (§11.5).
  const [operationId] = useState(() => uuid());
  const uploads = useUploadGuard();
  const submit = async () => {
    setTried(true);
    if (!uploads.check() || mobileOnly || evBad || gpsNoAccuracy || (formKey && (fvBad || !form.data))) return;
    setBusy(true);
    setError(null);
    setFormErrors([]);
    try {
      const evidence = gps && typeof gps.accuracy === 'number' ? { gps: { lat: gps.lat, lng: gps.lng, accuracy: gps.accuracy, capturedAt: gpsAt ?? new Date().toISOString() } } : {};
      const comment = typeof ev.comment === 'string' ? ev.comment.trim() : '';
      const res = await recordsApi.transition(entity.key, record.id, {
        transition: transition.action,
        operationId,
        version: record.version,
        ...(comment ? { comment } : {}),
        ...(Object.keys(evidence).length ? { evidence } : {}),
        ...(formKey ? { formValues: fv } : {}),
      });
      toast.success(res.outcome === 'PENDING_APPROVAL' ? t('rec.sentForApproval') : t('rec.moved', { state: toLabel }));
      invalidateStudio();
      onClose();
    } catch (e) {
      setFormErrors(serverFieldErrors(e, 'formValues.'));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const missing = error instanceof ApiError && error.code === 'EVIDENCE_REQUIRED' ? ((error.details as { missing?: string[] })?.missing ?? []) : [];
  // Code review L5: the record moved on (another edit, or it now waits for approval) — a retry with the version this
  // dialog holds can only fail again, so offer a reload instead.
  const stale = isStaleRecord(error);
  const reload = () => {
    invalidateStudio();
    onClose();
  };
  return (
    <ReasonlessDialog
      title={t('rec.runTitle', { action: labelOf(transition.labels, transition.action) })}
      busy={busy}
      confirmLabel={stale ? t('rec.reloadRecord') : transition.needsApproval ? t('rec.sendForApproval') : labelOf(transition.labels, transition.action)}
      onClose={stale ? reload : onClose}
      onConfirm={stale ? reload : () => void submit()}
      confirmDisabled={mobileOnly && !stale}
    >
      <div className="space-y-3" data-testid="transition-dialog">
        <p className="text-sm text-ink-2">{t('rec.runBody', { from: view.state ? labelOf(view.state.labels, view.state.code) : '—', to: toLabel })}</p>
        {transition.needsApproval && <Callout tone="info" title={t('rec.needsApproval')}>{t('rec.needsApprovalBody')}</Callout>}
        {mobileOnly && (
          <div data-testid="transition-mobile-only">
            <Callout tone="warning" title={t('rec.ev.mobileOnlyTitle')}>
              {t('rec.ev.mobileOnly', { what: [transition.evidence.photo ? t('rec.ev.photo') : '', transition.evidence.signature ? t('rec.ev.signature') : ''].filter(Boolean).join(', ') })}
            </Callout>
          </div>
        )}
        <FormRenderer schema={schema} values={ev} onChange={setEv} showAllErrors={tried} idPrefix="ev" onEvaluate={(x) => setEvBad(x.errors.length > 0)} />
        {tried && gpsNoAccuracy && <p className="text-sm text-red-700" role="alert" data-testid="transition-gps-accuracy">{t('rec.ev.gpsNeedsDevice')}</p>}
        {formKey && (
          <fieldset className="rounded-lg border border-line p-3" data-testid="transition-form">
            <legend className="px-1 text-sm font-medium text-ink-1">{form.data ? labelOf(form.data.labels, formKey) : t('rec.ev.form')}</legend>
            {form.error ? <ErrorState error={form.error} onRetry={form.reload} compact /> : !form.data ? <LoadingState /> : <FormRenderer schema={form.data.schema} values={fv} onChange={setFv} loadOptions={loadOptions} showAllErrors={tried} serverErrors={formErrors} idPrefix="evf" onEvaluate={(x) => setFvBad(x.errors.length > 0)} onPendingChange={uploads.onPendingChange} />}
          </fieldset>
        )}
        <UploadGuardMessage message={uploads.message} />
        {missing.length > 0 && <Callout tone="danger" title={t('err.EVIDENCE_REQUIRED')}>{missing.map((m) => t(`rec.ev.${m}` as 'rec.ev.photo')).join(', ')}</Callout>}
        {stale ? (
          <div data-testid="transition-stale">
            <Callout tone="warning" title={t('rec.staleTitle')}>{errorMessage(error)}</Callout>
          </div>
        ) : (
          !missing.length && !formErrors.length && <ActionError error={error} />
        )}
      </div>
    </ReasonlessDialog>
  );
}

/** 409 CONFLICT VERSION_CONFLICT / PENDING_APPROVAL: the dialog's record version is out of date. */
export function isStaleRecord(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'CONFLICT' && ['VERSION_CONFLICT', 'PENDING_APPROVAL'].includes(String((e.details as { reason?: string } | undefined)?.reason));
}

/** Server default of `editPolicy.lockedCategories` (§11.8.2) — only for a definition published without a policy. */
const SERVER_DEFAULT_LOCKED_CATEGORIES = ['DONE', 'CANCELLED'] as const;

/** A dialog with Cancel / confirm (no audit reason: transitions carry their own comment). */
function ReasonlessDialog({ title, confirmLabel, busy, onClose, onConfirm, confirmDisabled, children }: { title: string; confirmLabel: string; busy: boolean; onClose: () => void; onConfirm: () => void; confirmDisabled?: boolean; children: ReactNode }) {
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={title}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={confirmDisabled} onClick={onConfirm} data-testid="transition-confirm">{confirmLabel}</Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/* ---------------- relations ---------------- */
function RecordRelations({ entity, record }: { entity: PublishedEntity; record: EntityRecord }) {
  const epoch = useStudioEpoch((s) => s.epoch);
  const rels = useAsync(() => recordsApi.relations(entity.key, record.id), [entity.key, record.id, epoch]);
  const [adding, setAdding] = useState<RelationDef | null>(null);
  if (rels.error && !rels.data) return <ErrorState error={rels.error} onRetry={rels.reload} compact />;
  if (!rels.data) return <LoadingState />;
  return (
    <div className="space-y-4" data-testid="rec-relations">
      {entity.definition.relations.map((d) => {
        const mine = rels.data!.filter((x) => x.relationKey === d.key);
        const full = d.cardinality === 'ONE' && mine.length > 0;
        return (
          <section key={d.key} aria-label={labelOf(d.labels, d.key)} className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink-1">{labelOf(d.labels, d.key)} <span className="text-xs font-normal text-ink-3">({d.cardinality === 'ONE' ? t('rec.relOne') : t('rec.relMany')})</span></h3>
              {entity.can.update && !full && <Button size="xs" variant="secondary" icon={Link2} onClick={() => setAdding(d)} data-testid={`rel-add-${d.key}`}>{t('rec.relAdd')}</Button>}
            </div>
            {mine.length ? (
              <ul className="space-y-1">
                {mine.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{x.toTitle ?? x.toId}</span>
                    {entity.can.update && (
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        label={t('rec.relRemove', { name: x.toTitle ?? x.toId })}
                        onClick={async () => {
                          try {
                            await recordsApi.removeRelation(entity.key, record.id, x.id);
                            invalidateStudio();
                          } catch (e) {
                            toast.error(errorMessage(e));
                          }
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">{t('rec.relNone')}</p>
            )}
          </section>
        );
      })}
      {adding && <AddRelationDialog entity={entity} record={record} rel={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function AddRelationDialog({ entity, record, rel, onClose }: { entity: PublishedEntity; record: EntityRecord; rel: RelationDef; onClose: () => void }) {
  const [toId, setToId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const opts = useAsync(() => loadSourceOptions(`entity:${rel.target}`), [rel.target]);
  const options = (opts.data ?? []).filter((o) => o.value !== record.id).map((o) => ({ value: o.value, label: labelOf(o.labels, o.value) }));
  return (
    <ReasonlessDialog
      title={t('rec.relAddTitle', { name: labelOf(rel.labels, rel.key) })}
      confirmLabel={t('rec.relAdd')}
      busy={busy}
      onClose={onClose}
      onConfirm={async () => {
        if (!toId) return setError(new Error(t('rec.relPick')));
        setBusy(true);
        try {
          await recordsApi.addRelation(entity.key, record.id, { relationKey: rel.key, toId });
          invalidateStudio();
          onClose();
        } catch (e) {
          setError(e);
        } finally {
          setBusy(false);
        }
      }}
    >
      <FieldBox label={t('rec.relTarget')} required>
        {opts.error ? <ErrorState error={opts.error} compact /> : <Select value={toId} onChange={setToId} placeholder="—" options={options} aria-label={t('rec.relTarget')} data-testid="rel-target" />}
      </FieldBox>
      {!opts.loading && !options.length && <p className="mt-2 text-xs text-ink-3">{t('rec.relNoTargets')}</p>}
      <ActionError error={error} />
    </ReasonlessDialog>
  );
}

/* ---------------- import ---------------- */
function csvOfErrors(job: DataJob): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ['row,path,code', ...job.result.errors.map((e) => [String(e.row), esc(e.path), e.code].join(','))].join('\n');
}

function ImportDialog({ entity, onClose }: { entity: PublishedEntity; onClose: () => void }) {
  const [csv, setCsv] = useState('');
  const [check, setCheck] = useState<DataJob | null>(null);
  const [done, setDone] = useState<DataJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fields = useMemo(() => [...fieldMap(entity.definition.schema as FormSchema).keys()], [entity.definition.schema]);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const job = await recordsApi.import(entity.key, { csv, dryRun });
      if (dryRun) setCheck(job);
      else {
        setDone(job);
        if (!job.result.errors.length && !job.dryRun) {
          toast.success(t('rec.imp.done', { n: job.result.created }));
          invalidateStudio();
        }
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const job = done ?? check;
  const canImport = Boolean(check && !check.result.errors.length && check.result.rows > 0 && !done);
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('rec.imp.title', { name: labelOf(entity.pluralLabels, entity.key) })}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{done ? t('common.close') : t('common.cancel')}</Button>
          {!done && <Button variant="secondary" loading={busy && !check} disabled={!csv.trim()} onClick={() => void run(true)} data-testid="imp-check">{t('rec.imp.check')}</Button>}
          {!done && <Button loading={busy && Boolean(check)} disabled={!canImport} onClick={() => void run(false)} data-testid="imp-run">{t('rec.imp.run')}</Button>}
        </>
      }
    >
      <div className="space-y-3" data-testid="import-dialog">
        <p className="text-sm text-ink-2">{t('rec.imp.body')}</p>
        <p className="font-mono text-xs text-ink-3">{['node_id', 'owner_user_id', ...fields].join(',')}</p>
        <FieldBox label={t('rec.imp.file')}>
          <input
            type="file"
            accept=".csv,text/csv"
            className="text-sm"
            aria-label={t('rec.imp.file')}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                setCsv(await f.text());
                setCheck(null);
                setDone(null);
              }
            }}
          />
        </FieldBox>
        <FieldBox label={t('rec.imp.paste')} htmlFor="imp-csv">
          <Textarea id="imp-csv" rows={6} value={csv} onChange={(e) => { setCsv(e.target.value); setCheck(null); setDone(null); }} className="font-mono text-xs" data-testid="imp-csv" />
        </FieldBox>
        {job && (
          <div data-testid="imp-result" className="space-y-2">
            <p className="text-sm">
              {done && !done.dryRun ? t('rec.imp.created', { n: done.result.created, rows: done.result.rows }) : t('rec.imp.checked', { rows: job.result.rows, errors: job.result.errors.length })}
            </p>
            {job.result.errors.length > 0 && (
              <>
                <Callout tone="danger" title={t('rec.imp.errors', { n: job.result.errors.length })}>{t('rec.imp.nothingWritten')}</Callout>
                <ul className="max-h-48 overflow-y-auto text-xs" data-testid="imp-errors">
                  {job.result.errors.slice(0, 200).map((e, i) => (
                    <li key={i} className="font-mono">{t('rec.imp.errRow', { row: e.row, path: e.path, code: e.code })}</li>
                  ))}
                </ul>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={Download}
                  onClick={() => {
                    const url = URL.createObjectURL(new Blob([csvOfErrors(job)], { type: 'text/csv' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${entity.key}-import-errors.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  data-testid="imp-report"
                >
                  {t('rec.imp.report')}
                </Button>
              </>
            )}
          </div>
        )}
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}
