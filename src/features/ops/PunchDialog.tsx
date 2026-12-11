import { useEffect, useMemo, useState } from 'react';
import { Camera, CheckCircle2, CircleAlert, Loader2, LogIn, LogOut, MapPin, ShieldAlert, Smartphone, XCircle } from 'lucide-react';
import type { LatLng } from '@/types';
import { distanceM, fmtDistance, offsetM } from '@/lib/geo';
import { resolvePolicy } from '@/lib/policy';
import { fmtTime, nowISO, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMe, useWorkspace, useWriteBlock } from '@/hooks';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { Badge, Button, Callout, Dialog, Field, Segmented, SimulatedBadge } from '@/components/ui';
import { recordPunch } from './actions';
import { attendanceAnchor } from './helpers';

type Scenario = 'inside' | 'outside' | 'mock';
type StepState = 'pending' | 'running' | 'ok' | 'warn' | 'fail' | 'skip';

const SCENARIOS: { key: Scenario; label: string }[] = [
  { key: 'inside', label: 'At work location' },
  { key: 'outside', label: 'Outside geofence' },
  { key: 'mock', label: 'Mock-location app' },
];

/**
 * Web check-in / check-out with simulated verification: selfie capture, GPS fix and a geofence
 * check against the attendance policy. Blocking vs flagging follows the resolved policy.
 */
export function PunchDialog({ open, kind, onClose }: { open: boolean; kind: 'IN' | 'OUT'; onClose: () => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const block = useWriteBlock();
  const policy = resolvePolicy(ws, me.id).effective;
  const pol = policy.attendance;
  const anchor = useMemo(() => attendanceAnchor(ws, me.id, todayISO()), [ws, me.id]);
  const [scenario, setScenario] = useState<Scenario>('inside');
  const [selfie, setSelfie] = useState<string | null>(null);
  const [phase, setPhase] = useState(0); // 0 = idle, 1 = gps, 2 = geofence, 3 = done
  const [stamp, setStamp] = useState(() => nowISO());

  // Restart the simulated verification whenever the dialog opens or the scenario changes.
  useEffect(() => {
    if (!open) return;
    setPhase(1);
    setStamp(nowISO());
    const t1 = window.setTimeout(() => setPhase(2), 450);
    const t2 = window.setTimeout(() => setPhase(3), 900);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open, scenario]);

  useEffect(() => {
    if (open) {
      setScenario('inside');
      setSelfie(null);
    }
  }, [open]);

  const location: LatLng | undefined = useMemo(() => {
    if (!anchor) return undefined;
    if (scenario === 'outside') return offsetM(anchor.location, 1150, 820);
    return offsetM(anchor.location, Math.min(60, anchor.radiusM / 4), Math.min(45, anchor.radiusM / 5));
  }, [anchor, scenario]);
  const accuracyM = scenario === 'mock' ? 3 : 14;
  const distance = anchor && location ? Math.round(distanceM(anchor.location, location)) : undefined;
  const geofenceOk = distance !== undefined && anchor ? distance <= anchor.radiusM : !pol.geofenceRequired;
  const mock = scenario === 'mock';
  const done = phase >= 3;

  const problems: string[] = [];
  const warnings: string[] = [];
  if (pol.selfieRequired && !selfie) problems.push('A selfie is required by your attendance policy.');
  if (done && !geofenceOk) (pol.geofenceRequired ? problems : warnings).push(pol.geofenceRequired ? `You are ${fmtDistance(distance)} from ${anchor?.label} — outside the ${anchor?.radiusM} m geofence.` : `Outside the ${anchor?.radiusM} m geofence (${fmtDistance(distance)}). The punch will be flagged.`);
  if (done && mock) (policy.gps.mockLocationAction === 'BLOCK' ? problems : warnings).push(policy.gps.mockLocationAction === 'BLOCK' ? 'Mock location detected — your organization blocks punches from spoofed locations.' : 'Mock location detected — the punch will be flagged for review.');

  const submit = () => {
    const ok = recordPunch({ kind, location, selfie: Boolean(selfie), geofenceOk, distanceM: distance, mockDetected: mock });
    if (ok) onClose();
  };

  const stepGps: StepState = phase < 1 ? 'pending' : phase === 1 ? 'running' : mock ? 'warn' : 'ok';
  const stepFence: StepState = !pol.geofenceRequired && !anchor ? 'skip' : phase < 2 ? 'pending' : phase === 2 ? 'running' : geofenceOk ? 'ok' : pol.geofenceRequired ? 'fail' : 'warn';
  const stepSelfie: StepState = selfie ? 'ok' : pol.selfieRequired ? 'fail' : 'skip';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={kind === 'IN' ? LogIn : LogOut}
      title={kind === 'IN' ? 'Web check-in' : 'Web check-out'}
      description="Verification steps below are simulated in this prototype — no camera or GPS is accessed."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={kind === 'IN' ? 'primary' : 'secondary'} icon={kind === 'IN' ? LogIn : LogOut} disabled={!done || problems.length > 0 || Boolean(block)} title={block ?? undefined} onClick={submit}>
            {kind === 'IN' ? 'Check in' : 'Check out'} at {fmtTime(stamp)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Callout tone="info" icon={Smartphone}>
          The mobile app is the primary attendance channel (GPS + selfie on the device, offline capable). Web punches are recorded with source <b>WEB</b> and shown in the register.
        </Callout>
        <Field label="Simulate location" hint="Demo control — choose what the simulated GPS reports.">
          <Segmented size="sm" value={scenario} onChange={setScenario} options={SCENARIOS} />
        </Field>
        <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
          <div className="space-y-2">
            <Step state={stepSelfie} icon={Camera} title="Selfie" detail={selfie ? 'Captured · face match ✓ (simulated)' : pol.selfieRequired ? 'Required by policy' : 'Optional for your role'}>
              <div className="mt-2 flex items-center gap-3">
                {selfie ? <PhotoTile name={selfie} size={64} /> : <div className="grid size-16 place-items-center rounded-lg border border-dashed border-line-strong text-ink-4"><Camera size={18} /></div>}
                <Button size="xs" variant="secondary" icon={Camera} onClick={() => setSelfie(`SELFIE_${me.employeeCode}_${Date.now().toString().slice(-5)}`)}>
                  {selfie ? 'Retake' : 'Capture selfie'}
                </Button>
              </div>
            </Step>
            <Step state={stepGps} icon={MapPin} title="GPS fix" detail={phase < 2 ? 'Acquiring location…' : `${location ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}` : 'No location'} · ±${accuracyM} m${mock ? ' · mock provider detected' : ''}`} />
            <Step
              state={stepFence}
              icon={ShieldAlert}
              title="Geofence check"
              detail={!anchor ? 'No geofence anchor configured' : phase < 3 ? `Comparing with ${anchor.label}…` : `${fmtDistance(distance)} from ${anchor.label} (radius ${anchor.radiusM} m) · ${pol.geofenceRequired ? 'required' : 'flag only'}`}
            />
          </div>
          <div className="min-w-0">
            {anchor && location ? (
              <SimulatedMap
                height={250}
                compact
                seed="punch"
                markers={[
                  { id: 'anchor', pos: anchor.location, kind: 'office', color: '#2563eb', label: anchor.label },
                  { id: 'me', pos: location, kind: 'person', color: mock ? '#be123c' : geofenceOk ? '#059669' : '#d97706', text: me.fullName.slice(0, 1), label: 'You', pulse: done, accuracyM },
                ]}
                circles={[{ id: 'fence', center: anchor.location, radiusM: anchor.radiusM, color: '#2563eb' }]}
                overlay={<SimulatedBadge label="Simulated GPS" />}
              />
            ) : (
              <Callout tone="neutral">No office or first-customer location is available to anchor the geofence.</Callout>
            )}
          </div>
        </div>
        {problems.length > 0 && done && (
          <Callout tone="danger" icon={XCircle} title="Punch blocked by policy">
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Callout>
        )}
        {warnings.length > 0 && problems.length === 0 && (
          <Callout tone="warning" icon={CircleAlert} title="Will be recorded with flags">
            <ul className="list-disc pl-4">
              {warnings.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Callout>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
          Policy:
          <Badge tone={pol.selfieRequired ? 'blue' : 'neutral'}>Selfie {pol.selfieRequired ? 'required' : 'optional'}</Badge>
          <Badge tone={pol.geofenceRequired ? 'blue' : 'neutral'}>Geofence {pol.geofenceRequired ? 'required' : 'flag only'}</Badge>
          <Badge tone="neutral">Anchor: {pol.geofenceAnchor === 'OFFICE' ? 'office' : 'first customer'}</Badge>
          <Badge tone={policy.gps.mockLocationAction === 'BLOCK' ? 'red' : 'amber'}>Mock location: {policy.gps.mockLocationAction.toLowerCase()}</Badge>
        </div>
      </div>
    </Dialog>
  );
}

function Step({ state, icon: Icon, title, detail, children }: { state: StepState; icon: typeof Camera; title: string; detail: string; children?: React.ReactNode }) {
  const tone = {
    pending: 'text-ink-4',
    running: 'text-brand-600',
    ok: 'text-emerald-600',
    warn: 'text-amber-600',
    fail: 'text-red-600',
    skip: 'text-ink-4',
  }[state];
  const StateIcon = state === 'running' ? Loader2 : state === 'ok' ? CheckCircle2 : state === 'fail' ? XCircle : state === 'warn' ? CircleAlert : null;
  return (
    <div className={cn('rounded-lg border p-3', state === 'fail' ? 'border-red-200 bg-red-50/40' : state === 'warn' ? 'border-amber-200 bg-amber-50/40' : 'border-line')}>
      <div className="flex items-start gap-2.5">
        <Icon size={16} className="mt-0.5 shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium">{title}</span>
            {StateIcon && <StateIcon size={15} className={cn(tone, state === 'running' && 'animate-spin')} />}
            {state === 'skip' && <span className="text-[11px] text-ink-4">n/a</span>}
          </div>
          <p className="mt-0.5 break-words text-xs text-ink-3">{detail}</p>
          {children}
        </div>
      </div>
    </div>
  );
}
