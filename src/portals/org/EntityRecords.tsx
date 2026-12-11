import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowRight, Boxes, Camera, Download, Lock, MapPin, MessageSquare, Pencil, PenLine, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { EntityDef, EntityRecord, FieldDef, LatLng, WorkflowDef, WorkflowTransition } from '@/types';
import { defaultValues, isFieldVisible, validateValues } from '@/lib/forms';
import { createApproval } from '@/lib/approvals';
import { isOrgAdmin, userRoleIds } from '@/lib/rbac';
import { DynIcon } from '@/lib/icons';
import { cn, downloadText, toCsv, uid } from '@/lib/utils';
import { fmtDateTime, nowISO, relativeTime, todayISO } from '@/lib/time';
import { ENTITY_ACTIONS, entityPerm } from '@/data/permissions';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { useSession } from '@/store/session';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, DataTable, Dialog, Drawer, EmptyState, FilterBar, PageHeader, Panel, SearchInput, Select, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { DynamicField, DynamicForm, PhotoTile } from '@/components/domain/DynamicForm';
import { EmployeeCell, empName } from '@/components/domain/Common';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { cellText, listFields, recordLabel, referenceOptionsFor } from '@/features/studio/records';

export default function EntityRecordsPage() {
  const { entityKey = '' } = useParams();
  const ws = useWorkspace();
  const perms = usePerms();
  const term = useTerm();
  const ent = ws.entities.find((e) => e.key === entityKey);

  if (!ent) {
    return (
      <>
        <PageHeader title="Records" />
        <EmptyState icon={Boxes} title={`No entity “${entityKey}”`} description="It may have been deleted or renamed. Entities are defined in the Entity builder." action={<Link to="/org/studio/entities" className="text-sm font-medium text-brand-700 hover:underline">Open Entity builder</Link>} />
      </>
    );
  }
  if (ent.isSystem) {
    return (
      <>
        <PageHeader title={ent.pluralName} />
        <EmptyState icon={Boxes} title={`${term.customers} have their own screen`} description="The core customer entity is managed with verification, territory and Customer 360 views." action={<Link to="/org/customers" className="text-sm font-medium text-brand-700 hover:underline">Open {term.customers}</Link>} />
      </>
    );
  }
  if (!perms.has(entityPerm(ent.key, 'view'))) {
    return (
      <>
        <PageHeader title={ent.pluralName} />
        <EmptyState icon={Lock} title="No permission" description={`Viewing ${ent.pluralName.toLowerCase()} requires “${entityPerm(ent.key, 'view')}”.`} />
      </>
    );
  }
  return <RecordsScreen key={ent.key} ent={ent} />;
}

function RecordsScreen({ ent }: { ent: EntityDef }) {
  const ws = useWorkspace();
  const perms = usePerms();
  const scope = useScope();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [editing, setEditing] = useState<EntityRecord | 'new' | null>(null);
  const can = (a: (typeof ENTITY_ACTIONS)[number]) => perms.has(entityPerm(ent.key, a)) && (a === 'view' || !block);
  const wf = ws.workflows.find((w) => w.key === ent.workflowKey);
  const cols = listFields(ent);

  const inScope = (r: EntityRecord) => {
    if (scope.scope === 'ORG') return true;
    if (r.ownerUserId && scope.employeeIds.has(r.ownerUserId)) return true;
    return ent.fields.some((f) => f.type === 'reference' && f.referenceEntity === 'customer' && scope.customerIds.has(String(r.data[f.key] ?? '')));
  };
  const all = useMemo(() => ws.records.filter((r) => r.entityKey === ent.key && inScope(r)), [ws.records, ent.key, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = all.filter((r) => {
    if (status && r.status !== status) return false;
    if (owner && r.ownerUserId !== owner) return false;
    if (q) {
      const hay = ent.fields.map((f) => cellText(ws, f, r.data[f.key])).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });
  const statusCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of all) m.set(r.status, (m.get(r.status) ?? 0) + 1);
    return m;
  }, [all]);
  const statuses = wf ? wf.states.map((s) => s.key) : Array.from(statusCounts.keys());
  const owners = Array.from(new Set(all.map((r) => r.ownerUserId).filter(Boolean))) as string[];
  const openId = params.get('id');
  const open = openId ? ws.records.find((r) => r.id === openId && r.entityKey === ent.key) : undefined;

  const setOpen = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('id', id);
    else p.delete('id');
    setParams(p);
  };

  const exportCsv = () => {
    const columns = [...ent.fields.map((f) => ({ key: f.key, label: f.label })), { key: '__status', label: 'Status' }, { key: '__owner', label: 'Owner' }, { key: '__created', label: 'Created' }];
    const data = rows.map((r) => ({ ...Object.fromEntries(ent.fields.map((f) => [f.key, cellText(ws, f, r.data[f.key])])), __status: stateLabel(wf, r.status), __owner: empName(ws, r.ownerUserId), __created: fmtDateTime(r.createdAt) }));
    downloadText(`${ent.key}_records_${todayISO()}.csv`, toCsv(data, columns), 'text/csv');
    mutateWs(() => {}, { audit: { module: 'Records', action: 'records.exported', target: `${ent.pluralName} (CSV)`, after: { rows: rows.length } }, quiet: true });
    toast.success('CSV downloaded', `${rows.length} ${ent.pluralName.toLowerCase()}`);
  };

  const columns: Column<EntityRecord>[] = [
    // Dynamic field columns are namespaced so a field called e.g. "owner" or "status" cannot collide with the system columns.
    ...cols.map<Column<EntityRecord>>((f, i) => ({
      key: `field:${f.key}`,
      header: f.label,
      sortValue: (r) => {
        const v = r.data[f.key];
        return typeof v === 'number' ? v : cellText(ws, f, v);
      },
      align: f.type === 'number' || f.type === 'currency' ? 'right' : undefined,
      hideBelow: i >= 3 ? 'lg' : i >= 2 ? 'md' : undefined,
      cell: (r) => {
        const v = r.data[f.key];
        if (f.type === 'reference' && f.referenceEntity === 'customer' && v) {
          return (
            <Link to={`/org/customers/${v}`} onClick={(e) => e.stopPropagation()} className="text-brand-700 hover:underline">
              {cellText(ws, f, v)}
            </Link>
          );
        }
        return <span className={cn(i === 0 && 'font-medium')}>{cellText(ws, f, v)}</span>;
      },
    })),
    { key: 'status', header: 'Status', cell: (r) => <StateBadge wf={wf} status={r.status} />, sortValue: (r) => r.status },
    { key: 'owner', header: 'Owner', cell: (r) => <EmployeeCell ws={ws} id={r.ownerUserId} />, sortValue: (r) => empName(ws, r.ownerUserId), hideBelow: 'md' },
    { key: 'updated', header: 'Updated', cell: (r) => <span className="text-ink-3">{relativeTime(r.updatedAt)}</span>, sortValue: (r) => r.updatedAt, hideBelow: 'sm' },
  ];

  return (
    <>
      <PageHeader
        icon={Boxes}
        title={ent.pluralName}
        description={ent.description || `Records of the ${ent.displayName} entity — screen generated from its metadata.`}
        badge={<Badge tone={ent.source === 'TENANT' ? 'blue' : 'violet'}>{ent.source === 'TENANT' ? 'Custom entity' : 'Blueprint entity'}</Badge>}
        actions={
          <>
            <Button icon={Download} onClick={exportCsv} disabled={rows.length === 0}>
              Export CSV
            </Button>
            <Button variant="primary" icon={Plus} disabled={!can('create')} title={!perms.has(entityPerm(ent.key, 'create')) ? `Requires ${entityPerm(ent.key, 'create')}` : undefined} onClick={() => setEditing('new')}>
              New {ent.displayName.toLowerCase()}
            </Button>
          </>
        }
      />
      {block && <Callout tone="warning" className="mb-4">{block}</Callout>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs text-ink-3">
          <ShieldCheck size={13} /> Your access:
        </span>
        {ENTITY_ACTIONS.map((a) => (
          <Badge key={a} tone={perms.has(entityPerm(ent.key, a)) ? 'green' : 'neutral'} className={cn(!perms.has(entityPerm(ent.key, a)) && 'line-through')}>
            {a}
          </Badge>
        ))}
        <span className="text-xs text-ink-3">· scope {scope.scope.replace(/_/g, ' ').toLowerCase()} · {all.length} visible</span>
      </div>

      {wf && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => setStatus('')} className={cn('rounded-lg border px-3 py-1.5 text-left text-xs', !status ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface hover:bg-slate-50')}>
            <div className="text-ink-3">All</div>
            <div className="tabular text-base font-semibold">{all.length}</div>
          </button>
          {wf.states.map((s) => (
            <button key={s.key} type="button" onClick={() => setStatus(status === s.key ? '' : s.key)} className={cn('rounded-lg border px-3 py-1.5 text-left text-xs', status === s.key ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface hover:bg-slate-50')}>
              <div className="flex items-center gap-1 text-ink-3">
                <StateBadge wf={wf} status={s.key} />
              </div>
              <div className="tabular text-base font-semibold">{statusCounts.get(s.key) ?? 0}</div>
            </button>
          ))}
        </div>
      )}

      <Panel>
        <FilterBar className="border-b border-line p-3">
          <SearchInput value={q} onChange={setQ} placeholder={`Search ${ent.pluralName.toLowerCase()}`} className="w-full sm:w-72" />
          <Select value={status} onChange={setStatus} placeholder="All statuses" options={statuses.map((s) => ({ value: s, label: stateLabel(wf, s) }))} className="w-44" />
          <Select value={owner} onChange={setOwner} placeholder="All owners" options={owners.map((id) => ({ value: id, label: empName(ws, id) }))} className="w-48" />
        </FilterBar>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpen(r.id)}
          initialSort={{ key: 'updated', dir: 'desc' }}
          emptyTitle={all.length ? 'No records match the filters' : `No ${ent.pluralName.toLowerCase()} yet`}
          emptyDescription={all.length ? undefined : can('create') ? `Create the first ${ent.displayName.toLowerCase()} — the form is generated from the entity fields.` : undefined}
        />
      </Panel>

      {open && <RecordDrawer ent={ent} wf={wf} rec={open} onClose={() => setOpen(null)} onEdit={() => setEditing(open)} canEdit={can('edit')} canDelete={can('delete')} />}
      {editing && <RecordEditor ent={ent} wf={wf} rec={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setOpen(id); }} />}
    </>
  );
}

function stateLabel(wf: WorkflowDef | undefined, status: string) {
  return wf?.states.find((s) => s.key === status)?.label ?? status.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

function StateBadge({ wf, status }: { wf: WorkflowDef | undefined; status: string }) {
  const s = wf?.states.find((x) => x.key === status);
  return (
    <Badge tone={s?.tone ?? 'neutral'} dot>
      {stateLabel(wf, status)}
    </Badge>
  );
}

/* ------------------------------------------------------------------ detail */
function RecordDrawer({ ent, wf, rec, onClose, onEdit, canEdit, canDelete }: { ent: EntityDef; wf: WorkflowDef | undefined; rec: EntityRecord; onClose: () => void; onEdit: () => void; canEdit: boolean; canDelete: boolean }) {
  const ws = useWorkspace();
  const me = useMe();
  const [tab, setTab] = useState<'details' | 'history'>('details');
  const [firing, setFiring] = useState<WorkflowTransition | null>(null);
  const myRoles = useMemo(() => new Set(userRoleIds(ws, me.id)), [ws, me.id]);
  const admin = isOrgAdmin(ws, me.id);
  const outgoing = wf ? wf.transitions.filter((t) => t.from === rec.status) : [];
  const history = ws.audit.filter((a) => (a.after as { recordId?: string } | undefined)?.recordId === rec.id || (a.before as { recordId?: string } | undefined)?.recordId === rec.id);
  const geoField = ent.fields.find((f) => f.type === 'geo' && rec.data[f.key]);
  const loc = (geoField ? (rec.data[geoField.key] as LatLng) : undefined) ?? rec.location;
  const state = wf?.states.find((s) => s.key === rec.status);

  const remove = async () => {
    if (!(await confirm({ title: `Delete this ${ent.displayName.toLowerCase()}?`, message: 'The record is removed. The audit trail keeps a copy of its data.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    const ok = mutateWs((w) => void (w.records = w.records.filter((r) => r.id !== rec.id)), { audit: { module: 'Records', action: 'record.deleted', target: `${ent.displayName}: ${recordLabel(ws, rec)}`, before: { recordId: rec.id, status: rec.status, data: rec.data } } });
    if (ok) {
      toast.success('Record deleted');
      onClose();
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={
        <span className="flex items-center gap-2">
          <DynIcon name={ent.icon} size={16} className="text-ink-3" />
          {recordLabel(ws, rec)}
        </span>
      }
      description={
        <span className="flex flex-wrap items-center gap-2">
          <StateBadge wf={wf} status={rec.status} />
          <span>Owner {empName(ws, rec.ownerUserId)} · created {fmtDateTime(rec.createdAt)}</span>
        </span>
      }
      headerExtra={<Tabs size="sm" value={tab} onChange={setTab} items={[{ key: 'details', label: 'Details' }, { key: 'history', label: 'History', count: history.length + 1 }]} />}
      footer={
        <>
          {canDelete && (
            <Button variant="ghost" icon={Trash2} className="mr-auto text-red-600 hover:bg-red-50" onClick={remove}>
              Delete
            </Button>
          )}
          <Button icon={Pencil} disabled={!canEdit} onClick={onEdit}>
            Edit
          </Button>
        </>
      }
    >
      {tab === 'details' ? (
        <div className="space-y-5">
          {wf && (
            <section className="rounded-lg border border-line p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-ink-3">Workflow · {wf.name}</div>
                {state?.slaHours ? <span className="text-xs text-ink-3">SLA {state.slaHours}h in this state</span> : null}
              </div>
              {state?.isFinal || outgoing.length === 0 ? (
                <p className="text-[13px] text-ink-2">{state?.isFinal ? 'Final state — no further actions.' : 'No transitions from this state.'}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {outgoing.map((t) => {
                    const roleOk = admin || t.allowedRoleIds.length === 0 || t.allowedRoleIds.some((r) => myRoles.has(r));
                    const allowed = roleOk && canEdit;
                    const ev = [t.evidence.photo && 'photo', t.evidence.gps && 'GPS', t.evidence.signature && 'signature', t.evidence.comment && 'comment'].filter(Boolean);
                    const why = !canEdit ? `Requires ${entityPerm(ent.key, 'edit')}` : !roleOk ? `Only: ${t.allowedRoleIds.map((r) => ws.roles.find((x) => x.id === r)?.name).join(', ')}` : ev.length ? `Requires ${ev.join(', ')}` : undefined;
                    return (
                      <Button key={t.id} size="sm" variant={allowed ? 'subtle' : 'secondary'} icon={allowed ? ArrowRight : Lock} disabled={!allowed} title={why} onClick={() => setFiring(t)}>
                        {t.label}
                        {ev.length > 0 && allowed && <span className="text-[10px] opacity-70">({ev.length} evidence)</span>}
                      </Button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {ent.fields
              .filter((f) => isFieldVisible(f, rec.data, ent.fields))
              .map((f) => (
                <div key={f.id} className={cn('min-w-0', (f.type === 'photo' || f.type === 'signature' || f.type === 'textarea' || f.width !== 'half') && 'sm:col-span-2', f.width === 'half' && 'sm:col-span-1')}>
                  <dt className="text-xs font-medium text-ink-3">{f.label}</dt>
                  <dd className="mt-0.5 text-sm break-words text-ink">
                    <FieldValue f={f} value={rec.data[f.key]} />
                  </dd>
                </div>
              ))}
          </dl>

          {loc && (
            <div>
              <div className="mb-1 text-xs font-medium text-ink-3">Location</div>
              <SimulatedMap height={170} compact markers={[{ id: rec.id, pos: loc, color: '#2563eb', kind: 'pin', label: recordLabel(ws, rec) }]} seed={rec.id} />
            </div>
          )}
        </div>
      ) : (
        <Timeline
          items={[
            ...history.map((a) => ({ id: a.id, title: <span><b>{a.actorName}</b> · {a.action.replace('record.', '').replace(/_/g, ' ')}</span>, meta: fmtDateTime(a.at), body: describeHistory(a.after, wf), tone: a.action.includes('deleted') ? ('red' as const) : ('blue' as const) })),
            { id: 'created', title: 'Record created', meta: fmtDateTime(rec.createdAt), tone: 'green' as const },
          ]}
        />
      )}
      {firing && <TransitionDialog ent={ent} wf={wf!} rec={rec} t={firing} onClose={() => setFiring(null)} />}
    </Drawer>
  );
}

function describeHistory(after: unknown, wf: WorkflowDef | undefined): string | undefined {
  if (!after || typeof after !== 'object') return undefined;
  const a = after as { from?: string; to?: string; comment?: string; evidence?: Record<string, unknown>; changed?: string[]; approval?: string };
  const parts: string[] = [];
  if (a.from && a.to) parts.push(`${stateLabel(wf, a.from)} → ${stateLabel(wf, a.to)}`);
  if (a.changed?.length) parts.push(`Changed: ${a.changed.join(', ')}`);
  if (a.evidence) parts.push(`Evidence: ${Object.entries(a.evidence).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}`);
  if (a.approval) parts.push(`Approval ${a.approval}`);
  if (a.comment) parts.push(`“${a.comment}”`);
  return parts.join(' · ') || undefined;
}

function FieldValue({ f, value }: { f: FieldDef; value: unknown }) {
  const ws = useWorkspace();
  if (f.type === 'photo') {
    const list = Array.isArray(value) ? (value as string[]) : typeof value === 'number' ? Array.from({ length: value }, (_, i) => `IMG_${1000 + i}`) : typeof value === 'string' && value ? [value] : [];
    return list.length ? <div className="flex flex-wrap gap-2">{list.map((p, i) => <PhotoTile key={p + i} name={p} size={64} />)}</div> : <span className="text-ink-4">—</span>;
  }
  if (f.type === 'signature') {
    return typeof value === 'string' && value.startsWith('data:') ? <img src={value} alt="Signature" className="h-16 rounded border border-line bg-white" /> : value ? <span className="inline-flex items-center gap-1"><PenLine size={13} /> Signed</span> : <span className="text-ink-4">—</span>;
  }
  if (f.type === 'reference' && f.referenceEntity === 'customer' && value) {
    return (
      <Link to={`/org/customers/${value}`} className="text-brand-700 hover:underline">
        {cellText(ws, f, value)}
      </Link>
    );
  }
  if (f.type === 'geo' && value && typeof value === 'object') {
    const g = value as { lat: number; lng: number; accuracy?: number };
    return (
      <span className="tabular inline-flex items-center gap-1">
        <MapPin size={13} className="text-ink-3" /> {g.lat.toFixed(5)}, {g.lng.toFixed(5)}
        {g.accuracy ? ` · ±${g.accuracy} m` : ''}
      </span>
    );
  }
  return <>{cellText(ws, f, value)}</>;
}

/* ------------------------------------------------------------------ transition with evidence */
function TransitionDialog({ ent, wf, rec, t, onClose }: { ent: EntityDef; wf: WorkflowDef; rec: EntityRecord; t: WorkflowTransition; onClose: () => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const userId = useSession((s) => s.userId);
  const [photos, setPhotos] = useState<unknown>([]);
  const [gps, setGps] = useState<unknown>(undefined);
  const [sig, setSig] = useState<unknown>('');
  const [comment, setComment] = useState('');
  const form = t.evidence.formKey ? ws.forms.find((f) => f.key === t.evidence.formKey) : undefined;
  const [formValues, setFormValues] = useState<Record<string, unknown>>(() => (form ? defaultValues(form.fields) : {}));
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const to = wf.states.find((s) => s.key === t.to);
  const refCustomer = ent.fields.find((f) => f.type === 'reference' && f.referenceEntity === 'customer');
  const custLoc = refCustomer ? ws.customers.find((c) => c.id === rec.data[refCustomer.key])?.location : undefined;
  const photoCount = Array.isArray(photos) ? photos.length : 0;
  const missing = [t.evidence.photo && photoCount === 0 && 'at least one photo', t.evidence.gps && !gps && 'a GPS fix', t.evidence.signature && !sig && 'a signature', t.evidence.comment && comment.trim().length < 3 && 'a comment'].filter(Boolean) as string[];

  const submit = () => {
    if (missing.length) return toast.error('Evidence missing', `Provide ${missing.join(', ')}.`);
    if (form) {
      const errs = validateValues(form.fields, formValues);
      setFormErrors(errs);
      if (Object.keys(errs).length) return toast.error('Fix the evidence form');
    }
    const valueField = ent.fields.find((f) => f.type === 'currency' && /value|amount|total/.test(f.key)) ?? ent.fields.find((f) => f.type === 'currency');
    const amount = valueField ? Number(rec.data[valueField.key] ?? 0) : undefined;
    const routeAsOrder = t.requiresApproval && (ent.key === 'order' || ent.key.includes('order'));
    const requesterId = rec.ownerUserId && ws.employees.some((e) => e.id === rec.ownerUserId) ? rec.ownerUserId : userId;
    let approval: { code: string; status: string; levels: number } | undefined;
    const ok = mutateWs(
      (w) => {
        const r = w.records.find((x) => x.id === rec.id);
        if (!r) throw new Error('Record not found');
        if (r.status !== t.from) throw new Error('The record changed state meanwhile — reopen it.');
        r.status = t.to;
        r.updatedAt = nowISO();
        if (t.evidence.gps && gps && ent.hasLocation) r.location = gps as LatLng;
        if (routeAsOrder) {
          const req = createApproval(w, { type: 'ORDER', refId: r.id, title: `${ent.displayName} ${recordLabel(w, r)}`, summary: `${t.label} by ${me.fullName} · ${ent.displayName}`, requesterId, amount });
          approval = { code: req.code, status: req.status, levels: req.steps.length };
        }
      },
      {
        audit: {
          module: 'Records',
          action: 'record.transition',
          target: `${ent.displayName}: ${recordLabel(ws, rec)}`,
          before: { recordId: rec.id, status: rec.status },
          after: { recordId: rec.id, from: rec.status, to: t.to, comment: comment.trim() || undefined, evidence: { photos: photoCount, gps: !!gps, signature: !!sig, form: form?.name }, approval: routeAsOrder ? 'requested' : undefined },
        },
      },
    );
    if (ok) {
      toast.success(
        `${t.label} → ${to?.label ?? t.to}`,
        approval
          ? approval.status === 'PENDING'
            ? `Approval ${approval.code} raised for ${empName(ws, requesterId)} — ${approval.levels} level(s), awaiting the first approver.`
            : `Approval ${approval.code}: no approver above ${empName(ws, requesterId)}, auto-approved by policy.`
          : t.requiresApproval
            ? 'Flagged “requires approval”; in this demo approval routing is wired for order entities, so the state was applied directly.'
            : undefined,
      );
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t.label}: ${stateLabel(wf, t.from)} → ${to?.label ?? t.to}`}
      description={`Acting as ${me.fullName}. Evidence rules come from the workflow definition.`}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={missing.length > 0} onClick={submit}>
            Confirm {t.label.toLowerCase()}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {t.requiresApproval && (
          <Callout tone="info">
            This transition requires approval. {ent.key.includes('order') ? <>An ORDER approval is raised for the record owner <b>{empName(ws, rec.ownerUserId ?? userId)}</b> and routed up their reporting chain by the matching approval rule.</> : 'Approval routing is wired for order entities in this demo; here the state is applied directly.'}
          </Callout>
        )}
        {!t.evidence.photo && !t.evidence.gps && !t.evidence.signature && !t.evidence.comment && !form && <p className="text-[13px] text-ink-2">No evidence required. Add an optional note below.</p>}
        {t.evidence.photo && (
          <EvidenceRow icon={Camera} label="Photo (mandatory)">
            <DynamicField field={{ id: 'ev_photo', key: 'photo', label: 'Photo', type: 'photo', required: true, max: 3 }} value={photos} onChange={setPhotos} />
          </EvidenceRow>
        )}
        {t.evidence.gps && (
          <EvidenceRow icon={MapPin} label="GPS location (mandatory)">
            <DynamicField field={{ id: 'ev_gps', key: 'gps', label: 'GPS', type: 'geo', required: true }} value={gps} onChange={setGps} currentLocation={custLoc ?? rec.location} />
          </EvidenceRow>
        )}
        {t.evidence.signature && (
          <EvidenceRow icon={PenLine} label="Signature (mandatory)">
            <DynamicField field={{ id: 'ev_sig', key: 'sig', label: 'Signature', type: 'signature', required: true }} value={sig} onChange={setSig} />
          </EvidenceRow>
        )}
        <EvidenceRow icon={MessageSquare} label={t.evidence.comment ? 'Comment (mandatory)' : 'Comment (optional)'}>
          <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Reason / remarks" />
        </EvidenceRow>
        {form && (
          <div className="rounded-lg border border-line p-3">
            <div className="mb-3 text-xs font-medium text-ink-3">Evidence form · {form.name}</div>
            <DynamicForm fields={form.fields} values={formValues} onChange={setFormValues} errors={formErrors} referenceOptions={referenceOptionsFor(ws)} />
          </div>
        )}
        {missing.length > 0 && <p className="text-xs text-amber-700">Still needed: {missing.join(', ')}.</p>}
      </div>
    </Dialog>
  );
}

function EvidenceRow({ icon: Icon, label, children }: { icon: typeof Camera; label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
        <Icon size={14} /> {label}
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ create / edit */
function RecordEditor({ ent, wf, rec, onClose, onSaved }: { ent: EntityDef; wf: WorkflowDef | undefined; rec: EntityRecord | null; onClose: () => void; onSaved: (id: string) => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const scope = useScope();
  const [values, setValues] = useState<Record<string, unknown>>(() => (rec ? structuredClone(rec.data) : defaultValues(ent.fields)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refOptions = useMemo(() => referenceOptionsFor(ws, scope.scope === 'ORG' ? undefined : scope.customerIds), [ws, scope]);
  const refCustomer = ent.fields.find((f) => f.type === 'reference' && f.referenceEntity === 'customer');
  const cust = refCustomer ? ws.customers.find((c) => c.id === values[refCustomer.key]) : undefined;
  useEffect(() => setErrors({}), [ent.fields]);

  const save = () => {
    const errs = validateValues(ent.fields, values);
    for (const f of ent.fields.filter((x) => x.unique && values[x.key] !== undefined && values[x.key] !== '')) {
      if (ws.records.some((r) => r.entityKey === ent.key && r.id !== rec?.id && String(r.data[f.key]) === String(values[f.key]))) errs[f.key] = `${f.label} must be unique — another record uses this value`;
    }
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Please fix the highlighted fields');
      return;
    }
    const now = nowISO();
    const geoField = ent.fields.find((f) => f.type === 'geo' && values[f.key]);
    const location = ent.hasLocation ? ((geoField ? values[geoField.key] : undefined) as LatLng | undefined) ?? cust?.location ?? rec?.location : undefined;
    if (rec) {
      const changed = ent.fields.filter((f) => JSON.stringify(rec.data[f.key]) !== JSON.stringify(values[f.key])).map((f) => f.label);
      const ok = mutateWs(
        (w) => {
          const r = w.records.find((x) => x.id === rec.id);
          if (!r) throw new Error('Record not found');
          r.data = values;
          r.updatedAt = now;
          if (location) r.location = location;
          if (cust) r.nodeId = cust.territoryNodeId;
        },
        { audit: { module: 'Records', action: 'record.updated', target: `${ent.displayName}: ${recordLabel(ws, rec)}`, before: { recordId: rec.id }, after: { recordId: rec.id, changed } } },
      );
      if (ok) {
        toast.success('Saved', changed.length ? `Changed: ${changed.slice(0, 4).join(', ')}` : 'No field changes');
        onSaved(rec.id);
      }
    } else {
      const initial = wf?.states.find((s) => s.isInitial)?.key ?? 'ACTIVE';
      const created: EntityRecord = { id: uid('rec'), entityKey: ent.key, nodeId: cust?.territoryNodeId ?? me.territoryNodeIds[0] ?? null, ownerUserId: me.id, status: initial, data: values, location, createdAt: now, updatedAt: now };
      const ok = mutateWs((w) => void w.records.unshift(created), { audit: { module: 'Records', action: 'record.created', target: `${ent.displayName}: ${recordLabel(ws, created)}`, after: { recordId: created.id, status: initial } } });
      if (ok) {
        toast.success(`${ent.displayName} created`, wf ? `Starts in “${stateLabel(wf, initial)}”.` : undefined);
        onSaved(created.id);
      }
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={rec ? `Edit ${ent.displayName.toLowerCase()}` : `New ${ent.displayName.toLowerCase()}`}
      description="Form generated from the entity definition — validation and conditional fields follow its metadata."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {rec ? 'Save changes' : 'Create'}
          </Button>
        </>
      }
    >
      {Object.keys(errors).length > 0 && <Callout tone="danger" className="mb-4">{Object.keys(errors).length} field(s) need attention.</Callout>}
      <DynamicForm fields={ent.fields} values={values} onChange={setValues} errors={errors} referenceOptions={refOptions} currentLocation={cust?.location} />
    </Drawer>
  );
}
