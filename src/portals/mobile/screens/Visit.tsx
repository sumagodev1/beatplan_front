/* Visit execution: geo-radius verified check-in → dynamic visit form, evidence, outcome → check-out. */
import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { AlertTriangle, Camera, CheckCircle2, Clock, Crosshair, FileText, LogIn, LogOut, MapPin, PenLine, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import type { FieldDef } from '@/types';
import { cn, uid } from '@/lib/utils';
import { addDays, fmtDate, fmtTime, minutesBetween, nowISO, todayISO } from '@/lib/time';
import { distanceM, fmtDistance } from '@/lib/geo';
import { displayValue, isFieldVisible, validateValues } from '@/lib/forms';
import { fmtMoney } from '@/lib/format';
import { Badge, StatusBadge } from '@/components/ui';
import { DynamicForm, PhotoCapture, PhotoTile, SignaturePad } from '@/components/domain/DynamicForm';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { toast } from '@/store/toast';
import { perform } from '../actions';
import { emptyVisitDraft, mobile, useMobile, type VisitDraft } from '../store';
import { elapsed, formsFor, referenceOptions, simulatedFix, todaysPlan, useMobileCtx, useNow } from '../lib';
import { KV, MButton, MCard, MEmpty, MField, MHeader, MInput, MOptions, MScreen, MSection, MSelect, MSwitchRow, MTextarea, Sheet, SimTag } from '../ui';

const DEMO_CUSTOMER_OTP = '4321';

export function VisitScreen() {
  const { customerId = '' } = useParams();
  const [sp] = useSearchParams();
  const { ws, me, term } = useMobileCtx();
  const today = todayISO();
  const cust = ws.customers.find((c) => c.id === customerId);
  const { plan } = todaysPlan(ws, me.id, today);
  const planExecutable = !!plan && ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(plan.status);
  const stopParam = sp.get('stop');
  const stop = plan?.stops.find((s) => (stopParam ? s.id === stopParam : s.customerId === customerId && s.date === today && s.status === 'PLANNED'));
  const active = ws.visits.find((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS' && v.customerId === customerId);
  const done = !active && stop?.visitId ? ws.visits.find((v) => v.id === stop.visitId && (v.status === 'COMPLETED' || v.status === 'MISSED')) : undefined;
  const justDone = sp.get('done') ? ws.visits.find((v) => v.id === sp.get('done')) : undefined;

  if (!cust) return <MScreen header={<MHeader title={term.visit} back />}><MEmpty icon={MapPin} title={`${term.customer} not found`} /></MScreen>;
  const shown = justDone ?? done;
  if (shown) return <VisitSummary visitId={shown.id} />;
  if (active) return <InVisit visitId={active.id} key={active.id} />;
  return <CheckIn customerId={cust.id} stopId={planExecutable ? stop?.id : undefined} planId={planExecutable ? plan?.id : undefined} planPending={!!stop && !planExecutable} />;
}

/* ------------------------------------------------------------------ check-in */
function CheckIn({ customerId, stopId, planId, planPending }: { customerId: string; stopId?: string; planId?: string; planPending: boolean }) {
  const { ws, me, policy, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const sim = useMobile((s) => s.simPosition);
  const mock = useMobile((s) => s.mockLocation);
  const [salt, setSalt] = useState(0);
  const cust = ws.customers.find((c) => c.id === customerId)!;
  const radius = policy.visit.radiusM;
  const fix = useMemo(() => simulatedFix(ws, me.id, sim, cust.location, radius, `${cust.id}:${salt}`), [ws, me.id, sim, cust.location, radius, cust.id, salt]);
  const d = Math.round(distanceM(fix.pos, cust.location));
  const within = d <= radius;
  const today = todayISO();
  const att = ws.attendance.find((a) => a.employeeId === me.id && a.date === today);
  const onDuty = !!att?.checkIn && !att.checkOut;
  const otherActive = ws.visits.find((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS' && v.customerId !== customerId);
  const planned = !!stopId;
  const unplannedAllowed = policy.visit.allowUnplanned && perms.has('visit.unplanned.create');
  const blockRadius = !within && policy.visit.outOfRadiusAction === 'BLOCK';
  const blockMock = mock && policy.gps.mockLocationAction === 'BLOCK';
  const canCreate = perms.has('visit.record.create');

  const reasons: string[] = [];
  if (!within) reasons.push(`Checked in ${d} m from ${term.customer.toLowerCase()} (radius ${radius} m)`);
  if (mock) reasons.push('Mock location app detected');

  const checkIn = () => {
    const visitId = uid('vis');
    const ok = perform(
      { kind: 'VISIT_START', employeeId: me.id, visitId, customerId, stopId, beatPlanId: planId, planned, date: today, at: nowISO(), location: fix.pos, distanceM: d, withinRadius: within, flagged: reasons.length > 0, flagReason: reasons.join('; ') || undefined, mock },
      { successMessage: `Checked in at ${cust.name}` },
    );
    if (ok) {
      const forms = formsFor(ws, me, 'VISIT');
      mobile.set((s) => ({ visitDrafts: { ...s.visitDrafts, [visitId]: { ...emptyVisitDraft(), formKey: forms[0]?.key } } }));
    }
  };

  let blocker: string | null = null;
  if (!canCreate) blocker = `Your role cannot record ${term.visits.toLowerCase()}.`;
  else if (!onDuty) blocker = att?.checkOut ? 'You have already checked out for the day.' : `Mark your attendance before starting a ${term.visit.toLowerCase()}.`;
  else if (otherActive) blocker = `Finish your ${term.visit.toLowerCase()} at ${ws.customers.find((c) => c.id === otherActive.customerId)?.name} first.`;
  else if (!planned && !unplannedAllowed) blocker = `Unplanned ${term.visits.toLowerCase()} are not allowed for your role.`;
  else if (blockRadius) blocker = `Move within ${radius} m of the ${term.customer.toLowerCase()} to check in (policy: block).`;
  else if (blockMock) blocker = 'A mock-location app is active. Disable it to continue (policy: block).';

  return (
    <MScreen
      header={<MHeader title={`${term.visit} check-in`} subtitle={`${cust.name} · ${planned ? 'planned' : 'unplanned'}`} back />}
      footer={
        <div className="space-y-2">
          {blocker ? (
            <>
              <div className="rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-800">{blocker}</div>
              {!onDuty && !att?.checkOut && (
                <MButton icon={LogIn} onClick={() => navigate('/m/attendance')}>
                  Go to attendance
                </MButton>
              )}
              {otherActive && (
                <MButton variant="secondary" onClick={() => navigate(`/m/visit/${otherActive.customerId}`)}>
                  Open current {term.visit.toLowerCase()}
                </MButton>
              )}
            </>
          ) : (
            <MButton variant={reasons.length ? 'warning' : 'primary'} icon={LogIn} onClick={checkIn}>
              {reasons.length ? 'Check in (will be flagged)' : 'Check in'}
            </MButton>
          )}
        </div>
      }
    >
      <SimulatedMap
        height={210}
        compact
        seed={cust.id}
        markers={[
          { id: 'c', pos: cust.location, kind: 'customer', color: '#1d4ed8', label: cust.name },
          { id: 'me', pos: fix.pos, kind: 'person', color: within ? '#059669' : '#d97706', text: 'ME', accuracyM: fix.accuracyM, pulse: true, label: 'You' },
        ]}
        circles={[{ id: 'r', center: cust.location, radiusM: radius, color: within ? '#059669' : '#d97706', dashed: true, label: `${radius} m` }]}
        fit={[cust.location, fix.pos]}
      />
      <div className="space-y-3 px-4 py-4">
        <MCard>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[15px] font-semibold">{cust.name}</div>
              <div className="text-[12.5px] text-ink-3">
                {cust.code} · {cust.type} · Class {cust.category}
              </div>
              <div className="mt-0.5 text-[12.5px] text-ink-3">{cust.address}</div>
            </div>
            <StatusBadge status={cust.status} />
          </div>
        </MCard>

        <MCard className={cn(within ? 'border-emerald-200' : 'border-amber-300')}>
          <div className="flex items-center gap-3">
            <span className={cn('flex h-11 w-11 items-center justify-center rounded-full', within ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')}>{within ? <ShieldCheck size={22} /> : <AlertTriangle size={22} />}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold">{within ? 'Within check-in radius' : 'Outside check-in radius'}</div>
              <div className="text-[12.5px] text-ink-3">
                {fmtDistance(d)} away · GPS accuracy ±{fix.accuracyM} m · radius {radius} m
              </div>
            </div>
          </div>
          {!within && (
            <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
              Policy: <b>{policy.visit.outOfRadiusAction === 'BLOCK' ? 'block check-in' : 'allow but flag for review'}</b> when outside {radius} m.
            </div>
          )}
          {mock && (
            <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-800">
              Mock-location app detected — policy: <b>{policy.gps.mockLocationAction === 'BLOCK' ? 'block' : 'flag'}</b>.
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <SimTag>Simulated GPS fix</SimTag>
            <button type="button" onClick={() => setSalt((n) => n + 1)} className="flex h-10 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-brand-700 active:bg-brand-50">
              <RefreshCw size={15} /> Refresh location
            </button>
          </div>
        </MCard>

        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-3">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-ink-2">
            <Crosshair size={15} /> Demo: where is the phone?
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(['NEAR', 'FAR'] as const).map((p) => (
              <button key={p} type="button" onClick={() => mobile.set({ simPosition: p })} className={cn('h-11 rounded-xl border text-[14px] font-medium', sim === p ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}>
                {p === 'NEAR' ? 'At the outlet' : 'Far away'}
              </button>
            ))}
          </div>
        </div>

        {planPending && <div className="rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">Today's {term.beatPlan.toLowerCase()} is not approved yet, so this {term.visit.toLowerCase()} will be recorded as unplanned.</div>}
        {!planned && unplannedAllowed && policy.visit.unplannedNeedsApproval && <div className="rounded-xl bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">Unplanned {term.visits.toLowerCase()} need approval from your {term.manager.toLowerCase()} after check-out.</div>}
      </div>
    </MScreen>
  );
}

/* ------------------------------------------------------------------ in visit */
function InVisit({ visitId }: { visitId: string }) {
  const { ws, me, policy, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const nowD = useNow(1000);
  const offline = useMobile((s) => s.offline);
  const stored = useMobile((s) => s.visitDrafts[visitId]);
  const visit = ws.visits.find((v) => v.id === visitId)!;
  const cust = ws.customers.find((c) => c.id === visit.customerId)!;
  const forms = formsFor(ws, me, 'VISIT');
  const draft: VisitDraft = stored ?? { ...emptyVisitDraft(), formKey: forms[0]?.key };
  const form = forms.find((f) => f.key === draft.formKey);
  const formBlockedOffline = !!form && offline && !form.availableOffline;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const [shortSheet, setShortSheet] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const refOpts = useMemo(() => referenceOptions(ws, me.id), [ws, me.id]);
  const set = (patch: Partial<VisitDraft>) => mobile.set((s) => ({ visitDrafts: { ...s.visitDrafts, [visitId]: { ...(s.visitDrafts[visitId] ?? draft), ...patch } } }));
  const mins = visit.checkInAt ? minutesBetween(visit.checkInAt, nowD.toISOString()) : 0;
  const showOrder = /order/i.test(draft.outcome);
  const colleagues = ws.employees.filter((e) => e.id !== me.id && e.status === 'ACTIVE' && e.workMode !== 'OFFICE').sort((a, b) => a.fullName.localeCompare(b.fullName));

  const problems = (): string[] => {
    const p: string[] = [];
    if (!draft.outcome) p.push('Select an outcome');
    if (form && !formBlockedOffline) {
      const e = validateValues(form.fields, draft.values);
      setErrors(e);
      if (Object.keys(e).length) p.push(`${Object.keys(e).length} form field(s) need attention`);
    }
    if (formBlockedOffline) p.push(`“${form?.name}” is not available offline — go online or pick another form`);
    if (policy.visit.photoRequired && draft.photos.length === 0) p.push('Capture at least one photo');
    if (policy.visit.signatureRequired && !draft.signature) p.push(`${term.customer} signature is required`);
    if (policy.visit.customerOtp && draft.otp !== DEMO_CUSTOMER_OTP) p.push(`Verify the ${term.customer.toLowerCase()} OTP`);
    if (draft.followUp.enabled && !draft.followUp.date) p.push('Pick a follow-up date');
    return p;
  };

  const finish = (shortNote?: string) => {
    const formData = form ? Object.fromEntries(form.fields.filter((f) => isFieldVisible(f, draft.values, form.fields)).map((f) => [f.key, draft.values[f.key]])) : undefined;
    const ok = perform(
      {
        kind: 'VISIT_COMPLETE',
        employeeId: me.id,
        visitId,
        at: nowISO(),
        outcome: draft.outcome,
        notes: draft.notes,
        formKey: form?.key,
        formData,
        photos: draft.photos.length,
        signature: !!draft.signature,
        orderValue: showOrder && draft.orderValue ? draft.orderValue : undefined,
        followUp: draft.followUp.enabled ? { date: draft.followUp.date, note: draft.followUp.note, taskId: uid('tsk') } : undefined,
        jointWithUserId: draft.jointWithUserId || undefined,
        needsApproval: !visit.planned && policy.visit.unplannedNeedsApproval,
        shortVisitNote: shortNote,
      },
      { successMessage: `${term.visit} completed` },
    );
    if (ok) {
      mobile.set((s) => {
        const next = { ...s.visitDrafts };
        delete next[visitId];
        return { visitDrafts: next };
      });
      setShortSheet(false);
      navigate(`/m/visit/${cust.id}?done=${visitId}`, { replace: true });
    }
  };

  const checkOut = () => {
    setTried(true);
    const p = problems();
    if (p.length) {
      toast.error('Cannot check out yet', p.join(' · '));
      return;
    }
    if (mins < policy.visit.minDurationMin) {
      setShortSheet(true);
      return;
    }
    finish();
  };

  return (
    <MScreen
      header={
        <MHeader
          title={cust.name}
          subtitle={`${visit.code} · ${visit.planned ? 'planned' : 'unplanned'} ${term.visit.toLowerCase()}`}
          back="/m/beat"
          right={
            <span className="flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-[13px] font-semibold text-brand-800 tabular">
              <Clock size={14} /> {visit.checkInAt ? elapsed(visit.checkInAt, nowD) : '0:00'}
            </span>
          }
        />
      }
      footer={
        <MButton variant="success" icon={LogOut} onClick={checkOut}>
          Check out
        </MButton>
      }
    >
      <div className="border-b border-line bg-surface px-4 py-2.5 text-[12.5px] text-ink-3">
        Checked in {fmtTime(visit.checkInAt)} · {fmtDistance(visit.distanceFromCustomerM)} from {term.customer.toLowerCase()}
        {visit.flagged && <Badge tone="amber" className="ml-2">flagged</Badge>}
      </div>

      <MSection title={`${term.visit} form`}>
        {forms.length === 0 ? (
          <MCard>
            <p className="text-[13.5px] text-ink-3">No published {term.visit.toLowerCase()} form is assigned to your role — record the outcome below.</p>
          </MCard>
        ) : (
          <MCard className="space-y-3">
            {forms.length > 1 && <MSelect value={draft.formKey ?? ''} onChange={(e) => set({ formKey: e.target.value, values: {} })} options={forms.map((f) => ({ value: f.key, label: `${f.name} · v${f.version}${f.availableOffline ? '' : ' · online only'}` }))} aria-label="Form" />}
            {form && (
              <>
                <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
                  <FileText size={14} /> {form.name} · v{form.version}
                  {form.availableOffline ? <Badge tone="green">offline ready</Badge> : <Badge tone="neutral">online only</Badge>}
                </div>
                {formBlockedOffline ? (
                  <div className="rounded-lg bg-slate-100 px-3 py-2 text-[13px] text-ink-2">This form is not cached for offline use. Go online to fill it, or choose an offline-ready form.</div>
                ) : (
                  <DynamicForm
                    fields={form.fields}
                    values={draft.values}
                    onChange={(values) => {
                      set({ values });
                      if (tried && form) setErrors(validateValues(form.fields, values));
                    }}
                    errors={errors}
                    mobile
                    referenceOptions={refOpts}
                    currentLocation={visit.location}
                  />
                )}
              </>
            )}
          </MCard>
        )}
      </MSection>

      <MSection title="Evidence">
        <MCard className="space-y-4">
          <MField label={<span className="inline-flex items-center gap-1.5"><Camera size={15} /> Photos</span>} required={policy.visit.photoRequired} error={tried && policy.visit.photoRequired && draft.photos.length === 0 ? 'At least one photo is required' : null} hint="Camera capture is simulated — tiles carry a time/GPS watermark.">
            <PhotoCapture value={draft.photos} onChange={(v) => set({ photos: v as string[] })} mobile max={4} />
          </MField>
          <MField label={<span className="inline-flex items-center gap-1.5"><PenLine size={15} /> {term.customer} signature</span>} required={policy.visit.signatureRequired} error={tried && policy.visit.signatureRequired && !draft.signature ? 'Signature is required' : null}>
            <SignaturePad value={draft.signature} onChange={(v) => set({ signature: v })} height={130} />
          </MField>
          {policy.visit.customerOtp && (
            <MField label={`${term.customer} OTP confirmation`} required error={tried && draft.otp !== DEMO_CUSTOMER_OTP ? 'Enter the OTP the customer received' : null} hint={otpSent ? `Simulated SMS sent to ${cust.phone} — demo OTP ${DEMO_CUSTOMER_OTP}` : undefined}>
              <div className="flex gap-2">
                <MInput inputMode="numeric" maxLength={4} value={draft.otp} onChange={(e) => set({ otp: e.target.value.replace(/\D/g, '') })} placeholder="4-digit OTP" className="tracking-widest" />
                <MButton variant="secondary" block={false} onClick={() => { setOtpSent(true); toast.info('OTP sent (simulated)', `Demo code ${DEMO_CUSTOMER_OTP}`); }}>
                  {otpSent ? 'Resend' : 'Send'}
                </MButton>
              </div>
              {draft.otp === DEMO_CUSTOMER_OTP && <div className="mt-1 flex items-center gap-1 text-[12.5px] text-emerald-700"><CheckCircle2 size={14} /> Verified</div>}
            </MField>
          )}
        </MCard>
      </MSection>

      <MSection title="Outcome">
        <MCard className="space-y-4">
          <MField label="Outcome" required error={tried && !draft.outcome ? 'Select an outcome' : null}>
            <MOptions options={ws.visitOutcomes} value={draft.outcome} onChange={(outcome) => set({ outcome })} />
          </MField>
          {showOrder && (
            <MField label={`${term.order} value (₹)`} hint="Captured order value for this visit">
              <MInput inputMode="decimal" value={draft.orderValue ?? ''} onChange={(e) => set({ orderValue: e.target.value ? Number(e.target.value.replace(/[^\d.]/g, '')) : null })} placeholder="0" />
            </MField>
          )}
          <MField label="Notes">
            <MTextarea value={draft.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Discussion points, stock observations…" />
          </MField>
        </MCard>
      </MSection>

      <MSection title="Follow-up & joint visit" className="pb-6">
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <MSwitchRow checked={draft.followUp.enabled} onChange={(enabled) => set({ followUp: { ...draft.followUp, enabled, date: draft.followUp.date || addDays(todayISO(), 3) } })} label="Schedule a follow-up" description={`Creates a ${term.task.toLowerCase()} assigned to you`} />
          {draft.followUp.enabled && (
            <div className="space-y-3 px-4 py-3">
              <MField label="Follow-up date" required>
                <MInput type="date" min={todayISO()} value={draft.followUp.date} onChange={(e) => set({ followUp: { ...draft.followUp, date: e.target.value } })} />
              </MField>
              <MField label="What needs to happen?">
                <MInput value={draft.followUp.note} onChange={(e) => set({ followUp: { ...draft.followUp, note: e.target.value } })} placeholder="e.g. Collect pending payment" />
              </MField>
            </div>
          )}
          {perms.has('visit.joint.create') && (
            <div className="px-4 py-3">
              <MField label={<span className="inline-flex items-center gap-1.5"><Users size={15} /> Joint {term.visit.toLowerCase()} with</span>} hint="Optional — e.g. your manager accompanying you">
                <MSelect value={draft.jointWithUserId} onChange={(e) => set({ jointWithUserId: e.target.value })} placeholder="Nobody (solo)" options={colleagues.map((c) => ({ value: c.id, label: `${c.fullName} · ${c.designation}` }))} />
              </MField>
            </div>
          )}
        </div>
      </MSection>

      <Sheet
        open={shortSheet}
        onClose={() => setShortSheet(false)}
        title="Short visit"
        footer={
          <div className="grid grid-cols-2 gap-2">
            <MButton variant="secondary" onClick={() => setShortSheet(false)}>
              Keep visiting
            </MButton>
            <MButton variant="warning" onClick={() => finish(`Short visit (${mins} min < ${policy.visit.minDurationMin} min)`)}>
              Check out
            </MButton>
          </div>
        }
      >
        <p className="text-[14px] text-ink-2">
          This {term.visit.toLowerCase()} lasted <b>{mins} min</b>; your policy expects at least <b>{policy.visit.minDurationMin} min</b>. You can still check out — the {term.visit.toLowerCase()} will be flagged for your {term.manager.toLowerCase()}.
        </p>
      </Sheet>
    </MScreen>
  );
}

/* ------------------------------------------------------------------ summary */
function VisitSummary({ visitId }: { visitId: string }) {
  const { ws, term } = useMobileCtx();
  const navigate = useNavigate();
  const v = ws.visits.find((x) => x.id === visitId)!;
  const cust = ws.customers.find((c) => c.id === v.customerId);
  const form = v.formKey ? ws.forms.find((f) => f.key === v.formKey) : undefined;
  const fields: FieldDef[] = form?.fields ?? [];
  const followTask = v.followUp?.taskId ? ws.tasks.find((t) => t.id === v.followUp?.taskId) : undefined;
  const approval = ws.approvals.find((a) => a.refId === v.id);
  const joint = v.jointWithUserId ? ws.employees.find((e) => e.id === v.jointWithUserId) : undefined;
  return (
    <MScreen header={<MHeader title={`${term.visit} ${v.code}`} subtitle={cust?.name} back="/m/beat" />} footer={<MButton onClick={() => navigate('/m/beat')}>Back to {term.beatPlan.toLowerCase()}</MButton>}>
      <div className="space-y-3 px-4 py-4">
        <MCard className={v.status === 'MISSED' ? 'border-red-200' : 'border-emerald-200'}>
          <div className="flex items-center gap-3">
            <span className={cn('flex h-11 w-11 items-center justify-center rounded-full', v.status === 'MISSED' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')}>{v.status === 'MISSED' ? <AlertTriangle size={22} /> : <CheckCircle2 size={22} />}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold">{v.status === 'MISSED' ? `Marked missed` : v.outcome}</div>
              <div className="text-[12.5px] text-ink-3">{v.status === 'MISSED' ? v.missedReason : `${fmtTime(v.checkInAt)} – ${fmtTime(v.checkOutAt)} · ${v.durationMin} min`}</div>
            </div>
            <StatusBadge status={v.status} />
          </div>
          {v.flagged && <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">Flagged: {v.flagReason}</div>}
          {approval && <div className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">Approval {approval.code}: {approval.status.toLowerCase()}</div>}
        </MCard>
        {v.status !== 'MISSED' && (
          <MCard>
            <KV label="Distance at check-in" value={fmtDistance(v.distanceFromCustomerM)} />
            <KV label="Photos" value={v.photos} />
            <KV label="Signature" value={v.signature ? 'Captured' : '—'} />
            {v.orderValue ? <KV label={`${term.order} value`} value={fmtMoney(v.orderValue)} /> : null}
            {joint && <KV label="Joint with" value={joint.fullName} />}
            {v.notes && <KV label="Notes" value={v.notes} />}
            {v.followUp && <KV label="Follow-up" value={`${fmtDate(v.followUp.date)}${followTask ? ` · ${followTask.code}` : ''}`} />}
          </MCard>
        )}
        {v.photos > 0 && (
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: v.photos }, (_, i) => (
              <PhotoTile key={i} name={`${v.code}_${i + 1}`} size={76} />
            ))}
          </div>
        )}
        {form && v.formData && (
          <MSection title={form.name} className="px-0">
            <MCard>
              {fields
                .filter((f) => v.formData && f.key in v.formData)
                .map((f) => (
                  <KV key={f.key} label={f.label} value={displayValue(f, v.formData?.[f.key])} />
                ))}
            </MCard>
          </MSection>
        )}
      </div>
    </MScreen>
  );
}
