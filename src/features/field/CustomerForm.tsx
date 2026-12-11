/**
 * Customer create / edit dialog (dynamic customer entity) and the onboarding verification panel.
 * Shared by the customer list and Customer 360.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, MapPin, Pencil, UserPlus, XCircle } from 'lucide-react';
import type { Customer, LatLng, Workspace } from '@/types';
import { createApproval } from '@/lib/approvals';
import { defaultValues, displayValue, validateValues } from '@/lib/forms';
import { childrenOf, levelById, nodeById, pathOf, treeNodes } from '@/lib/hierarchy';
import { notify } from '@/lib/notify';
import { resolvePolicy } from '@/lib/policy';
import { fmtDateTime, nowISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTerm } from '@/hooks';
import { Badge, Button, Callout, Dialog, Field, KeyValue, NumberInput, Select, SimulatedBadge, StatusBadge, Textarea } from '@/components/ui';
import { DynamicForm } from '@/components/domain/DynamicForm';
import { SimulatedMap, boundaryToLatLngs, type MapMarker } from '@/components/domain/SimulatedMap';
import { ApprovalRoute, empName } from '@/components/domain/Common';
import { CLASS_COLOR, CLASS_TONE, applyCustomerValues, customerFields, customerValues, pendingApprovalFor } from './helpers';
import { decideFor, findDuplicates, nextCustomerId, suggestCustomerCode } from './ops';

/** Leaf territory nodes (where customers live), labelled with their full path. */
export function territoryLeafOptions(ws: Workspace, include?: string | null): { value: string; label: string }[] {
  const nodes = treeNodes(ws, 'TERRITORY').filter((n) => childrenOf(ws, n.id, 'TERRITORY').length === 0 || n.id === include);
  return nodes
    .map((n) => ({ value: n.id, label: pathOf(ws, n.id).slice(1).map((p) => p.name).join(' › ') || n.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function nodeCenter(ws: Workspace, nodeId: string | null | undefined): LatLng | undefined {
  const n = nodeById(ws, nodeId);
  if (!n) return undefined;
  if (n.center) return n.center;
  if (n.boundary?.type === 'CIRCLE') return { lat: n.boundary.center[0], lng: n.boundary.center[1] };
  if (n.boundary?.type === 'POLYGON' && n.boundary.points.length) {
    const pts = n.boundary.points;
    return { lat: pts.reduce((s, p) => s + p[0], 0) / pts.length, lng: pts.reduce((s, p) => s + p[1], 0) / pts.length };
  }
  return undefined;
}

export function CustomerFormDialog({ ws, open, onClose, customerId, onSaved }: { ws: Workspace; open: boolean; onClose: () => void; customerId?: string | null; onSaved?: (id: string, pendingVerification: boolean) => void }) {
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const scope = useScope();
  const editing = customerId ? ws.customers.find((c) => c.id === customerId) : undefined;
  const fields = useMemo(() => customerFields(ws), [ws]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [territoryId, setTerritoryId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [radius, setRadius] = useState<number | null>(50);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dups, setDups] = useState<Customer[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setDups(null);
    if (editing) {
      setValues(customerValues(editing));
      setTerritoryId(editing.territoryNodeId);
      setOwnerId(editing.ownerUserId ?? '');
      setRadius(editing.geofenceRadiusM);
    } else {
      setValues({ ...defaultValues(fields) });
      setTerritoryId('');
      setOwnerId('');
      setRadius(resolvePolicy(ws, me.id).effective.visit.radiusM ?? 50);
    }
  }, [open, customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const territoryOpts = useMemo(() => territoryLeafOptions(ws, editing?.territoryNodeId), [ws, editing?.territoryNodeId]);
  const owners = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && scope.employeeIds.has(e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, scope.employeeIds]);
  const terrNode = nodeById(ws, territoryId);
  const center = nodeCenter(ws, territoryId);
  const loc = values.location as LatLng | undefined;

  const pickTerritory = (id: string) => {
    setTerritoryId(id);
    if (!ownerId) {
      const anc = new Set(pathOf(ws, id).map((n) => n.id));
      const suggested = owners.find((e) => e.territoryNodeIds.includes(id)) ?? owners.find((e) => e.territoryNodeIds.some((t) => anc.has(t)) && e.designation.toLowerCase().includes('exec'));
      if (suggested) setOwnerId(suggested.id);
    }
    if (!values.city) {
      const city = pathOf(ws, id).find((n) => levelById(ws, n.levelId)?.levelName.toLowerCase() === 'city');
      if (city) setValues((v) => ({ ...v, city: city.name }));
    }
  };

  const mapMarkers: MapMarker[] = useMemo(() => {
    if (!territoryId) return [];
    const others = ws.customers.filter((c) => c.territoryNodeId === territoryId && c.id !== customerId).slice(0, 80);
    const out: MapMarker[] = others.map((c) => ({ id: c.id, pos: c.location, kind: 'point', color: CLASS_COLOR[c.category], faded: true, title: c.name }));
    if (loc) out.push({ id: 'new', pos: loc, kind: 'pin', color: '#dc2626', label: (values.name as string) || 'New', selected: true });
    return out;
  }, [ws.customers, territoryId, customerId, loc, values.name]);

  const save = (force = false) => {
    const errs = validateValues(fields, values);
    const code = String(values.code ?? '').trim();
    if (code && ws.customers.some((c) => c.code.toLowerCase() === code.toLowerCase() && c.id !== customerId)) errs.code = 'Code already in use';
    if (!territoryId) errs.__territory = `Choose a ${term.territory.toLowerCase()}`;
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Check the form', `${Object.keys(errs).length} field(s) need attention.`);
      return;
    }
    const pol = resolvePolicy(ws, me.id).effective.customer;
    const location = loc ?? center ?? { lat: 0, lng: 0 };
    if (!editing && !force) {
      let found = findDuplicates(ws, { id: '', name: String(values.name ?? ''), phone: String(values.phone ?? ''), location }, pol.duplicateRadiusM);
      if (!pol.fuzzyNameMatch) found = found.filter((c) => c.phone === values.phone);
      if (found.length) {
        setDups(found);
        return;
      }
    }
    const dupOf = !editing && dups?.length ? dups[0] : undefined;
    const needsVerification = !editing && ((pol.onboardingNeedsVerification && !perms.has('customer.record.verify')) || !!dupOf);
    let savedId = customerId ?? '';
    const before = editing ? { name: editing.name, code: editing.code, class: editing.category, owner: empName(ws, editing.ownerUserId), territory: nodeById(ws, editing.territoryNodeId)?.name } : undefined;
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        if (editing) {
          const c = w.customers.find((x) => x.id === customerId);
          if (!c) throw new Error(`${term.customer} not found`);
          const prevOwner = c.ownerUserId;
          applyCustomerValues(c, { ...values, location });
          c.territoryNodeId = territoryId;
          c.ownerUserId = ownerId || null;
          c.geofenceRadiusM = radius ?? c.geofenceRadiusM;
          if (ownerId && ownerId !== prevOwner) notify(w, [ownerId], { title: `${term.customer} assigned to you`, body: `${c.name} (${c.code}) is now in your list`, eventKey: 'customer.assigned', module: 'Customers', link: 'customers' });
          return;
        }
        const c: Customer = {
          id: nextCustomerId(w),
          code: '',
          name: '',
          type: '',
          category: 'C',
          contactPerson: '',
          phone: '',
          address: '',
          city: '',
          pincode: '',
          territoryNodeId: territoryId,
          location,
          geofenceRadiusM: radius ?? 50,
          status: needsVerification ? 'PENDING_VERIFICATION' : 'ACTIVE',
          ownerUserId: ownerId || null,
          source: 'WEB',
          createdAt: nowISO(),
          createdBy: me.id,
          data: {},
        };
        applyCustomerValues(c, { ...values, location });
        if (dupOf) c.duplicateOfId = dupOf.id;
        if (!needsVerification) c.verificationNote = 'Created and verified on web';
        w.customers.unshift(c);
        savedId = c.id;
        if (needsVerification) {
          createApproval(w, {
            type: 'CUSTOMER_ONBOARDING',
            refId: c.id,
            title: `New ${term.customer.toLowerCase()}: ${c.name}`,
            summary: `${c.type} · Class ${c.category} · added on web${dupOf ? ` · possible duplicate of ${dupOf.name}` : ''}`,
            requesterId: me.id,
            context: { category: c.category, customerType: c.type },
          });
        }
        if (ownerId && ownerId !== me.id) notify(w, [ownerId], { title: `New ${term.customer.toLowerCase()} assigned`, body: `${c.name} (${c.code})`, eventKey: 'customer.assigned', module: 'Customers', link: 'customers' });
      },
      {
        audit: editing
          ? { module: 'Customers', action: 'customer.updated', target: `${values.name} (${values.code})`, before, after: { name: values.name, code: values.code, class: values.category, owner: empName(ws, ownerId), territory: terrNode?.name } }
          : { module: 'Customers', action: 'customer.created', target: `${values.name} (${values.code})`, after: { type: values.type, class: values.category, territory: terrNode?.name, owner: empName(ws, ownerId), status: needsVerification ? 'PENDING_VERIFICATION' : 'ACTIVE', duplicateOf: dupOf?.code } },
      },
    );
    if (!ok) return;
    if (editing) toast.success(`${term.customer} updated`, String(values.name));
    else if (needsVerification) toast.info(`${term.customer} sent for verification`, dupOf ? `Flagged as a possible duplicate of ${dupOf.name}.` : 'An approver must verify it before it can be planned.');
    else toast.success(`${term.customer} created`, `${values.name} is active and can be added to ${term.beatPlans.toLowerCase()}.`);
    onSaved?.(savedId, needsVerification);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="2xl"
      icon={editing ? Pencil : UserPlus}
      title={editing ? `Edit ${term.customer.toLowerCase()}` : `New ${term.customer.toLowerCase()}`}
      description={`Fields come from the ${term.customer.toLowerCase()} entity definition (Dynamic Entity Engine) — add fields in Entity builder and they appear here.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {dups?.length ? (
            <Button variant="primary" icon={AlertTriangle} onClick={() => save(true)}>
              Save as possible duplicate
            </Button>
          ) : (
            <Button variant="primary" onClick={() => save()}>
              {editing ? 'Save changes' : `Create ${term.customer.toLowerCase()}`}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {dups?.length ? (
          <Callout tone="warning" title="Possible duplicate found" icon={AlertTriangle}>
            {dups.slice(0, 3).map((c) => (
              <div key={c.id}>
                {c.name} · {c.code} · {c.phone} · <StatusBadge status={c.status} />
              </div>
            ))}
            <div className="mt-1">Saving will send this {term.customer.toLowerCase()} for verification with a duplicate flag (same phone, or a similar name within the policy radius).</div>
          </Callout>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={term.territory} required error={errors.__territory} className="sm:col-span-2">
            <Select value={territoryId} onChange={pickTerritory} options={territoryOpts} placeholder={`Select ${term.territory.toLowerCase()}…`} invalid={!!errors.__territory} />
          </Field>
          <Field label="Owner" hint="Auto-suggested from the territory">
            <Select value={ownerId} onChange={setOwnerId} options={owners.map((e) => ({ value: e.id, label: e.fullName }))} placeholder="Unassigned" />
          </Field>
        </div>
        <DynamicForm
          fields={fields}
          values={values}
          onChange={(v) => {
            setValues(v);
            if (dups) setDups(null);
          }}
          errors={errors}
          currentLocation={center}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Geofence radius" hint="Check-in radius for this outlet">
            <NumberInput value={radius} onChange={setRadius} min={10} max={1000} unit="m" />
          </Field>
          {!editing && (
            <Field label="Code suggestion">
              <Button size="sm" onClick={() => setValues((v) => ({ ...v, code: suggestCustomerCode(ws, String(v.type || term.customer), String(v.city || terrNode?.name || '')) }))}>
                Generate code
              </Button>
            </Field>
          )}
        </div>
        {territoryId && (
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-xs text-ink-3">
              <MapPin size={13} /> Click the map to set the location <SimulatedBadge label="Simulated GPS" />
            </div>
            <SimulatedMap
              height={220}
              compact
              markers={mapMarkers}
              polygons={terrNode?.boundary?.type === 'POLYGON' ? [{ id: terrNode.id, points: boundaryToLatLngs(terrNode.boundary.points), color: '#2563eb', label: terrNode.name, dashed: true }] : []}
              circles={terrNode?.boundary?.type === 'CIRCLE' ? [{ id: terrNode.id, center: { lat: terrNode.boundary.center[0], lng: terrNode.boundary.center[1] }, radiusM: terrNode.boundary.radiusM, color: '#2563eb', dashed: true }] : []}
              fit={terrNode?.boundary?.type === 'POLYGON' ? boundaryToLatLngs(terrNode.boundary.points) : loc ? [loc] : center ? [center] : undefined}
              onMapClick={(pos) => setValues((v) => ({ ...v, location: { lat: +pos.lat.toFixed(6), lng: +pos.lng.toFixed(6), accuracy: 10 } }))}
              seed={territoryId}
            />
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Verification of a customer onboarded from the field: details, duplicate comparison, approval route and decision. */
export function CustomerVerifyPanel({ ws, customer, onDone }: { ws: Workspace; customer: Customer; onDone?: () => void }) {
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const [note, setNote] = useState('');
  const req = pendingApprovalFor(ws, 'CUSTOMER_ONBOARDING', customer.id);
  const dup = customer.duplicateOfId ? ws.customers.find((c) => c.id === customer.duplicateOfId) : undefined;
  const fields = customerFields(ws);
  const canVerify = perms.has('customer.record.verify');

  const decideIt = (decision: 'APPROVED' | 'REJECTED') => {
    if (decision === 'REJECTED' && !note.trim()) {
      toast.error('Add a note', 'A reason is required to reject.');
      return;
    }
    let msg = '';
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        if (pendingApprovalFor(w, 'CUSTOMER_ONBOARDING', customer.id)) {
          msg = decideFor(w, me.id, 'CUSTOMER_ONBOARDING', customer.id, decision, note || undefined);
        } else {
          const c = w.customers.find((x) => x.id === customer.id);
          if (!c) throw new Error('Not found');
          c.status = decision === 'APPROVED' ? 'ACTIVE' : 'REJECTED';
          c.verificationNote = note || (decision === 'APPROVED' ? 'Verified' : 'Rejected');
          msg = decision === 'APPROVED' ? 'Verified' : 'Rejected';
        }
        const c = w.customers.find((x) => x.id === customer.id);
        if (c && c.createdBy && c.createdBy !== me.id && c.status !== 'PENDING_VERIFICATION')
          notify(w, [c.createdBy], { title: `${term.customer} ${c.status === 'ACTIVE' ? 'verified' : 'rejected'}`, body: `${c.name}${note ? ` — ${note}` : ''}`, eventKey: 'customer.verified', module: 'Customers', link: 'customers' });
      },
      { audit: { module: 'Customers', action: decision === 'APPROVED' ? 'customer.verified' : 'customer.rejected', target: `${customer.name} (${customer.code})`, before: { status: customer.status }, after: { decision, note } } },
    );
    if (ok) {
      toast.success(decision === 'APPROVED' ? 'Verification recorded' : 'Rejected', msg);
      setNote('');
      onDone?.();
    }
  };

  const markers: MapMarker[] = [{ id: customer.id, pos: customer.location, kind: 'customer', color: CLASS_COLOR[customer.category], label: customer.name, selected: true }];
  if (dup) markers.push({ id: dup.id, pos: dup.location, kind: 'customer', color: '#dc2626', label: `Existing: ${dup.name}` });

  return (
    <div className="space-y-4">
      {dup && (
        <Callout tone="warning" title="Possible duplicate" icon={AlertTriangle}>
          Matches existing {term.customer.toLowerCase()} <b>{dup.name}</b> ({dup.code}) · {dup.phone === customer.phone ? 'same phone number' : 'similar name nearby'}.
        </Callout>
      )}
      <div className={dup ? 'grid grid-cols-1 gap-3 md:grid-cols-2' : ''}>
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            New record <Badge tone={CLASS_TONE[customer.category]}>Class {customer.category}</Badge>
          </div>
          <KeyValue
            cols={1}
            items={fields
              .filter((f) => !['photo', 'signature'].includes(f.type))
              .slice(0, 12)
              .map((f) => ({ label: f.label, value: displayValue(f, customerValues(customer)[f.key]) }))}
          />
        </div>
        {dup && (
          <div className="rounded-lg border border-red-200 bg-red-50/40 p-3">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
              Existing record <StatusBadge status={dup.status} />
            </div>
            <KeyValue
              cols={1}
              items={fields
                .filter((f) => !['photo', 'signature'].includes(f.type))
                .slice(0, 12)
                .map((f) => ({ label: f.label, value: displayValue(f, customerValues(dup)[f.key]) }))}
            />
          </div>
        )}
      </div>
      <SimulatedMap height={200} compact markers={markers} seed={customer.id} />
      <div className="text-xs text-ink-3">
        Added by {empName(ws, customer.createdBy)} via {customer.source.toLowerCase()} · {fmtDateTime(customer.createdAt)}
      </div>
      {req && <ApprovalRoute ws={ws} req={req} />}
      {customer.status === 'PENDING_VERIFICATION' && (
        <div className="space-y-2 rounded-lg border border-line bg-slate-50/60 p-3">
          <Field label="Verification note" hint="Required to reject; shown to the requester">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Verified GST and shop photo" />
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="danger" icon={XCircle} onClick={() => decideIt('REJECTED')} disabled={!canVerify} title={canVerify ? undefined : 'Requires customer.record.verify'}>
              Reject
            </Button>
            <Button variant="success" icon={CheckCircle2} onClick={() => decideIt('APPROVED')} disabled={!canVerify} title={canVerify ? undefined : 'Requires customer.record.verify'}>
              Verify
            </Button>
          </div>
        </div>
      )}
      {customer.verificationNote && customer.status !== 'PENDING_VERIFICATION' && (
        <Callout tone={customer.status === 'REJECTED' ? 'danger' : 'success'} title={customer.status === 'REJECTED' ? 'Rejected' : 'Verified'}>
          {customer.verificationNote}
        </Callout>
      )}
    </div>
  );
}
