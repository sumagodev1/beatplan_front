/**
 * OA-10 Customer list and OA-11 Customer create / edit (PHASE7_CONTRACT §4; field names §11.0) on the API: filters
 * kept in the URL (search, status, verification, class, category, territory, assigned person), server paging and data
 * scope, CSV export of the filtered list (scope-limited by the server), bulk reassignment with an impact preview, and
 * the create / edit form with contacts, location, master lists and the organization's custom fields. A suspected
 * duplicate (409 DUPLICATE_SUSPECTED) opens a dialog: open the existing customer, or create anyway with a reason from
 * the `duplicate_override_reason` master (the pair goes to the duplicate review queue).
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowRightLeft, Copy, Download, MapPin, Plus, Store, Trash2, Upload } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Select, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, saveDownload, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { FormRenderer } from '@/features/forms/FormRenderer';
import type { FieldError } from '@/features/forms/engine';
import { loadOptions } from '@/features/studio/publish';
import { serverFieldErrors } from '@/features/studio/RecordsWorkspace';
import { invalidateStudio } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { ApiError } from '@/api';
import { uuid } from '@/lib/utils';
import { customersApi, type CustomerInput, type ReassignBody } from './api';
import { VERIFICATION_STATUSES, type Contact, type CustomerDetail, type CustomerRow, type DuplicateCandidate, type Impact } from './schemas';
import { useCustomSchema } from './Employees';
import { ImpactDialog, MasterSelect, PersonSelect, StatusPill, TerritorySelect, useMaster, useP7 } from './ui';

export default function CustomersPage() {
  const p = useP7();
  const term = useTerm();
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
  const cls = useMaster('customer_class');
  const cat = useMaster('customer_category');
  const query = { q: dq || undefined, status: f('status') || undefined, verificationStatus: f('verification') || undefined, customerClass: f('class') || undefined, categoryCode: f('category') || undefined, territoryNodeId: f('node') || undefined, assignedUserId: f('user') || undefined };
  const list = usePaged(p.customerView ? (pg) => customersApi.list({ ...query, page: pg, pageSize: 25 }) : null, [JSON.stringify(query)], [page, setPage]);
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
            header: <Checkbox checked={allOnPage} onChange={(on) => setSelected((s) => new Set(on ? [...s, ...rows.map((r) => r.id)] : [...s].filter((id) => !rows.some((r) => r.id === id))))} aria-label={t('p7.cust.selectPage')} />,
            sortable: false,
            cell: (c: CustomerRow) => (
              <span onClick={(e) => e.stopPropagation()}>
                <Checkbox checked={selected.has(c.id)} onChange={(on) => toggle(c.id, on)} aria-label={t('p7.cust.select', { name: c.name })} />
              </span>
            ),
          } satisfies Column<CustomerRow>,
        ]
      : []),
    {
      key: 'name',
      header: t('p7.name'),
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink-1">{c.name}</p>
          <p className="font-mono text-[12px] text-ink-3">{c.code}</p>
        </div>
      ),
    },
    { key: 'class', header: t('p7.cust.class'), cell: (c) => cls.label(c.customerClass), hideBelow: 'md' },
    { key: 'territory', header: term.territory, cell: (c) => c.territoryName ?? '—', hideBelow: 'md' },
    { key: 'assigned', header: t('p7.cust.assigned'), cell: (c) => c.assignedUserName ?? '—', hideBelow: 'lg' },
    { key: 'city', header: t('p7.cust.city'), cell: (c) => c.city ?? '—', hideBelow: 'xl' },
    { key: 'verification', header: t('p7.cust.verification'), cell: (c) => <StatusPill status={c.verificationStatus} />, hideBelow: 'lg' },
    { key: 'status', header: t('p7.status'), cell: (c) => <StatusPill status={c.status} /> },
  ];
  return (
    <>
      <PageHeader
        icon={Store}
        title={term.customers}
        description={t('p7.cust.subtitle', { customers: term.customers.toLowerCase() })}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.customerExport && (
              <Button icon={Download} onClick={async () => saveDownload(await customersApi.exportCsv(query), 'customers.csv')} data-testid="p7-cust-export">
                {t('p7.cust.export')}
              </Button>
            )}
            {p.customerImport && (
              <Button icon={Upload} onClick={() => navigate('/org/imports')} data-testid="p7-cust-import">
                {t('p7.import.title')}
              </Button>
            )}
            {p.customerCreate && (
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p7-cust-add">
                {t('p7.cust.add', { customer: term.customer })}
              </Button>
            )}
          </div>
        }
      />
      <FilterBar>
        <SearchInput value={q} onChange={(v) => { setQ(v); setF('q', v); }} placeholder={t('p7.cust.search')} className="w-full sm:w-64" />
        <Select selectSize="sm" className="w-32" aria-label={t('p7.status')} value={f('status')} onChange={(v) => setF('status', v)} placeholder={t('p7.allStatuses')} options={['ACTIVE', 'INACTIVE'].map((s) => ({ value: s, label: t(`p7.status.${s}` as never) }))} />
        <Select selectSize="sm" className="w-44" aria-label={t('p7.cust.verification')} value={f('verification')} onChange={(v) => setF('verification', v)} placeholder={t('p7.cust.anyVerification')} options={VERIFICATION_STATUSES.map((s) => ({ value: s, label: t(`p7.status.${s}` as never) }))} data-testid="p7-cust-filter-verification" />
        <Select selectSize="sm" className="w-32" aria-label={t('p7.cust.class')} value={f('class')} onChange={(v) => setF('class', v)} placeholder={t('p7.cust.anyClass')} options={cls.options} />
        <Select selectSize="sm" className="w-36" aria-label={t('p7.cust.category')} value={f('category')} onChange={(v) => setF('category', v)} placeholder={t('p7.cust.anyCategory')} options={cat.options} />
        <div className="w-full sm:w-auto">
          <TerritorySelect label={term.territory} value={f('node') || null} name={names.node} onChange={(id, n) => { setNames((x) => ({ ...x, node: n })); setF('node', id ?? ''); }} testId="p7-cust-node" />
        </div>
        <div className="w-full sm:w-auto">
          <PersonSelect label={t('p7.cust.assigned')} value={f('user') || null} name={names.user} onChange={(id, n) => { setNames((x) => ({ ...x, user: n })); setF('user', id ?? ''); }} testId="p7-cust-user" />
        </div>
      </FilterBar>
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
        <EmptyState icon={Store} title={t('p7.cust.empty', { customers: term.customers.toLowerCase() })} description={t('p7.cust.emptyHint')} />
      ) : (
        <>
          <DataTable rows={rows} columns={cols} rowKey={(c) => c.id} pageSize={100} onRowClick={(c) => navigate(`/org/customers/${c.id}`)} rowLabel={(c) => t('p7.cust.open', { name: c.name })} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <CustomerFormDialog customer={null} onClose={() => setCreating(false)} onSaved={(c) => navigate(`/org/customers/${c.id}`)} />}
      {reassigning && <ReassignDialog ids={[...selected]} onClose={() => setReassigning(false)} onDone={() => { setSelected(new Set()); setReassigning(false); }} />}
    </>
  );
}

/** Bulk reassignment (§4): choose the new person and / or territory → server impact preview → confirm with a reason. */
function ReassignDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [impact, setImpact] = useState<Impact | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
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
        onClose={onClose}
        onConfirm={async () => {
          if (!reason.trim()) return setError(new ApiError({ code: 'VALIDATION_FAILED', message: t('p7.reasonRequired'), status: 400 }));
          setBusy(true);
          try {
            const r = await customersApi.reassign({ ...body, reason });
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
        <Field label={t('p7.reason')} required className="mt-3">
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
        <TerritorySelect label={t('p7.cust.newTerritory', { territory: term.territory })} value={node.id} name={node.name} onChange={(id, name) => setNode({ id, name })} />
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}

const emptyContact = (): Contact => ({ id: null, name: '', role: null, phone: null, email: null, isPrimary: false });

export function CustomerFormDialog({ customer, onClose, onSaved }: { customer: CustomerDetail | null; onClose: () => void; onSaved?: (c: CustomerDetail) => void }) {
  const term = useTerm();
  const [v, setV] = useState<CustomerInput>(() => ({
    code: customer?.code ?? '',
    name: customer?.name ?? '',
    typeCode: customer?.typeCode ?? null,
    categoryCode: customer?.categoryCode ?? null,
    customerClass: customer?.customerClass ?? null,
    priorityCode: customer?.priorityCode ?? null,
    visitFrequency: customer?.visitFrequency ?? null,
    visitEveryDays: customer?.visitEveryDays ?? null,
    parentCustomerId: customer?.parentCustomerId ?? null,
    territoryNodeId: customer?.territoryNodeId ?? null,
    assignedUserId: customer?.assignedUserId ?? null,
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    taxId: customer?.taxId ?? '',
    address: { ...customer?.address },
    lat: customer?.lat ?? null,
    lng: customer?.lng ?? null,
    contacts: customer?.contacts ?? [],
  }));
  const [names, setNames] = useState<{ node?: string | null; user?: string | null }>({ node: customer?.territoryName, user: customer?.assignedUserName });
  const [custom, setCustom] = useState<Record<string, unknown>>(customer?.customData ?? {});
  const [customBad, setCustomBad] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [serverErrs, setServerErrs] = useState<FieldError[]>([]);
  const [dups, setDups] = useState<DuplicateCandidate[] | null>(null);
  const [opId] = useState(uuid);
  const cf = useCustomSchema('customer');
  const set = (p: Partial<CustomerInput>) => setV((x) => ({ ...x, ...p }));
  const errs = useMemo(() => {
    const e: Record<string, string> = {};
    if (!v.name.trim()) e.name = t('common.required');
    if (v.phone && v.phone.replace(/\D/g, '').length < 10) e.phone = t('p7.cust.phoneHint');
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) e.email = t('p7.emp.emailHint');
    if ((v.lat == null) !== (v.lng == null) || (v.lat != null && Math.abs(v.lat) > 90) || (v.lng != null && Math.abs(v.lng) > 180)) e.location = t('p7.cust.locationHint');
    if (customer && !reason.trim()) e.reason = t('common.required');
    return e;
  }, [v, reason, customer]);
  const submit = async (override?: { reason: string; remark?: string | null }) => {
    setTried(true);
    if (Object.keys(errs).length || customBad) return;
    setBusy(true);
    setError(null);
    try {
      const body: CustomerInput = {
        ...v,
        code: v.code?.trim() || null,
        phone: v.phone?.trim() || null,
        email: v.email?.trim() || null,
        taxId: v.taxId?.trim() || null,
        contacts: (v.contacts ?? []).filter((c) => c.name.trim()),
        ...(cf.schema ? { customData: custom } : {}),
        ...(override ? { duplicateOverride: override } : {}),
      };
      const saved = customer ? await customersApi.update(customer.id, { ...body, code: undefined, version: customer.version, reason }) : await customersApi.create({ ...body, operationId: opId });
      invalidateStudio();
      toast.success(customer ? t('p7.saved') : t('p7.cust.created', { name: saved.name, code: saved.code }));
      onSaved?.(saved);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_SUSPECTED') {
        setDups(((e.details as { candidates?: DuplicateCandidate[] } | undefined)?.candidates ?? []) as DuplicateCandidate[]);
      } else {
        setError(e);
        setServerErrs(serverFieldErrors(e, 'customData.'));
      }
    } finally {
      setBusy(false);
    }
  };
  const show = (k: string) => (tried ? (errs[k] ?? null) : null);
  const contacts = v.contacts ?? [];
  const setContact = (i: number, p: Partial<Contact>) => set({ contacts: contacts.map((c, j) => (j === i ? { ...c, ...p } : p.isPrimary ? { ...c, isPrimary: false } : c)) });
  return (
    <>
      <Dialog
        open={!dups}
        size="xl"
        onClose={onClose}
        title={customer ? t('p7.cust.editOf', { name: customer.name }) : t('p7.cust.add', { customer: term.customer })}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => submit()} data-testid="p7-cust-save">
              {t('p7.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-4" data-testid="p7-cust-form">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('p7.cust.code')} hint={customer ? t('p7.cust.codeLocked') : t('p7.cust.codeHint')}>
              <Input value={v.code ?? ''} disabled={Boolean(customer)} onChange={(e) => set({ code: e.target.value.toUpperCase() })} data-testid="p7-cust-code" />
            </Field>
            <Field label={t('p7.name')} required error={show('name')}>
              <Input value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid="p7-cust-name" />
            </Field>
            <MasterSelect listKey="customer_type" label={t('p7.cust.type')} value={v.typeCode} onChange={(x) => set({ typeCode: x })} />
            <MasterSelect listKey="customer_category" label={t('p7.cust.category')} value={v.categoryCode} onChange={(x) => set({ categoryCode: x })} />
            <MasterSelect listKey="customer_class" label={t('p7.cust.class')} value={v.customerClass} onChange={(x) => set({ customerClass: x })} testId="p7-cust-class" />
            <MasterSelect listKey="priority" label={t('p7.cust.priority')} value={v.priorityCode} onChange={(x) => set({ priorityCode: x })} />
            <MasterSelect listKey="visit_frequency" label={t('p7.cust.frequency')} value={v.visitFrequency} onChange={(x) => set({ visitFrequency: x })} />
            <Field label={t('p7.cust.everyDays')} hint={t('p7.cust.everyDaysHint')}>
              <Input type="number" min={1} max={365} value={v.visitEveryDays ?? ''} onChange={(e) => set({ visitEveryDays: e.target.value ? Number(e.target.value) : null })} />
            </Field>
            <Field label={t('p7.cust.phone')} error={show('phone')}>
              <Input value={v.phone ?? ''} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} data-testid="p7-cust-phone" />
            </Field>
            <Field label={t('p7.emp.email')} error={show('email')}>
              <Input type="email" value={v.email ?? ''} onChange={(e) => set({ email: e.target.value })} />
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
                <Input value={v.address?.line1 ?? ''} onChange={(e) => set({ address: { ...v.address, line1: e.target.value } })} data-testid="p7-cust-line1" />
              </Field>
              <Field label={t('p7.cust.city')}>
                <Input value={v.address?.city ?? ''} onChange={(e) => set({ address: { ...v.address, city: e.target.value } })} />
              </Field>
              <Field label={t('p7.cust.pin')}>
                <Input value={v.address?.postalCode ?? ''} inputMode="numeric" maxLength={6} onChange={(e) => set({ address: { ...v.address, postalCode: e.target.value.replace(/\D/g, '') } })} />
              </Field>
              <Field label={t('p7.fence.lat')} error={show('location')}>
                <Input inputMode="decimal" value={v.lat ?? ''} onChange={(e) => set({ lat: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-cust-lat" />
              </Field>
              <Field label={t('p7.fence.lng')}>
                <Input inputMode="decimal" value={v.lng ?? ''} onChange={(e) => set({ lng: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-cust-lng" />
              </Field>
            </div>
            <p className="mt-2 flex items-center gap-1 text-xs text-ink-3">
              <MapPin size={12} aria-hidden /> {t('p7.cust.locationNote')}
            </p>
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
                  <Field label={t('p7.cust.role')}>
                    <Input inputSize="sm" value={c.role ?? ''} onChange={(e) => setContact(i, { role: e.target.value || null })} />
                  </Field>
                  <Field label={t('p7.cust.phone')}>
                    <Input inputSize="sm" value={c.phone ?? ''} onChange={(e) => setContact(i, { phone: e.target.value || null })} />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Checkbox checked={c.isPrimary} onChange={(on) => setContact(i, { isPrimary: on })} label={t('p7.terr.primary')} />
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
              <FormRenderer schema={cf.schema} values={custom} onChange={setCustom} loadOptions={loadOptions} showAllErrors={tried} serverErrors={serverErrs} idPrefix="custcf" onEvaluate={(ev) => setCustomBad(ev.errors.length > 0)} />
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
      {dups && <DuplicateDialog candidates={dups} busy={busy} onBack={() => setDups(null)} onCreate={(r) => { setDups(null); void submit(r); }} onClose={onClose} />}
    </>
  );
}

/** 409 DUPLICATE_SUSPECTED: show the matches; open one, or create anyway with a master reason (OTHER needs a remark). */
function DuplicateDialog({ candidates, busy, onBack, onCreate, onClose }: { candidates: DuplicateCandidate[]; busy: boolean; onBack: () => void; onCreate: (o: { reason: string; remark?: string | null }) => void; onClose: () => void }) {
  const [reason, setReason] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const reasons = useMaster('duplicate_override_reason');
  const needsRemark = reason === 'OTHER';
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
          <Button variant="primary" loading={busy} disabled={!reason || (needsRemark && !remark.trim())} onClick={() => onCreate({ reason: reason!, remark: remark.trim() || null })} data-testid="p7-dup-create">
            {t('p7.dup.createAnyway')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p7-dup-dialog">
        <p className="text-sm text-ink-2">{t('p7.dup.body')}</p>
        <ul className="space-y-2">
          {candidates.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2">
              <div className="mr-auto min-w-0">
                <p className="font-medium text-ink-1">{c.name}</p>
                <p className="text-xs text-ink-3">
                  {[c.code, c.matchedOn.map((m) => t(`p7.dup.on.${m}` as never)).join(', '), c.distanceM !== null && c.distanceM !== undefined ? t('p7.dup.distance', { m: Math.round(c.distanceM) }) : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Link to={`/org/customers/${c.id}`} onClick={onClose} className="text-[13px] font-medium text-brand-700 hover:underline" data-testid="p7-dup-open">
                {t('p7.dup.useExisting')}
              </Link>
            </li>
          ))}
        </ul>
        <Field label={t('p7.dup.reason')} required>
          <Select value={reason ?? ''} onChange={(x) => setReason(x || null)} options={reasons.options} placeholder={t('p7.choose')} data-testid="p7-dup-reason" />
        </Field>
        {needsRemark && (
          <Field label={t('p7.dup.remark')} required>
            <Input value={remark} onChange={(e) => setRemark(e.target.value)} data-testid="p7-dup-remark" />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
