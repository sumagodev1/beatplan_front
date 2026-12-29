/**
 * OA-10 Customer list and OA-11 Customer create / edit (PHASE7_CONTRACT §11.5; field names §11.0) on the API: filters
 * kept in the URL (search, status, territory inline; verification, type, class, category, priority, assigned person,
 * unassigned under "More filters"), server paging, server sort (`?sort=` name / code / last change — the server's
 * fixed direction per key) and data scope, CSV / Excel export of the filtered list (Phase 11 §6.9: one Export dialog —
 * the direct download up to the server's `syncMaxRows`, a background job above it; scope-limited by the server), bulk reassignment with an impact preview (Idempotency-Key), and the create /
 * edit form with contacts, flat address, location (typed or picked on the map), master lists and the organization's
 * custom fields. A suspected duplicate (409 DUPLICATE_SUSPECTED) opens a dialog with each candidate's address,
 * territory, assignee and distance: open the existing customer, or save anyway with a reason from the
 * `duplicate_override_reason` master (one review row per candidate). Candidates outside the caller's scope come back
 * redacted (§11.8.1) and are shown as "a similar customer you can't see". Status labels / "active" come from the
 * customer_status master (metadata.active) or the server's `active`; verification filter options from the published
 * customer_verification workflow (§11.8.4).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowRightLeft, Copy, Download, EyeOff, MapPin, Plus, SlidersHorizontal, Store, Trash2, Upload, X } from 'lucide-react';
import { ListExportDialog } from '@/features/insights/exports/ListExportDialog';
import type { CustomerExportFilters } from '@/features/insights/exports/schemas';
import { t, type MessageKey } from '@/i18n';
import { humanize } from '@/lib/format';
import { useTerm } from '@/hooks';
import { Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Select, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { UploadGuardMessage, useUploadGuard } from '@/features/forms/FileFields';
import type { FieldError } from '@/features/forms/engine';
import { loadOptions } from '@/features/studio/publish';
import { serverFieldErrors } from '@/features/studio/RecordsWorkspace';
import { invalidateStudio, labelOf, useStudioCached } from '@/features/studio/hooks';
import { masterOptionsApi } from '@/features/studio/api';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { useAsync } from '@/auth/hooks';
import { hierarchyApi } from '@/features/hierarchy/api';
import { toast } from '@/store/toast';
import { ApiError } from '@/api';
import { customersApi, type CustomerInput, type CustomerQuery, type ReassignBody } from './api';
import { isOutOfScope, type ContactInput, type CustomerDetail, type CustomerRow, type DuplicateCandidate, type Impact } from './schemas';
import { useCustomSchema } from './Employees';
import { CodePill, ImpactDialog, MasterSelect, PersonSelect, TerritorySelect, useCloseGuard, useMaster, useOrgFormat, useP7, verificationTone } from './ui';

/** Sort keys the server orders by (fixed direction each: name / code ascending, last change newest first). */
const SORTS = { name: 'asc', code: 'asc', updatedAt: 'desc' } as const;
type SortKey = keyof typeof SORTS;
const isSortKey = (k: string): k is SortKey => Object.prototype.hasOwnProperty.call(SORTS, k);
/** Filters that live under "More filters" (URL keys). */
const MORE_FILTERS = ['verification', 'type', 'class', 'category', 'priority', 'user', 'unassigned'] as const;

/** `CustomerRow.active` (§11.8.4, computed by the server) when sent; else the customer_status master's metadata.active. */
export const rowActive = (c: { status: string }, isActive: (code: string) => boolean) => {
  const a = (c as { active?: unknown }).active;
  return typeof a === 'boolean' ? a : isActive(c.status);
};

/** The verification states of the published customer_verification workflow (empty: no workflow / older server). */
function useVerificationStates(enabled = true) {
  const res = useStudioCached('p7-cust-ver-states', () => customersApi.verificationStates(), enabled);
  return useMemo(() => {
    const states = [...(res.data ?? [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    return { states, options: states.map((s) => ({ value: s.code, label: labelOf(s.labels, s.code) })) };
  }, [res.data]);
}

export default function CustomersPage() {
  const p = useP7();
  const term = useTerm();
  const fmt = useOrgFormat();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 300);
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const [names, setNames] = useState<{ node?: string | null; user?: string | null }>({});
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reassigning, setReassigning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const moreCount = MORE_FILTERS.filter((k) => f(k)).length;
  const [more, setMore] = useState(moreCount > 0);
  const cls = useMaster('customer_class');
  const cat = useMaster('customer_category');
  const typ = useMaster('customer_type');
  const pri = useMaster('priority');
  const st = useMaster('customer_status');
  const ver = useVerificationStates(p.customerView);
  const sortKey: SortKey = isSortKey(f('sort')) ? (f('sort') as SortKey) : 'name';
  const query: Omit<CustomerQuery, 'page' | 'pageSize' | 'sort'> = {
    q: dq || undefined,
    status: f('status') || undefined,
    verificationStatus: f('verification') || undefined,
    type: f('type') || undefined,
    customerClass: f('class') || undefined,
    category: f('category') || undefined,
    priority: f('priority') || undefined,
    territoryNodeId: f('node') || undefined,
    assignedUserId: f('user') || undefined,
    unassigned: f('unassigned') === 'true' ? ('true' as const) : undefined,
  };
  // After a reload the territory of the address has no name yet: the export dialog asks for it (never a raw id; a
  // person without a name shows as "Selected", as in the filter itself).
  const exportNode = useAsync(exporting && f('node') && !names.node ? () => hierarchyApi.node(f('node')) : null, [exporting, f('node'), names.node]);
  // Phase 11 §6.9: the filters in force for a background export — the list's own query is the server's filter type.
  const exportFilters: CustomerExportFilters = Object.fromEntries(Object.entries(query).filter((e) => e[1] !== undefined && e[1] !== '')) as typeof query;
  // … and in words, for the export dialog.
  const exportFilterWords = [
    dq ? { label: t('insights.export.f.search'), value: dq } : null,
    f('status') ? { label: t('p7.status'), value: st.label(f('status')) } : null,
    f('node') ? { label: term.territory, value: names.node ?? exportNode.data?.name ?? t('p7.selected') } : null,
    f('verification') ? { label: t('p7.cust.verification'), value: f('verification') === 'NONE' ? t('p7.cust.verificationNone') : (ver.options.find((o) => o.value === f('verification'))?.label ?? f('verification')) } : null,
    f('type') ? { label: t('p7.cust.type'), value: typ.label(f('type')) } : null,
    f('class') ? { label: t('p7.cust.class'), value: cls.label(f('class')) } : null,
    f('category') ? { label: t('p7.cust.category'), value: cat.label(f('category')) } : null,
    f('priority') ? { label: t('p7.cust.priority'), value: pri.label(f('priority')) } : null,
    f('user') ? { label: t('p7.cust.assigned'), value: names.user ?? t('p7.selected') } : null,
    f('unassigned') === 'true' ? { label: t('p7.cust.unassigned'), value: t('insights.export.f.yes') } : null,
  ].filter((x): x is { label: string; value: string } => x !== null);
  const list = usePaged(p.customerView ? (pg) => customersApi.list({ ...query, sort: sortKey, page: pg, pageSize: 25 }) : null, [JSON.stringify(query), sortKey], [page, setPage]);
  if (!p.customerView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.record.view' } }} />;
  const rows = list.data?.rows ?? [];
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const cols: Column<CustomerRow>[] = [
    ...(p.customerReassign
      ? [
          {
            key: 'sel',
            header: <Checkbox className="min-h-8 min-w-8 items-center justify-center" checked={allOnPage} onChange={(on) => setSelected((s) => new Set(on ? [...s, ...rows.map((r) => r.id)] : [...s].filter((id) => !rows.some((r) => r.id === id))))} aria-label={t('p7.cust.selectPage')} />,
            cell: (c: CustomerRow) => (
              <span onClick={(e) => e.stopPropagation()}>
                <Checkbox className="min-h-8 min-w-8 items-center justify-center" checked={selected.has(c.id)} onChange={(on) => toggle(c.id, on)} aria-label={t('p7.cust.select', { name: c.name })} />
              </span>
            ),
          } satisfies Column<CustomerRow>,
        ]
      : []),
    {
      key: 'name',
      header: t('p7.name'),
      sortable: true,
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink-1">{c.name}</p>
          <p className="font-mono text-[12px] whitespace-nowrap text-ink-3 lg:hidden">{c.code}</p>
        </div>
      ),
    },
    { key: 'code', header: t('p7.cust.code'), sortable: true, cell: (c) => <span className="font-mono text-[12px] whitespace-nowrap">{c.code ?? '—'}</span>, hideBelow: 'lg' },
    { key: 'class', header: t('p7.cust.class'), cell: (c) => cls.label(c.customerClass), hideBelow: 'md' },
    { key: 'territory', header: term.territory, cell: (c) => c.territoryName ?? '—', hideBelow: 'md' },
    { key: 'assigned', header: t('p7.cust.assigned'), cell: (c) => c.assignedUserName ?? '—', hideBelow: 'lg' },
    { key: 'city', header: t('p7.cust.city'), cell: (c) => c.city ?? '—', hideBelow: 'xl' },
    {
      key: 'verification',
      header: t('p7.cust.verification'),
      cell: (c) => (c.verificationStatus ? <CodePill code={c.verificationStatus} labels={c.verificationLabels} tone={verificationTone(c.verificationCategory)} /> : <span className="text-xs text-ink-3">{t('p7.cust.verificationNotRequired')}</span>),
      hideBelow: 'lg',
    },
    { key: 'status', header: t('p7.status'), cell: (c) => <CodePill code={c.status} labels={c.statusLabels} tone={rowActive(c, st.isActive) ? 'green' : 'neutral'} /> },
    { key: 'updatedAt', header: t('p7.cust.updated'), sortable: true, cell: (c) => <span className="text-xs whitespace-nowrap text-ink-3">{fmt.dateTime(c.updatedAt)}</span>, hideBelow: 'xl' },
  ];
  return (
    <>
      <PageHeader
        icon={Store}
        title={term.customers}
        description={t('p7.cust.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.customerExport && (
              <Button icon={Download} onClick={() => setExporting(true)} data-testid="p7-cust-export">
                {t('insights.export.dialog.open')}
              </Button>
            )}
            {p.customerImport && (
              <Button icon={Upload} onClick={() => navigate('/org/imports?kind=CUSTOMER')} data-testid="p7-cust-import">
                {t('p7.import.title')}
              </Button>
            )}
            {p.customerCreate && (
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p7-cust-add">
                {t('p7.cust.add')}
              </Button>
            )}
          </div>
        }
      />
      <FilterBar className="items-end">
        <SearchInput value={q} onChange={(v) => { setQ(v); setF('q', v); }} placeholder={t('p7.cust.search')} className="w-full sm:w-80" />
        <Select selectSize="sm" className="w-40" aria-label={t('p7.status')} value={f('status')} onChange={(v) => setF('status', v)} placeholder={t('p7.allStatuses')} options={st.options} data-testid="p7-cust-filter-status" />
        <div className="w-full sm:w-auto">
          <TerritorySelect label={term.territory} value={f('node') || null} name={names.node} onChange={(id, n) => { setNames((x) => ({ ...x, node: n })); setF('node', id ?? ''); }} testId="p7-cust-node" />
        </div>
        <Button size="sm" variant="ghost" icon={SlidersHorizontal} aria-expanded={more} aria-controls="p7-cust-more" onClick={() => setMore((x) => !x)} data-testid="p7-cust-more-toggle">
          {more ? t('p7.cust.lessFilters') : moreCount ? t('p7.cust.moreFiltersN', { n: moreCount }) : t('p7.cust.moreFilters')}
        </Button>
      </FilterBar>
      {more && (
        <div id="p7-cust-more" className="mt-3 grid items-end gap-3 rounded-xl border border-line bg-surface p-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="p7-cust-more">
          {ver.options.length > 0 && (
            <Field label={t('p7.cust.verification')}>
              <Select selectSize="sm" value={f('verification')} onChange={(v) => setF('verification', v)} placeholder={t('p7.cust.anyVerification')} options={[...ver.options, { value: 'NONE', label: t('p7.cust.verificationNone') }]} data-testid="p7-cust-filter-verification" />
            </Field>
          )}
          <Field label={t('p7.cust.type')}>
            <Select selectSize="sm" value={f('type')} onChange={(v) => setF('type', v)} placeholder={t('p7.cust.anyType')} options={typ.options} />
          </Field>
          <Field label={t('p7.cust.class')}>
            <Select selectSize="sm" value={f('class')} onChange={(v) => setF('class', v)} placeholder={t('p7.cust.anyClass')} options={cls.options} />
          </Field>
          <Field label={t('p7.cust.category')}>
            <Select selectSize="sm" value={f('category')} onChange={(v) => setF('category', v)} placeholder={t('p7.cust.anyCategory')} options={cat.options} />
          </Field>
          <Field label={t('p7.cust.priority')}>
            <Select selectSize="sm" value={f('priority')} onChange={(v) => setF('priority', v)} placeholder={t('p7.cust.anyPriority')} options={pri.options} />
          </Field>
          <div className="sm:col-span-2">
            <PersonSelect label={t('p7.cust.assigned')} value={f('user') || null} name={names.user} onChange={(id, n) => { setNames((x) => ({ ...x, user: n })); setF('user', id ?? ''); }} testId="p7-cust-user" />
          </div>
          <Checkbox className="min-h-9 items-center" checked={f('unassigned') === 'true'} onChange={(on) => setF('unassigned', on ? 'true' : '')} label={t('p7.cust.unassigned')} />
        </div>
      )}
      <div className="mb-3" />
      {selected.size > 0 && (
        <Callout
          tone="info"
          className="mb-3"
          action={
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                {t('p7.cust.clearSelection')}
              </Button>
              <Button size="sm" variant="primary" icon={ArrowRightLeft} onClick={() => setReassigning(true)} data-testid="p7-cust-reassign">
                {t('p7.cust.reassign')}
              </Button>
            </div>
          }
        >
          <span data-testid="p7-cust-selected">{t('p7.cust.selected', { n: selected.size })}</span>
        </Callout>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState icon={Store} title={t('p7.cust.empty')} description={t('p7.cust.emptyHint')} />
      ) : (
        <>
          <DataTable
            rows={rows}
            columns={cols}
            rowKey={(c) => c.id}
            pageSize={100}
            sortMode="server"
            sort={{ key: sortKey, dir: SORTS[sortKey] }}
            // One direction per key (the server's): another column switches to it; "last change" toggles back to name.
            onSortChange={(s) => setF('sort', s && s.key !== 'name' && isSortKey(s.key) ? s.key : '')}
            onRowClick={(c) => navigate(`/org/customers/${c.id}`)}
            rowLabel={(c) => t('p7.cust.open', { name: c.name })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {p.customerExport && exporting && (
        <ListExportDialog
          open
          onClose={() => setExporting(false)}
          list="CUSTOMERS"
          listLabel={term.customers}
          filters={exportFilters}
          filterWords={exportFilterWords}
          rows={list.loading || list.error ? null : (list.data?.total ?? null)}
          direct={(format) => customersApi.export(query, format === 'XLSX' ? 'xlsx' : 'csv')}
          directFileName={(format) => (format === 'XLSX' ? 'customers.xlsx' : 'customers.csv')}
          exportsPath="/org/reports/exports"
        />
      )}
      {creating && <CustomerFormDialog customer={null} onClose={() => setCreating(false)} onSaved={(c) => navigate(`/org/customers/${c.id}`)} />}
      {reassigning && <ReassignDialog ids={[...selected]} onClose={() => setReassigning(false)} onDone={() => { setSelected(new Set()); setReassigning(false); }} />}
    </>
  );
}

/** Bulk reassignment (§4): choose the new person and / or territory → server impact preview → confirm with a reason. */
function ReassignDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [impact, setImpact] = useState<Impact | null>(null);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const attemptKey = useAttemptKey();
  const body: ReassignBody = { customerIds: ids, ...(user.id ? { assignedUserId: user.id } : {}), ...(node.id ? { territoryNodeId: node.id } : {}) };
  const preview = async () => {
    setBusy(true);
    setError(null);
    try {
      setImpact(await customersApi.reassignPreview(body));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (impact)
    return (
      <ImpactDialog
        open
        title={t('p7.cust.reassignTitle', { n: ids.length })}
        impact={impact}
        loading={busy}
        error={error}
        confirmLabel={t('p7.cust.reassign')}
        testId="p7-cust-reassign-impact"
        visitFate={false}
        onClose={onClose}
        onConfirm={async () => {
          if (!reason.trim()) return setReasonErr(true);
          setBusy(true);
          try {
            const r = await customersApi.reassign({ ...body, reason }, attemptKey('customer.reassign', null, { ...body, reason }));
            invalidateStudio();
            toast.success(t('p7.cust.reassigned', { n: r.updated }));
            onDone();
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={t('p7.reason')} required className="mt-3" error={reasonErr && !reason.trim() ? t('p7.reasonRequired') : null}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-cust-reassign-reason" />
        </Field>
      </ImpactDialog>
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('p7.cust.reassignTitle', { n: ids.length })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!user.id && !node.id} onClick={preview} data-testid="p7-cust-reassign-preview">
            {t('p7.cust.previewImpact')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <PersonSelect label={t('p7.cust.newAssigned')} value={user.id} name={user.name} onChange={(id, name) => setUser({ id, name })} testId="p7-cust-reassign-user" />
        <TerritorySelect label={t('p7.cust.newTerritory')} value={node.id} name={node.name} onChange={(id, name) => setNode({ id, name })} />
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}

const emptyContact = (): ContactInput => ({ name: '', designation: null, phone: null, email: null, isPrimary: false });

/** Codes of the visit_frequency master whose `metadata.custom` is true ("every N days"); same cache as `useMaster`. */
function useCustomFrequencies() {
  const res = useStudioCached('p7-master:visit_frequency', () => masterOptionsApi.values('visit_frequency'));
  return useMemo(() => new Set((res.data?.values ?? []).filter((v) => v.metadata?.custom === true).map((v) => v.code)), [res.data]);
}

export function CustomerFormDialog({ customer, onClose, onSaved }: { customer: CustomerDetail | null; onClose: () => void; onSaved?: (c: CustomerDetail) => void }) {
  const term = useTerm();
  const [v, setV] = useState<CustomerInput>(() => ({
    code: customer?.code ?? '',
    name: customer?.name ?? '',
    type: customer?.type ?? null,
    category: customer?.category ?? null,
    customerClass: customer?.customerClass ?? null,
    priority: customer?.priority ?? null,
    visitFrequency: customer?.visitFrequency ?? null,
    visitEveryDays: customer?.visitEveryDays ?? null,
    parentCustomerId: customer?.parentCustomerId ?? null,
    territoryNodeId: customer?.territoryNodeId ?? null,
    assignedUserId: customer?.assignedUserId ?? null,
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    taxId: customer?.taxId ?? '',
    address: customer?.address ?? '',
    addressLine2: customer?.addressLine2 ?? '',
    city: customer?.city ?? '',
    district: customer?.district ?? '',
    state: customer?.state ?? '',
    pinCode: customer?.pinCode ?? '',
    lat: customer?.lat ?? null,
    lng: customer?.lng ?? null,
    contacts: (customer?.contacts ?? []).map((c) => ({ id: c.id, name: c.name, designation: c.designation, phone: c.phone, email: c.email, isPrimary: c.isPrimary })),
  }));
  const [initial] = useState(() => JSON.stringify(v));
  const [names, setNames] = useState<{ node?: string | null; user?: string | null }>({ node: customer?.territoryName, user: customer?.assignedUserName });
  const [custom, setCustom] = useState<Record<string, unknown>>(customer?.customData ?? {});
  const [initialCustom] = useState(() => JSON.stringify(customer?.customData ?? {}));
  const [customBad, setCustomBad] = useState(false);
  const uploads = useUploadGuard();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [serverErrs, setServerErrs] = useState<FieldError[]>([]);
  const [dups, setDups] = useState<{ candidates: DuplicateCandidate[]; hiddenMatches: number } | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const attemptKey = useAttemptKey();
  const cf = useCustomSchema('customer');
  const customFreq = useCustomFrequencies();
  const isCustomFreq = Boolean(v.visitFrequency && customFreq.has(v.visitFrequency));
  // §11.9.4 the class suggests a visit frequency (customer_class `metadata.visitFrequency`, data not code) until the
  // frequency is picked by hand; an existing customer's saved frequency counts as picked.
  const classes = useMaster('customer_class');
  const [freqPicked, setFreqPicked] = useState(Boolean(customer?.visitFrequency));
  const [freqFromClass, setFreqFromClass] = useState(false);
  const pickClass = (code: string | null) => {
    const suggested = classes.metaOf(code)?.visitFrequency;
    if (!freqPicked && typeof suggested === 'string' && suggested) {
      set({ customerClass: code, visitFrequency: suggested });
      setFreqFromClass(true);
    } else set({ customerClass: code });
  };
  const set = (p: Partial<CustomerInput>) => setV((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(v) !== initial || JSON.stringify(custom) !== initialCustom || reason.trim() !== '';
  const requestClose = useCloseGuard(dirty, onClose);
  const errs = useMemo(() => {
    const e: Record<string, string> = {};
    if (!v.name.trim()) e.name = t('common.required');
    if (isCustomFreq && !v.visitEveryDays) e.everyDays = t('common.required');
    if (isCustomFreq && v.visitEveryDays != null && (v.visitEveryDays < 1 || v.visitEveryDays > 365)) e.everyDays = t('p7.cust.everyDaysCustom');
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) e.email = t('p7.emp.emailHint');
    if ((v.lat == null) !== (v.lng == null) || (v.lat != null && Math.abs(v.lat) > 90) || (v.lng != null && Math.abs(v.lng) > 180)) e.location = t('p7.cust.locationHint');
    if (customer && !reason.trim()) e.reason = t('common.required');
    return e;
  }, [v, reason, customer, isCustomFreq]);
  // UI review M13: after a failed save, the first invalid field comes into view with the focus.
  useEffect(() => {
    if (!focusTick) return;
    const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (el) {
      el.scrollIntoView?.({ block: 'center' });
      el.focus();
    }
  }, [focusTick]);
  const submit = async (override?: { reason: string; remark?: string | null; candidateIds?: string[] }) => {
    setTried(true);
    if (!uploads.check()) return;
    if (Object.keys(errs).length || customBad) {
      setFocusTick((n) => n + 1);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const txt = (x: string | null | undefined) => x?.trim() || null;
      const body: CustomerInput = {
        ...v,
        code: txt(v.code),
        phone: txt(v.phone),
        email: txt(v.email),
        taxId: txt(v.taxId),
        address: txt(v.address),
        addressLine2: txt(v.addressLine2),
        city: txt(v.city),
        district: txt(v.district),
        state: txt(v.state),
        pinCode: txt(v.pinCode),
        visitEveryDays: isCustomFreq ? v.visitEveryDays : null,
        contacts: (v.contacts ?? []).filter((c) => c.name.trim()),
        ...(cf.schema ? { customData: custom } : {}),
        ...(override ? { duplicateOverride: override } : {}),
      };
      // Code review L8: the admin create is de-duplicated by the Idempotency-Key only (one key per attempt); the
      // `operationId` body field is the mobile sync's and the admin API ignores it, so it is not sent.
      const saved = customer ? await customersApi.update(customer.id, { ...body, code: undefined, version: customer.version, reason }) : await customersApi.create(body, attemptKey('customer.create', null, body));
      invalidateStudio();
      toast.success(customer ? t('p7.saved') : t('p7.cust.created', { name: saved.name, code: saved.code ?? '' }));
      onSaved?.(saved);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_SUSPECTED') {
        const d = (e.details ?? {}) as { candidates?: DuplicateCandidate[]; hiddenMatches?: number };
        setDups({ candidates: d.candidates ?? [], hiddenMatches: typeof d.hiddenMatches === 'number' ? d.hiddenMatches : 0 });
      } else {
        setError(e);
        setServerErrs(serverFieldErrors(e, 'customData.'));
        setFocusTick((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };
  const show = (k: string) => (tried ? (errs[k] ?? null) : null);
  const contacts = v.contacts ?? [];
  const setContact = (i: number, p: Partial<ContactInput>) => set({ contacts: contacts.map((c, j) => (j === i ? { ...c, ...p } : p.isPrimary ? { ...c, isPrimary: false } : c)) });
  const hasPoint = v.lat != null && v.lng != null && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180;
  const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
  return (
    <>
      <Dialog
        open={!dups}
        size="xl"
        onClose={() => void requestClose()}
        title={customer ? t('p7.cust.editOf', { name: customer.name }) : t('p7.cust.add')}
        footer={
          <>
            <Button variant="ghost" onClick={() => void requestClose()} data-testid="p7-cust-cancel">
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => submit()} data-testid="p7-cust-save">
              {t('p7.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-4" data-testid="p7-cust-form" ref={formRef}>
          {tried && (Object.keys(errs).length > 0 || customBad) && (
            <p className="text-sm text-red-700" role="alert" data-testid="p7-cust-form-errors">
              {t('p7.cust.fixErrors')}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('p7.cust.code')} hint={customer ? t('p7.cust.codeLocked') : t('p7.cust.codeHint')}>
              <Input value={v.code ?? ''} disabled={Boolean(customer)} onChange={(e) => set({ code: e.target.value.toUpperCase() })} data-testid="p7-cust-code" />
            </Field>
            <Field label={t('p7.name')} required error={show('name')}>
              <Input value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid="p7-cust-name" />
            </Field>
            <MasterSelect listKey="customer_type" label={t('p7.cust.type')} value={v.type} onChange={(x) => set({ type: x })} testId="p7-cust-type" />
            <MasterSelect listKey="customer_category" label={t('p7.cust.category')} value={v.category} onChange={(x) => set({ category: x })} />
            <MasterSelect listKey="customer_class" label={t('p7.cust.class')} value={v.customerClass} onChange={pickClass} testId="p7-cust-class" />
            <MasterSelect listKey="priority" label={t('p7.cust.priority')} value={v.priority} onChange={(x) => set({ priority: x })} />
            <MasterSelect listKey="visit_frequency" label={t('p7.cust.frequency')}
              hint={freqFromClass && !freqPicked ? t('p7.cust.frequencyFromClass') : undefined}
              value={v.visitFrequency}
              onChange={(x) => {
                setFreqPicked(true);
                set({ visitFrequency: x });
              }}
              testId="p7-cust-frequency"
            />
            {isCustomFreq ? (
              <Field label={t('p7.cust.everyDays')} hint={t('p7.cust.everyDaysCustom')} required error={show('everyDays')}>
                <Input type="number" min={1} max={365} value={v.visitEveryDays ?? ''} onChange={(e) => set({ visitEveryDays: e.target.value ? Number(e.target.value) : null })} data-testid="p7-cust-every-days" />
              </Field>
            ) : (
              <div className="hidden sm:block" aria-hidden />
            )}
            <Field label={t('p7.cust.phone')}>
              <Input value={v.phone ?? ''} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} data-testid="p7-cust-phone" />
            </Field>
            <Field label={t('p7.emp.email')} error={show('email')}>
              <Input type="email" value={v.email ?? ''} onChange={(e) => set({ email: e.target.value })} data-testid="p7-cust-email" />
            </Field>
            <Field label={t('p7.cust.taxId')}>
              <Input value={v.taxId ?? ''} onChange={(e) => set({ taxId: e.target.value.toUpperCase() })} data-testid="p7-cust-tax" />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <TerritorySelect label={term.territory} value={v.territoryNodeId ?? null} name={names.node} onChange={(id, n) => { set({ territoryNodeId: id }); setNames((x) => ({ ...x, node: n })); }} testId="p7-cust-form-node" />
            <PersonSelect label={t('p7.cust.assigned')} value={v.assignedUserId ?? null} name={names.user} onChange={(id, n) => { set({ assignedUserId: id }); setNames((x) => ({ ...x, user: n })); }} testId="p7-cust-form-user" />
          </div>
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-[13px] font-medium text-ink-2">{t('p7.cust.address')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('p7.cust.line1')} className="sm:col-span-2">
                <Input value={v.address ?? ''} onChange={(e) => set({ address: e.target.value })} data-testid="p7-cust-line1" />
              </Field>
              <Field label={t('p7.cust.line2')} className="sm:col-span-2">
                <Input value={v.addressLine2 ?? ''} onChange={(e) => set({ addressLine2: e.target.value })} />
              </Field>
              <Field label={t('p7.cust.city')}>
                <Input value={v.city ?? ''} onChange={(e) => set({ city: e.target.value })} data-testid="p7-cust-city" />
              </Field>
              <Field label={t('p7.cust.district')}>
                <Input value={v.district ?? ''} onChange={(e) => set({ district: e.target.value })} />
              </Field>
              <Field label={t('p7.cust.state')}>
                <Input value={v.state ?? ''} onChange={(e) => set({ state: e.target.value })} />
              </Field>
              <Field label={t('p7.cust.pin')}>
                <Input value={v.pinCode ?? ''} inputMode="numeric" maxLength={10} onChange={(e) => set({ pinCode: e.target.value })} />
              </Field>
              <Field label={t('p7.fence.lat')} error={show('location')}>
                <Input inputMode="decimal" value={v.lat ?? ''} onChange={(e) => set({ lat: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-cust-lat" />
              </Field>
              <Field label={t('p7.fence.lng')}>
                <Input inputMode="decimal" value={v.lng ?? ''} onChange={(e) => set({ lng: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-cust-lng" />
              </Field>
              <div className="sm:col-span-2" data-testid="p7-cust-map" aria-label={t('p7.cust.mapLabel')} role="group">
                <p className="mb-1 flex items-center gap-1 text-xs text-ink-3">
                  <MapPin size={12} aria-hidden /> {t('p7.cust.mapPick')}
                </p>
                <SimulatedMap
                  markers={hasPoint ? [{ id: 'pin', pos: { lat: v.lat!, lng: v.lng! }, kind: 'pin', title: v.name || undefined }] : []}
                  height={220}
                  seed="customer-form"
                  compact
                  onMapClick={(pos) => set({ lat: round6(pos.lat), lng: round6(pos.lng) })}
                />
                {hasPoint && (
                  <Button size="xs" variant="ghost" icon={X} className="mt-1" onClick={() => set({ lat: null, lng: null })} data-testid="p7-cust-clear-location">
                    {t('p7.cust.clearLocation')}
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-2 text-xs text-ink-3">{t('p7.cust.locationNote')}</p>
          </fieldset>
          <fieldset className="rounded-xl border border-line p-3" data-testid="p7-cust-contacts">
            <legend className="px-1 text-[13px] font-medium text-ink-2">{t('p7.cust.contacts')}</legend>
            {contacts.length === 0 && <p className="text-xs text-ink-3">{t('p7.cust.noContacts')}</p>}
            <div className="space-y-2">
              {contacts.map((c, i) => (
                <div key={i} className="grid gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <Field label={t('p7.name')}>
                    <Input inputSize="sm" value={c.name} onChange={(e) => setContact(i, { name: e.target.value })} />
                  </Field>
                  <Field label={t('p7.cust.designation')}>
                    <Input inputSize="sm" value={c.designation ?? ''} onChange={(e) => setContact(i, { designation: e.target.value || null })} />
                  </Field>
                  <Field label={t('p7.cust.phone')}>
                    <Input inputSize="sm" value={c.phone ?? ''} onChange={(e) => setContact(i, { phone: e.target.value || null })} />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Checkbox checked={c.isPrimary ?? false} onChange={(on) => setContact(i, { isPrimary: on })} label={t('p7.terr.primary')} />
                    <Button size="xs" variant="ghost" icon={Trash2} onClick={() => set({ contacts: contacts.filter((_, j) => j !== i) })} aria-label={t('p7.cust.removeContact', { name: c.name || String(i + 1) })} />
                  </div>
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" icon={Plus} className="mt-2" onClick={() => set({ contacts: [...contacts, { ...emptyContact(), isPrimary: contacts.length === 0 }] })}>
              {t('p7.cust.addContact')}
            </Button>
          </fieldset>
          {cf.schema && (
            <fieldset className="rounded-xl border border-line p-3" data-testid="p7-cust-custom">
              <legend className="px-1 text-[13px] font-medium text-ink-2">{t('p7.customFields')}</legend>
              <FormRenderer schema={cf.schema} values={custom} onChange={setCustom} loadOptions={loadOptions} showAllErrors={tried} serverErrors={serverErrs} idPrefix="custcf" onEvaluate={(ev) => setCustomBad(ev.errors.length > 0)} onPendingChange={uploads.onPendingChange} />
              <UploadGuardMessage message={uploads.message} className="mt-2" />
            </fieldset>
          )}
          {customer && (
            <Field label={t('p7.reason')} required error={show('reason')}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-cust-reason" />
            </Field>
          )}
          <ActionError error={error} />
        </div>
      </Dialog>
      {dups && <DuplicateDialog candidates={dups.candidates} hiddenMatches={dups.hiddenMatches} busy={busy} onBack={() => setDups(null)} onCreate={(r) => { setDups(null); void submit(r); }} onClose={onClose} />}
    </>
  );
}

/** Where a customer / change came from (WEB / MOBILE / IMPORT / SYSTEM …) in words, never the raw code (UI review L8). */
export const sourceLabel = (code: string | null | undefined) => {
  if (!code) return '—';
  const k = `p7.cust.source.${code}` as MessageKey;
  return t(k) === k ? humanize(code) : t(k);
};

/** `matchedOn` (phone | taxId | code | name) in words. */
export const matchedOnLabel = (m: string) => (t(`p7.dup.on.${m}` as never) === `p7.dup.on.${m}` ? m : t(`p7.dup.on.${m}` as never));

/**
 * 409 DUPLICATE_SUSPECTED: each match with its address, territory, assignee and distance (UI review M15); open one,
 * or save anyway with a master reason (+ optional remark). A match outside the caller's scope (§11.8.1) shows no name
 * and no link — only what it matched on.
 */
export function DuplicateDialog({ candidates, hiddenMatches = 0, busy, onBack, onCreate, onClose }: { candidates: DuplicateCandidate[]; hiddenMatches?: number; busy: boolean; onBack: () => void; onCreate: (o: { reason: string; remark?: string | null }) => void; onClose: () => void }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const fmt = useOrgFormat();
  const [reason, setReason] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const reasons = useMaster('duplicate_override_reason');
  const visibleIds = candidates.filter((c) => !isOutOfScope(c)).map((c) => c.id as string);
  const details = useAsync(
    visibleIds.length ? () => Promise.all(visibleIds.map((id) => customersApi.get(id).catch(() => null))).then((r) => new Map(r.filter((x): x is CustomerDetail => Boolean(x)).map((x) => [x.id, x]))) : null,
    [visibleIds.join()],
  );
  const redacted = candidates.filter(isOutOfScope).length;
  return (
    <Dialog
      open
      size="lg"
      icon={Copy}
      onClose={onBack}
      title={t('p7.dup.title')}
      footer={
        <>
          <Button variant="ghost" onClick={onBack}>
            {t('common.back')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!reason} onClick={() => onCreate({ reason: reason!, remark: remark.trim() || null })} data-testid="p7-dup-create">
            {t('p7.dup.createAnyway')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p7-dup-dialog">
        <p className="text-sm text-ink-2">{t('p7.dup.body')}</p>
        {hiddenMatches > redacted && <p className="text-xs text-ink-3">{t('p7.dup.hiddenCount', { n: hiddenMatches })}</p>}
        <ul className="space-y-2">
          {candidates.map((c, i) => {
            const on = c.matchedOn.map(matchedOnLabel).join(', ');
            if (isOutOfScope(c))
              return (
                <li key={`hidden-${i}`} className="flex items-start gap-2 rounded-lg border border-dashed border-line-strong p-2 text-sm text-ink-2" data-testid="p7-dup-hidden">
                  <EyeOff size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                  <span>{t('p7.dup.hidden', { on })}</span>
                </li>
              );
            const d = details.data?.get(c.id as string);
            const addr = d ? [d.address, d.city].filter(Boolean).join(', ') : null;
            return (
              <li key={c.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-line p-2" data-testid="p7-dup-candidate">
                <div className="mr-auto min-w-0">
                  <p className="font-medium text-ink-1">
                    {c.name ?? t('p7.dup.hiddenCandidate')} {c.code && <span className="ml-1 font-mono text-[12px] font-normal text-ink-3">{c.code}</span>}
                  </p>
                  <p className="text-xs text-ink-3">
                    {[on, c.distanceM !== null && c.distanceM !== undefined ? fmt.distance(c.distanceM) : null, c.matchedOn.includes('name') && c.score !== null && c.score < 1 ? t('p7.dup.score', { pct: Math.round(c.score * 100) }) : null].filter(Boolean).join(' · ')}
                  </p>
                  {details.loading && !details.data ? (
                    <p className="text-xs text-ink-3">{t('p7.dup.loadingDetails')}</p>
                  ) : d ? (
                    <p className="text-xs text-ink-2" data-testid="p7-dup-candidate-details">
                      {[addr || null, d.territoryName, d.assignedUserName ? `${t('p7.cust.assigned')}: ${d.assignedUserName}` : null].filter(Boolean).join(' · ') || '—'}
                    </p>
                  ) : null}
                </div>
                <Link to={`/org/customers/${c.id}`} onClick={onClose} className="text-[13px] font-medium text-brand-700 underline underline-offset-2" data-testid="p7-dup-open">
                  {t('p7.dup.useExisting')}
                </Link>
              </li>
            );
          })}
        </ul>
        <Field label={t('p7.dup.reason')} required>
          <Select value={reason ?? ''} onChange={(x) => setReason(x || null)} options={reasons.options} placeholder={t('p7.choose')} data-testid="p7-dup-reason" />
        </Field>
        <Field label={t('p7.dup.remark')}>
          <Input value={remark} onChange={(e) => setRemark(e.target.value)} data-testid="p7-dup-remark" />
        </Field>
      </div>
    </Dialog>
  );
}
