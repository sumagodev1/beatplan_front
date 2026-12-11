/* Customer search (scope-aware, near me, pending), customer detail with dynamic fields, and mobile onboarding. */
import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { AlertTriangle, Building2, MapPin, Navigation, Pencil, Phone, Play, Plus, Search, Store, UserPlus } from 'lucide-react';
import type { Customer, CustomerClass, FieldDef } from '@/types';
import { scopedCustomerIds } from '@/lib/rbac';
import { distanceM, fmtDistance } from '@/lib/geo';
import { displayValue, validateValues } from '@/lib/forms';
import { fmtDate, fmtTime, nowISO, relativeTime } from '@/lib/time';
import { cn, hashString, uid } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui';
import { DynamicForm, PhotoCapture } from '@/components/domain/DynamicForm';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { toast } from '@/store/toast';
import { perform } from '../actions';
import { lastKnownPosition, referenceOptions, useMobileCtx } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MField, MHeader, MInput, MList, MRow, MScreen, MSection, MTextarea, Sheet, SimTag } from '../ui';

const NEAR_ME_M = 3000;

/* ------------------------------------------------------------------ list */
export function CustomersScreen() {
  const { ws, me, perms, term, policy } = useMobileCtx();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const pick = sp.get('pick') === 'visit';
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'near' | 'pending'>(pick ? 'near' : 'all');
  const pos = lastKnownPosition(ws, me.id);
  const scope = useMemo(() => scopedCustomerIds(ws, me.id), [ws, me.id]);
  const all = useMemo(() => ws.customers.filter((c) => scope.has(c.id) && c.status !== 'INACTIVE').map((c) => ({ c, d: distanceM(pos, c.location) })), [ws.customers, scope, pos]);
  const ql = q.trim().toLowerCase();
  let list = all.filter(({ c }) => !ql || c.name.toLowerCase().includes(ql) || c.code.toLowerCase().includes(ql) || c.phone.includes(ql) || c.city.toLowerCase().includes(ql) || c.contactPerson.toLowerCase().includes(ql));
  if (tab === 'near') list = list.filter((x) => x.d <= NEAR_ME_M).sort((a, b) => a.d - b.d);
  else if (tab === 'pending') list = list.filter(({ c }) => c.status === 'PENDING_VERIFICATION' || c.status === 'REJECTED');
  else list = list.sort((a, b) => a.c.name.localeCompare(b.c.name));
  if (pick) list = list.filter(({ c }) => c.status === 'ACTIVE');
  const canCreate = perms.has('customer.record.create');
  const shown = list.slice(0, 80);

  return (
    <MScreen
      header={
        <MHeader
          title={pick ? `Unplanned ${term.visit.toLowerCase()}` : term.customers}
          subtitle={pick ? `Pick a ${term.customer.toLowerCase()} to check in` : `${all.length} in your scope`}
          back={pick}
          right={
            canCreate && !pick ? (
              <button type="button" onClick={() => navigate('/m/customers/new')} className="flex h-11 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-brand-700 active:bg-brand-50">
                <Plus size={18} /> New
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="space-y-2.5 border-b border-line bg-surface px-4 py-3">
        <label className="flex h-12 items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 focus-within:border-brand-500">
          <Search size={18} className="text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search name, code, phone, city`} className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none" aria-label={`Search ${term.customers}`} />
        </label>
        <ChipGroup
          value={tab}
          onChange={setTab}
          options={[
            { key: 'all', label: 'All' },
            { key: 'near', label: 'Near me', count: all.filter((x) => x.d <= NEAR_ME_M).length },
            ...(!pick ? [{ key: 'pending' as const, label: 'Pending', count: all.filter(({ c }) => c.status === 'PENDING_VERIFICATION').length }] : []),
          ]}
        />
      </div>
      {pick && !(policy.visit.allowUnplanned && perms.has('visit.unplanned.create')) && <div className="mx-4 mt-3 rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-800">Unplanned {term.visits.toLowerCase()} are not allowed for your role.</div>}
      {shown.length === 0 ? (
        <MEmpty icon={Store} title={`No ${term.customers.toLowerCase()} found`} text={tab === 'near' ? `Nothing within ${NEAR_ME_M / 1000} km of your last location.` : undefined} action={canCreate && !pick ? <MButton icon={UserPlus} onClick={() => navigate('/m/customers/new')}>Add {term.customer.toLowerCase()}</MButton> : undefined} />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {shown.map(({ c, d }) => (
              <MRow
                key={c.id}
                onClick={() => navigate(pick ? `/m/visit/${c.id}` : `/m/customers/${c.id}`)}
                left={<span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[13px] font-bold', c.category === 'A' ? 'bg-brand-50 text-brand-700' : c.category === 'B' ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-600')}>{c.category}</span>}
                title={c.name}
                subtitle={`${c.type} · ${c.city} · ${fmtDistance(d)}`}
                meta={c.status !== 'ACTIVE' ? <StatusBadge status={c.status} /> : c.lastVisitAt ? <span className="text-[12px] text-ink-3">Last {term.visit.toLowerCase()} {relativeTime(c.lastVisitAt)}</span> : <span className="text-[12px] text-amber-700">Never visited</span>}
              />
            ))}
          </MList>
          {list.length > shown.length && <p className="py-3 text-center text-[12.5px] text-ink-3">Showing {shown.length} of {list.length} — refine your search</p>}
        </div>
      )}
    </MScreen>
  );
}

/* ------------------------------------------------------------------ detail */
export function CustomerDetailScreen() {
  const { id = '' } = useParams();
  const { ws, me, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const [edit, setEdit] = useState(false);
  const c = ws.customers.find((x) => x.id === id);
  const scope = useMemo(() => scopedCustomerIds(ws, me.id), [ws, me.id]);
  if (!c || !scope.has(c.id)) return <MScreen header={<MHeader title={term.customer} back />}><MEmpty icon={Store} title={`${term.customer} not available`} text="It may be outside your data scope." /></MScreen>;
  const ent = ws.entities.find((e) => e.key === 'customer' || e.isSystem);
  const custom = (ent?.fields ?? []).filter((f) => !f.system);
  const visits = ws.visits.filter((v) => v.customerId === c.id).sort((a, b) => (b.checkInAt ?? b.date).localeCompare(a.checkInAt ?? a.date)).slice(0, 6);
  const pos = lastKnownPosition(ws, me.id);
  const d = distanceM(pos, c.location);
  const owner = ws.employees.find((e) => e.id === c.ownerUserId);
  const terr = ws.nodes.find((n) => n.id === c.territoryNodeId);
  const inProgress = ws.visits.find((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS' && v.customerId === c.id);
  const openTasks = ws.tasks.filter((t) => t.link?.type === 'CUSTOMER' && t.link.id === c.id && !['CLOSED'].includes(t.status));

  return (
    <MScreen
      header={<MHeader title={c.name} subtitle={`${c.code} · ${c.type}`} back />}
      footer={
        c.status === 'ACTIVE' && perms.has('visit.record.create') ? (
          <MButton icon={Play} onClick={() => navigate(`/m/visit/${c.id}`)}>
            {inProgress ? `Continue ${term.visit.toLowerCase()}` : `Start ${term.visit.toLowerCase()}`}
          </MButton>
        ) : undefined
      }
    >
      <SimulatedMap height={160} compact seed={c.id} markers={[{ id: 'c', pos: c.location, kind: 'customer', color: '#1d4ed8', label: c.name }, { id: 'me', pos, kind: 'person', text: 'ME', color: '#059669' }]} circles={[{ id: 'g', center: c.location, radiusM: c.geofenceRadiusM, dashed: true, color: '#1d4ed8' }]} fit={d < 8000 ? [c.location, pos] : [c.location]} />
      <div className="space-y-3 px-4 py-4">
        {c.status !== 'ACTIVE' && (
          <div className={cn('rounded-xl px-3 py-2.5 text-[13px]', c.status === 'REJECTED' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>
            <b>{c.status === 'REJECTED' ? 'Rejected' : 'Pending verification'}</b>
            {c.verificationNote ? ` — ${c.verificationNote}` : c.status === 'PENDING_VERIFICATION' ? ` — ${term.visits} can start after your ${term.manager.toLowerCase()} verifies this ${term.customer.toLowerCase()}.` : ''}
            {c.duplicateOfId && <div className="mt-1">Flagged as a possible duplicate of {ws.customers.find((x) => x.id === c.duplicateOfId)?.name}.</div>}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <QuickAction icon={Phone} label="Call" onClick={() => toast.info('Calling (simulated)', `${c.contactPerson} · ${c.phone}`)} />
          <QuickAction icon={Navigation} label="Navigate" onClick={() => toast.info('Navigation (simulated)', `Directions to ${c.name} — ${fmtDistance(d)}`)} />
          <QuickAction icon={Pencil} label="Edit contact" disabled={!perms.has('customer.record.edit')} onClick={() => setEdit(true)} />
        </div>
        <MCard>
          <KV label="Contact" value={c.contactPerson || '—'} />
          <KV label="Phone" value={c.phone} />
          <KV label="Class" value={<Badge tone={c.category === 'A' ? 'blue' : 'neutral'}>Class {c.category}</Badge>} />
          <KV label="Address" value={`${c.address}, ${c.city} ${c.pincode}`} />
          <KV label={term.territory} value={terr?.name ?? '—'} />
          <KV label="Owner" value={owner?.fullName ?? '—'} />
          <KV label="Distance" value={fmtDistance(d)} />
          <KV label={`Last ${term.visit.toLowerCase()}`} value={c.lastVisitAt ? fmtDate(c.lastVisitAt) : 'Never'} />
        </MCard>
        {custom.length > 0 && (
          <MSection title="Additional details" className="px-0 pt-1">
            <MCard>
              {custom.map((f) => (
                <KV key={f.key} label={f.label} value={displayValue(f, c.data[f.key])} />
              ))}
            </MCard>
          </MSection>
        )}
        {openTasks.length > 0 && (
          <MSection title={`Open ${term.tasks.toLowerCase()}`} className="px-0 pt-1">
            <MList>
              {openTasks.map((t) => (
                <MRow key={t.id} onClick={() => navigate(`/m/tasks/${t.id}`)} title={t.title} subtitle={`${t.code} · due ${fmtDate(t.dueDate)}`} right={<StatusBadge status={t.status} />} />
              ))}
            </MList>
          </MSection>
        )}
        <MSection title={`Recent ${term.visits.toLowerCase()}`} className="px-0 pt-1">
          {visits.length === 0 ? (
            <p className="text-[13px] text-ink-3">No {term.visits.toLowerCase()} yet.</p>
          ) : (
            <MList>
              {visits.map((v) => (
                <MRow key={v.id} title={v.outcome ?? (v.status === 'MISSED' ? v.missedReason : v.status.toLowerCase())} subtitle={`${fmtDate(v.date)}${v.checkInAt ? ` · ${fmtTime(v.checkInAt)}` : ''} · ${ws.employees.find((e) => e.id === v.employeeId)?.fullName ?? ''}`} right={<StatusBadge status={v.status} />} />
              ))}
            </MList>
          )}
        </MSection>
      </div>
      <EditContactSheet customer={c} open={edit} onClose={() => setEdit(false)} />
    </MScreen>
  );
}

function QuickAction({ icon: Icon, label, onClick, disabled }: { icon: typeof Phone; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex h-16 flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface text-[12.5px] font-medium text-ink-2 shadow-card active:bg-slate-50 disabled:opacity-40">
      <Icon size={19} className="text-brand-700" />
      {label}
    </button>
  );
}

function EditContactSheet({ customer, open, onClose }: { customer: Customer; open: boolean; onClose: () => void }) {
  const { me, term } = useMobileCtx();
  const [form, setForm] = useState({ contactPerson: customer.contactPerson, phone: customer.phone, address: customer.address });
  const phoneOk = /^[6-9]\d{9}$/.test(form.phone);
  const save = () => {
    const base = { contactPerson: customer.contactPerson, phone: customer.phone, address: customer.address };
    const changes = Object.fromEntries(Object.entries(form).filter(([k, v]) => base[k as keyof typeof base] !== v));
    if (!Object.keys(changes).length) return onClose();
    if (!phoneOk) return toast.error('Enter a valid 10-digit mobile number');
    const baseSub = Object.fromEntries(Object.keys(changes).map((k) => [k, base[k as keyof typeof base]]));
    if (perform({ kind: 'CUSTOMER_UPDATE', employeeId: me.id, customerId: customer.id, changes, base: baseSub }, { successMessage: `${term.customer} updated` })) onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title="Edit contact details" footer={<MButton onClick={save}>Save</MButton>}>
      <div className="space-y-3">
        <MField label="Contact person">
          <MInput value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
        </MField>
        <MField label="Phone" required error={!phoneOk ? 'Enter a valid 10-digit mobile number' : null}>
          <MInput type="tel" inputMode="numeric" maxLength={10} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '') })} />
        </MField>
        <MField label="Address">
          <MTextarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </MField>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ onboarding */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(the|and|&|store|stores|shop|medical|medicals|enterprises|traders|agency|agencies|pvt|ltd|co)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');

function similar(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  // bigram Dice coefficient
  const grams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  for (const g of gx) if (gy.has(g)) hit++;
  return (2 * hit) / (gx.size + gy.size || 1) >= 0.72;
}

export function NewCustomerScreen() {
  const { ws, me, perms, term, policy } = useMobileCtx();
  const navigate = useNavigate();
  const ent = ws.entities.find((e) => e.key === 'customer' || e.isSystem);
  const fields: FieldDef[] = useMemo(() => (ent?.fields ?? []).filter((f) => f.key !== 'code').map((f) => (f.key === 'type' && ws.customerTypes.length ? { ...f, options: ws.customerTypes } : f)), [ent, ws.customerTypes]);
  const here = lastKnownPosition(ws, me.id);
  const [values, setValues] = useState<Record<string, unknown>>(() => ({ city: me.city, category: 'C' }));
  const [photos, setPhotos] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dupAck, setDupAck] = useState(false);
  const refOpts = useMemo(() => referenceOptions(ws, me.id), [ws, me.id]);
  const loc = values.location as { lat: number; lng: number } | undefined;
  const name = String(values.name ?? '');
  const phone = String(values.phone ?? '');
  const dups = useMemo(() => {
    if (!name && !phone) return [];
    return ws.customers
      .filter((c) => c.status !== 'REJECTED')
      .map((c) => {
        const reasons: string[] = [];
        if (phone.length === 10 && c.phone === phone) reasons.push('same phone number');
        if (policy.customer.fuzzyNameMatch && name.length >= 3 && similar(c.name, name)) {
          const dist = loc ? distanceM(loc, c.location) : null;
          if (dist === null || dist <= policy.customer.duplicateRadiusM) reasons.push(dist === null ? 'similar name' : `similar name ${Math.round(dist)} m away`);
        }
        return { c, reasons };
      })
      .filter((x) => x.reasons.length)
      .slice(0, 3);
  }, [ws.customers, name, phone, loc, policy.customer]);

  if (!perms.has('customer.record.create')) return <MScreen header={<MHeader title={`New ${term.customer.toLowerCase()}`} back />}><MEmpty icon={Building2} title="Not allowed" text={`Your role cannot add ${term.customers.toLowerCase()}.`} /></MScreen>;

  const submit = () => {
    const e = validateValues(fields, values);
    setErrors(e);
    if (Object.keys(e).length) return toast.error('Check the form', `${Object.keys(e).length} field(s) need attention`);
    if (photos.length === 0) return toast.error('Photo required', 'Capture a photo at the location.');
    if (dups.length && !dupAck) return toast.warning('Possible duplicate', 'Review the match below, then confirm to submit anyway.');
    const id = uid('cust');
    const sys = new Set((ent?.fields ?? []).filter((f) => f.system).map((f) => f.key));
    const data = Object.fromEntries(Object.entries(values).filter(([k]) => !sys.has(k)));
    const g = loc ?? here;
    const customer: Customer = {
      id,
      code: `MB-${String(hashString(id) % 90000 + 10000)}`,
      name: name.trim(),
      type: String(values.type ?? ws.customerTypes[0] ?? 'Retailer'),
      category: (String(values.category ?? 'C') as CustomerClass) || 'C',
      contactPerson: String(values.contactPerson ?? ''),
      phone,
      address: String(values.address ?? ''),
      city: String(values.city ?? me.city),
      pincode: String(values.pincode ?? ''),
      territoryNodeId: me.territoryNodeIds[0] ?? ws.nodes.find((n) => n.treeKey === 'TERRITORY')?.id ?? '',
      location: { lat: g.lat, lng: g.lng },
      geofenceRadiusM: policy.visit.radiusM,
      status: policy.customer.onboardingNeedsVerification ? 'PENDING_VERIFICATION' : 'ACTIVE',
      ownerUserId: me.id,
      source: 'MOBILE',
      createdAt: nowISO(),
      createdBy: me.id,
      data,
      duplicateOfId: dups[0]?.c.id,
    };
    if (perform({ kind: 'CUSTOMER_CREATE', employeeId: me.id, customer }, { successMessage: policy.customer.onboardingNeedsVerification ? `${term.customer} submitted for verification` : `${term.customer} added` })) navigate(`/m/customers/${id}`, { replace: true });
  };

  return (
    <MScreen header={<MHeader title={`New ${term.customer.toLowerCase()}`} subtitle={`Form from the “${ent?.displayName ?? term.customer}” entity`} back />} footer={<MButton icon={UserPlus} onClick={submit}>{dups.length && !dupAck ? 'Review duplicate' : policy.customer.onboardingNeedsVerification ? 'Submit for verification' : `Add ${term.customer.toLowerCase()}`}</MButton>}>
      <div className="space-y-3 px-4 py-4">
        {policy.customer.onboardingNeedsVerification && <div className="rounded-xl bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">New {term.customers.toLowerCase()} stay “pending verification” until your {term.manager.toLowerCase()} approves them.</div>}
        <MCard>
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[14px] font-semibold">Photo at location *</div>
            <SimTag>Simulated camera</SimTag>
          </div>
          <PhotoCapture value={photos} onChange={(v) => setPhotos(v as string[])} mobile max={2} />
        </MCard>
        <MCard>
          <DynamicForm fields={fields} values={values} onChange={(v) => { setValues(v); setDupAck(false); if (Object.keys(errors).length) setErrors(validateValues(fields, v)); }} errors={errors} mobile referenceOptions={refOpts} currentLocation={here} />
        </MCard>
        {dups.length > 0 && (
          <MCard className="border-amber-300">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-amber-900">
              <AlertTriangle size={17} /> Possible duplicate
            </div>
            <div className="mt-2 space-y-2">
              {dups.map(({ c, reasons }) => (
                <div key={c.id} className="rounded-lg bg-amber-50 px-3 py-2 text-[13px]">
                  <div className="font-medium">{c.name}</div>
                  <div className="text-amber-900">
                    {c.code} · {c.city} — {reasons.join(', ')}
                  </div>
                </div>
              ))}
            </div>
            <label className="mt-3 flex min-h-11 items-center gap-3 text-[13.5px]">
              <input type="checkbox" checked={dupAck} onChange={(e) => setDupAck(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
              This is a different {term.customer.toLowerCase()} — submit and flag for review
            </label>
          </MCard>
        )}
        <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
          <MapPin size={13} /> Location defaults to your current (simulated) GPS fix if not captured.
        </p>
      </div>
    </MScreen>
  );
}
