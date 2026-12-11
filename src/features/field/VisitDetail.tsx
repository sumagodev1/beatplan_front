import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, MapPin, ShieldAlert, Users, XCircle } from 'lucide-react';
import type { Visit, Workspace } from '@/types';
import { canAct } from '@/lib/approvals';
import { resolvePolicy } from '@/lib/policy';
import { fmtDate, fmtDuration, fmtTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { useMe, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, Drawer, EmptyState, KeyValue, SimulatedBadge, StatusBadge } from '@/components/ui';
import { DynamicForm, PhotoTile } from '@/components/domain/DynamicForm';
import { ApprovalRoute, empName, NodePath } from '@/components/domain/Common';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { pendingApprovalFor, approvalFor } from './helpers';
import { decideFor } from './ops';

export type FieldPortal = 'ORG' | 'MANAGER' | 'EMPLOYEE';

export function planLink(portal: FieldPortal, planId: string) {
  return portal === 'ORG' ? `/org/beat-plans/${planId}` : portal === 'MANAGER' ? `/mgr/beat-plans?id=${planId}` : `/me/beat-plan?id=${planId}`;
}

export function customerLink(portal: FieldPortal, customerId: string): string | null {
  return portal === 'ORG' ? `/org/customers/${customerId}` : null;
}

/** Geo-radius verification: distance at check-in vs the effective policy radius. */
export function GeoRadiusPanel({ ws, visit, compact }: { ws: Workspace; visit: Visit; compact?: boolean }) {
  const term = useTerm();
  const cust = ws.customers.find((c) => c.id === visit.customerId);
  const pol = resolvePolicy(ws, visit.employeeId).effective;
  const radius = pol.visit.radiusM;
  const dist = visit.distanceFromCustomerM;
  if (!cust) return null;
  if (dist === undefined) {
    return (
      <div className="rounded-lg border border-line bg-slate-50 px-3 py-2.5 text-[13px] text-ink-3">
        No check-in yet — geo-radius verification runs when the {term.visit.toLowerCase()} starts on the mobile app.
      </div>
    );
  }
  const within = dist <= radius;
  return (
    <div className="space-y-3">
      <div className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px]', within ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900')}>
        {within ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            {within ? 'Within radius' : 'Outside radius'} — checked in {dist} m from the {term.customer.toLowerCase()}
          </div>
          <div className="text-xs opacity-80">
            Policy radius {radius} m · out-of-radius action <b>{pol.visit.outOfRadiusAction}</b>
            {pol.visit.outOfRadiusAction === 'BLOCK' ? ' (check-in is refused outside the radius)' : ' (check-in allowed and flagged for review)'}
          </div>
        </div>
      </div>
      {visit.mockLocation && (
        <Callout tone="danger" icon={ShieldAlert} title="Mock location detected">
          The device reported a mock-location provider during this check-in (policy: {pol.gps.mockLocationAction}).
        </Callout>
      )}
      {!compact && (
        <SimulatedMap
          height={210}
          seed={cust.id}
          compact
          circles={[{ id: 'r', center: cust.location, radiusM: radius, color: within ? '#059669' : '#d97706', dashed: true }]}
          markers={[
            { id: 'c', pos: cust.location, kind: 'customer', color: '#2563eb', label: cust.name, title: cust.name },
            ...(visit.location ? [{ id: 'v', pos: visit.location, kind: 'pin' as const, color: within ? '#059669' : '#dc2626', label: 'Check-in', title: `Check-in · ${dist} m` }] : []),
          ]}
          paths={visit.location ? [{ id: 'd', points: [cust.location, visit.location], color: '#64748b', dashed: true, width: 1.5 }] : []}
          showLabels
        />
      )}
    </div>
  );
}

export function VisitDetailDrawer({ visitId, onClose, portal }: { visitId: string | null; onClose: () => void; portal: FieldPortal }) {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const visit = visitId ? ws.visits.find((v) => v.id === visitId) : undefined;
  if (!visitId) return null;
  if (!visit) {
    return (
      <Drawer open onClose={onClose} title={term.visit}>
        <EmptyState title={`${term.visit} not found`} description="It may have been removed or belongs to another tenant." />
      </Drawer>
    );
  }
  const cust = ws.customers.find((c) => c.id === visit.customerId);
  const form = visit.formKey ? ws.forms.find((f) => f.key === visit.formKey) : undefined;
  const plan = visit.beatPlanId ? ws.beatPlans.find((p) => p.id === visit.beatPlanId) : undefined;
  const pending = pendingApprovalFor(ws, 'UNPLANNED_VISIT', visit.id);
  const anyApproval = approvalFor(ws, 'UNPLANNED_VISIT', visit.id);
  const mayDecide = pending ? canAct(ws, pending, me.id) : false;
  const cLink = cust ? customerLink(portal, cust.id) : null;

  const act = async (decision: 'APPROVED' | 'REJECTED') => {
    let comment: string | undefined;
    if (decision === 'REJECTED') {
      const r = await confirmWithReason({ title: `Reject unplanned ${term.visit.toLowerCase()}?`, requireReason: 'Reason for rejection', confirmLabel: 'Reject', tone: 'danger' });
      if (r === null) return;
      comment = r;
    }
    let msg = '';
    const ok = mutateWs(
      (d) => {
        msg = decideFor(d as Workspace, me.id, 'UNPLANNED_VISIT', visit.id, decision, comment);
      },
      { audit: { module: 'Visits', action: `visit.unplanned_${decision.toLowerCase()}`, target: visit.code, after: { decision, comment } } },
    );
    if (ok) toast.success(msg || 'Decision recorded');
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={
        <span className="flex flex-wrap items-center gap-2">
          {cust?.name ?? term.customer} <StatusBadge status={visit.status} />
        </span>
      }
      description={
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono">{visit.code}</span>· {fmtDate(visit.date)} · {empName(ws, visit.employeeId)}
          <Badge tone={visit.planned ? 'sky' : 'violet'}>{visit.planned ? 'Planned' : 'Unplanned'}</Badge>
          {visit.flagged && <Badge tone="amber">Flagged</Badge>}
          {visit.jointWithUserId && (
            <Badge tone="teal" icon={<Users size={11} />}>
              Joint
            </Badge>
          )}
        </span>
      }
      footer={
        pending && mayDecide ? (
          <>
            <Button icon={XCircle} variant="danger" onClick={() => act('REJECTED')}>
              Reject
            </Button>
            <Button icon={CheckCircle2} variant="primary" onClick={() => act('APPROVED')}>
              Approve unplanned {term.visit.toLowerCase()}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {visit.flagReason && <Callout tone="warning">{visit.flagReason}</Callout>}
        <section>
          <h4 className="mb-2 text-sm font-semibold">Summary</h4>
          <KeyValue
            cols={2}
            items={[
              { label: term.customer, value: cust ? cLink ? <Link className="text-brand-700 hover:underline" to={cLink}>{cust.name}</Link> : cust.name : '—' },
              { label: 'Class · type', value: cust ? `${cust.category} · ${cust.type}` : '—' },
              { label: term.territory, value: cust ? <NodePath ws={ws} nodeId={cust.territoryNodeId} /> : '—', full: true },
              { label: 'Check-in', value: visit.checkInAt ? fmtTime(visit.checkInAt) : '—' },
              { label: 'Check-out', value: visit.checkOutAt ? fmtTime(visit.checkOutAt) : visit.status === 'IN_PROGRESS' ? 'In progress' : '—' },
              { label: 'Duration', value: fmtDuration(visit.durationMin) },
              { label: 'Source', value: visit.source === 'MOBILE' ? 'Mobile app' : 'Web' },
              { label: term.beatPlan, value: plan ? <Link className="text-brand-700 hover:underline" to={planLink(portal, plan.id)}>{plan.code}</Link> : 'Not on a plan' },
              { label: 'Joint visit with', value: visit.jointWithUserId ? empName(ws, visit.jointWithUserId) : '—' },
            ]}
          />
        </section>

        <section>
          <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <MapPin size={15} className="text-ink-3" /> Geo-radius verification <SimulatedBadge label="Simulated GPS" />
          </h4>
          <GeoRadiusPanel ws={ws} visit={visit} />
        </section>

        {visit.status === 'MISSED' && (
          <Callout tone="danger" title={`Missed ${term.visit.toLowerCase()}`}>
            Reason: {visit.missedReason ?? 'Not recorded yet'}
          </Callout>
        )}

        {(visit.outcome || visit.notes || visit.orderValue || visit.followUp) && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">Outcome</h4>
            <KeyValue
              cols={2}
              items={[
                { label: 'Outcome', value: visit.outcome ?? '—' },
                { label: `${term.order} value`, value: visit.orderValue ? `₹${visit.orderValue.toLocaleString('en-IN')}` : '—' },
                { label: 'Notes', value: visit.notes || '—', full: true },
                { label: 'Follow-up', value: visit.followUp ? `${fmtDate(visit.followUp.date)} — ${visit.followUp.note}` : '—', full: true },
              ]}
            />
          </section>
        )}

        {form && visit.formData && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">
              {form.name} <span className="font-normal text-ink-3">· v{form.version} (dynamic form)</span>
            </h4>
            <div className="rounded-lg border border-line p-3">
              <DynamicForm fields={form.fields.filter((f) => f.type !== 'photo' && f.type !== 'signature')} values={visit.formData} onChange={() => undefined} readOnly />
            </div>
          </section>
        )}

        {(visit.photos > 0 || visit.signature || visit.status === 'COMPLETED') && (
          <section>
            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              Evidence <SimulatedBadge label="Placeholder media" />
            </h4>
            <div className="flex flex-wrap items-start gap-3">
              {Array.from({ length: visit.photos }, (_, i) => (
                <PhotoTile key={i} name={`${visit.code}_${i + 1}.jpg`} />
              ))}
              {visit.photos === 0 && <span className="text-xs text-ink-3">No photos</span>}
              <div className={cn('flex h-[72px] w-36 items-center justify-center rounded-lg border text-xs', visit.signature ? 'border-line bg-white text-ink-2' : 'border-dashed border-line-strong text-ink-4')}>
                {visit.signature ? (
                  <svg viewBox="0 0 120 40" className="h-10 w-28" aria-label="Customer signature">
                    <path d="M5 30 C 20 5, 30 35, 45 18 S 70 30, 80 12 S 100 28, 115 15" fill="none" stroke="#1d2939" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                ) : (
                  'No signature'
                )}
              </div>
            </div>
          </section>
        )}

        {anyApproval && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">
              Unplanned visit approval <StatusBadge status={anyApproval.status} className="ml-1" />
            </h4>
            <ApprovalRoute ws={ws} req={anyApproval} />
            {pending && !mayDecide && <p className="mt-2 text-xs text-ink-3">You are not an approver at the current level.</p>}
          </section>
        )}
      </div>
    </Drawer>
  );
}
