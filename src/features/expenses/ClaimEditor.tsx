import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, MapPin, Paperclip, Plus, Save, Send, Sparkles, Trash2, X } from 'lucide-react';
import type { ExpenseClaim, ExpenseItem, ExpenseType, Workspace } from '@/types';
import { createApproval } from '@/lib/approvals';
import { dateRange, dayOfWeek, fmtShortDate, nowISO, startOfMonth, todayISO } from '@/lib/time';
import { fmtMoney } from '@/lib/format';
import { cn, uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePerms } from '@/hooks';
import { Badge, Button, Callout, Drawer, Field, Input, NumberInput, Select, SimulatedBadge, Textarea } from '@/components/ui';
import { empName } from '@/components/domain/Common';
import { applyPolicy, claimTotals, defaultTravelMode, EXPENSE_TYPE_META, EXPENSE_TYPES, gpsKmFor, kmVariance, policyForEmployee, ratePerKm, TRAVEL_MODE_LABEL } from './policy';
import { TypeBreakdown } from './ClaimDetail';

function nextClaimNo(ws: Workspace): string {
  const max = ws.claims.reduce((m, c) => Math.max(m, Number(c.claimNo.replace(/\D/g, '')) || 0), 7000);
  return `EXP-${max + 1}`;
}

const DESCRIPTIONS: Record<ExpenseType, string> = {
  TA: 'Local conveyance',
  DA: 'Daily allowance',
  FUEL: 'Fuel',
  LODGING: 'Hotel stay',
  CLIENT_MEAL: 'Client meal',
  MISC: 'Parking',
};

export interface ClaimEditorProps {
  ws: Workspace;
  employeeId: string;
  claim?: ExpenseClaim;
  onClose: () => void;
  onSaved?: (claimId: string) => void;
}

/** Employee claim builder with GPS-distance auto-fill and a live policy check. */
export function ClaimEditor({ ws, employeeId, claim, onClose, onSaved }: ClaimEditorProps) {
  const perms = usePerms();
  const emp = ws.employees.find((e) => e.id === employeeId);
  const policy = policyForEmployee(ws, employeeId);
  const today = todayISO();
  const [title, setTitle] = useState(claim?.title ?? `Field expenses ${fmtShortDate(today).split(' ').slice(1).join(' ')}`);
  const [periodFrom, setPeriodFrom] = useState(claim?.periodFrom ?? startOfMonth(today));
  const [periodTo, setPeriodTo] = useState(claim?.periodTo ?? today);
  const [items, setItems] = useState<ExpenseItem[]>(() => (claim ? structuredClone(claim.items) : []));
  const [justification, setJustification] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const fileFor = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const checked = useMemo(() => applyPolicy(items, policy), [items, policy]);
  const totals = claimTotals({ items: checked });
  const lastReturn = claim?.status === 'RETURNED' ? [...claim.history].reverse().find((h) => /return/i.test(h.text)) : undefined;
  const req = claim?.approvalRequestId ? ws.approvals.find((a) => a.id === claim.approvalRequestId) : undefined;
  const returnComment = req?.steps.flatMap((s) => s.decisions).find((d) => d.decision === 'RETURNED')?.comment;

  const patch = (id: string, p: Partial<ExpenseItem>) => setItems((list) => list.map((i) => (i.id === id ? recalc({ ...i, ...p }) : i)));
  const recalc = (it: ExpenseItem): ExpenseItem => {
    if (it.type === 'TA') {
      const rate = ratePerKm(policy, it.travelMode);
      if (rate !== null && it.claimedKm !== undefined) return { ...it, amount: Math.round(it.claimedKm * rate) };
    }
    return it;
  };

  const newItem = (type: ExpenseType, date = periodTo > today ? today : periodTo): ExpenseItem => {
    const base: ExpenseItem = { id: uid('exi'), type, date, amount: 0, description: DESCRIPTIONS[type], receipt: false, violation: false };
    if (type === 'TA') {
      const gps = gpsKmFor(ws, employeeId, date);
      return recalc({ ...base, travelMode: defaultTravelMode(emp), gpsKm: gps, claimedKm: gps, description: `Local conveyance (${defaultTravelMode(emp) === 'CAR' ? 'car' : 'two-wheeler'})` });
    }
    if (type === 'DA') return { ...base, amount: policy.daPerDay };
    return base;
  };

  const addItem = (type: ExpenseType) => setItems((l) => [...l, newItem(type)]);

  const workingDays = dateRange(periodFrom, periodTo > today ? today : periodTo).filter((d) => {
    const a = ws.attendance.find((x) => x.employeeId === employeeId && x.date === d);
    return a?.checkIn && dayOfWeek(d) !== 0;
  });

  const autofill = () => {
    const existing = new Set(items.filter((i) => i.type === 'TA' || i.type === 'DA').map((i) => `${i.type}|${i.date}`));
    const add: ExpenseItem[] = [];
    for (const d of workingDays) {
      if (!existing.has(`TA|${d}`)) add.push(newItem('TA', d));
      if (!existing.has(`DA|${d}`)) add.push(newItem('DA', d));
    }
    setItems((l) => [...l, ...add].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));
    toast.info(add.length ? `Added ${add.length} TA / DA lines` : 'TA and DA already added for all working days', `${workingDays.length} working day(s) with attendance · distance from GPS timeline (simulated)`);
  };

  const validate = (submitting: boolean): string[] => {
    const errs: string[] = [];
    if (!title.trim()) errs.push('Add a claim title.');
    if (periodTo < periodFrom) errs.push('Period end must be on or after the start.');
    if (submitting && checked.length === 0) errs.push('Add at least one expense line.');
    checked.forEach((i, n) => {
      if (i.amount <= 0) errs.push(`Line ${n + 1}: amount must be greater than zero.`);
      if (i.date < periodFrom || i.date > periodTo) errs.push(`Line ${n + 1}: date ${fmtShortDate(i.date)} is outside the claim period.`);
      if (i.type === 'TA' && !i.claimedKm && i.travelMode !== 'PUBLIC') errs.push(`Line ${n + 1}: enter the kilometres travelled.`);
      if (!i.description.trim()) errs.push(`Line ${n + 1}: add a description.`);
    });
    if (submitting && totals.violations > 0 && justification.trim().length < 5) errs.push('Explain the policy exceptions in the justification box (required when lines are flagged).');
    return errs;
  };

  const save = (submit: boolean) => {
    if (submit && !perms.has('exp.claim.submit')) {
      toast.error('Not allowed', 'Your roles do not include “exp.claim.submit”.');
      return;
    }
    const errs = validate(submit);
    setErrors(errs);
    if (errs.length) {
      toast.error(errs.length === 1 ? 'Fix 1 issue before saving' : `Fix ${errs.length} issues before saving`, errs[0]);
      return;
    }
    const at = nowISO();
    const id = claim?.id ?? uid('clm');
    let routeInfo = '';
    const ok = mutateWs(
      (d) => {
        let cl = d.claims.find((c) => c.id === id);
        if (!cl) {
          cl = { id, claimNo: nextClaimNo(d as Workspace), employeeId, title: title.trim(), periodFrom, periodTo, items: [], total: 0, status: 'DRAFT', createdAt: at, history: [{ at, actor: empName(ws, employeeId), text: 'Draft created' }] };
          d.claims.unshift(cl);
        }
        cl.title = title.trim();
        cl.periodFrom = periodFrom;
        cl.periodTo = periodTo;
        cl.items = checked;
        cl.total = totals.total;
        if (!submit) {
          if (claim) cl.history.push({ at, actor: empName(ws, employeeId), text: 'Draft updated' });
          return;
        }
        const resubmit = cl.status === 'RETURNED';
        cl.status = 'SUBMITTED';
        cl.submittedAt = at;
        cl.history.push({ at, actor: empName(ws, employeeId), text: `${resubmit ? 'Resubmitted after correction' : 'Submitted'} · ${checked.length} items · ${fmtMoney(totals.total)}${totals.violations ? ` · ${totals.violations} policy flag(s) — “${justification.trim()}”` : ''}` });
        const r = createApproval(d as Workspace, {
          type: 'EXPENSE',
          refId: cl.id,
          title: `${cl.claimNo} · ${cl.title}`,
          summary: `${checked.length} items${totals.violations ? ` · ${totals.violations} policy flag(s)` : ''}${resubmit ? ' · resubmitted' : ''}`,
          requesterId: employeeId,
          amount: totals.total,
          context: { amount: totals.total, violations: totals.violations, grade: emp?.grade ?? '' },
        });
        cl.approvalRequestId = r.id;
        routeInfo = r.steps.length ? `Routed by “${r.ruleName}” to ${r.steps.length} level(s): ${r.steps.map((s) => s.approverIds.map((x) => empName(ws, x)).join(' / ')).join(' → ')}` : 'Auto-approved by rule';
      },
      {
        audit: { module: 'Expenses', action: submit ? 'expense.submitted' : 'expense.draft_saved', target: claim?.claimNo ?? title.trim(), after: { items: checked.length, total: totals.total, violations: totals.violations } },
      },
    );
    if (!ok) return;
    toast.success(submit ? 'Claim submitted' : 'Draft saved', submit ? routeInfo : undefined);
    onSaved?.(id);
    onClose();
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && fileFor.current) patch(fileFor.current, { receipt: true, receiptName: f.name });
    e.target.value = '';
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="xl"
      title={claim ? `${claim.status === 'RETURNED' ? 'Correct & resubmit' : 'Edit'} ${claim.claimNo}` : 'New expense claim'}
      description={`Grade ${policy.grade} policy · DA ₹${policy.daPerDay}/day · ₹${policy.ratePerKmBike}/km two-wheeler · ₹${policy.ratePerKmCar}/km car · lodging ₹${policy.lodgingPerNight}/night · meals ₹${policy.clientMealCap} · receipts above ₹${policy.receiptAbove}`}
      footer={
        <>
          <span className="mr-auto text-[13px] text-ink-2">
            Total <span className="tabular font-semibold text-ink">{fmtMoney(totals.total)}</span>
            {totals.violations > 0 && <span className="ml-2 text-red-700">· {totals.violations} flagged</span>}
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button icon={Save} onClick={() => save(false)}>
            Save draft
          </Button>
          <Button variant="primary" icon={Send} onClick={() => save(true)} disabled={!perms.has('exp.claim.submit')} title={!perms.has('exp.claim.submit') ? 'Requires exp.claim.submit' : undefined}>
            {claim?.status === 'RETURNED' ? 'Resubmit' : 'Submit for approval'}
          </Button>
        </>
      }
    >
      <input ref={fileInput} type="file" accept="image/*,application/pdf" className="hidden" onChange={onFile} />
      <div className="max-w-[calc(100vw-2.5rem)] space-y-5">
        {claim?.status === 'RETURNED' && (
          <Callout tone="warning" title="Returned for correction">
            {returnComment ?? lastReturn?.text ?? 'Your approver returned this claim.'} Fix the lines below and resubmit — a new approval route is created.
          </Callout>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Field label="Claim title" required className="sm:col-span-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Period from" required>
            <Input type="date" value={periodFrom} max={periodTo} onChange={(e) => setPeriodFrom(e.target.value)} />
          </Field>
          <Field label="Period to" required>
            <Input type="date" value={periodTo} min={periodFrom} onChange={(e) => setPeriodTo(e.target.value)} />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-slate-50/70 p-2.5">
          <span className="mr-1 text-[13px] font-medium text-ink-2">Add line:</span>
          {EXPENSE_TYPES.map((t) => (
            <Button key={t} size="xs" icon={Plus} onClick={() => addItem(t)} title={EXPENSE_TYPE_META[t].hint}>
              {EXPENSE_TYPE_META[t].short}
            </Button>
          ))}
          <Button size="xs" variant="subtle" icon={Sparkles} onClick={autofill} className="sm:ml-auto" disabled={workingDays.length === 0}>
            TA + DA for {workingDays.length} working day(s)
          </Button>
        </div>

        {checked.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-[13px] text-ink-3">
            No lines yet. Add expenses by type, or auto-fill travel and daily allowance from your attendance and GPS distance.
          </div>
        ) : (
          <ul className="space-y-2.5">
            {checked.map((it, n) => {
              const v = kmVariance(it);
              const rate = it.type === 'TA' ? ratePerKm(policy, it.travelMode) : null;
              return (
                <li key={it.id} className={cn('rounded-lg border p-3', it.violation ? 'border-red-200 bg-red-50/40' : 'border-line bg-surface')}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[13px] font-medium">
                      <span className="text-xs text-ink-4">#{n + 1}</span>
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: EXPENSE_TYPE_META[it.type].color }} />
                      {EXPENSE_TYPE_META[it.type].label}
                    </span>
                    <span className="flex items-center gap-2">
                      {it.violation ? (
                        <Badge tone="red" icon={<AlertTriangle size={11} />}>
                          Policy flag
                        </Badge>
                      ) : (
                        <Badge tone="green" icon={<CheckCircle2 size={11} />}>
                          Within policy
                        </Badge>
                      )}
                      <button type="button" onClick={() => setItems((l) => l.filter((x) => x.id !== it.id))} className="rounded p-1 text-ink-4 hover:bg-red-50 hover:text-red-600" aria-label="Remove line">
                        <Trash2 size={14} />
                      </button>
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                    <Field label="Type" className="col-span-1">
                      <Select selectSize="sm" value={it.type} onChange={(t) => setItems((l) => l.map((x) => (x.id === it.id ? { ...newItem(t as ExpenseType, it.date), id: it.id } : x)))} options={EXPENSE_TYPES.map((t) => ({ value: t, label: EXPENSE_TYPE_META[t].short }))} />
                    </Field>
                    <Field label="Date" className="col-span-1">
                      <Input
                        type="date"
                        inputSize="sm"
                        value={it.date}
                        min={periodFrom}
                        max={periodTo}
                        onChange={(e) => {
                          const date = e.target.value;
                          if (it.type === 'TA') {
                            const gps = gpsKmFor(ws, employeeId, date);
                            patch(it.id, { date, gpsKm: gps });
                          } else patch(it.id, { date });
                        }}
                      />
                    </Field>
                    <Field label="Description" className="col-span-2">
                      <Input inputSize="sm" value={it.description} onChange={(e) => patch(it.id, { description: e.target.value })} />
                    </Field>
                    {it.type === 'TA' ? (
                      <>
                        <Field label="Mode" className="col-span-1">
                          <Select selectSize="sm" value={it.travelMode ?? 'BIKE'} onChange={(m) => patch(it.id, { travelMode: m as ExpenseItem['travelMode'] })} options={(Object.keys(TRAVEL_MODE_LABEL) as (keyof typeof TRAVEL_MODE_LABEL)[]).map((k) => ({ value: k, label: TRAVEL_MODE_LABEL[k] }))} />
                        </Field>
                        <Field label="Km claimed" className="col-span-1">
                          <NumberInput value={it.claimedKm ?? null} min={0} step={0.1} onChange={(km) => patch(it.id, { claimedKm: km ?? undefined })} />
                        </Field>
                      </>
                    ) : (
                      <div className="hidden sm:col-span-2 sm:block" />
                    )}
                    <Field label="Amount" className="col-span-1" hint={rate !== null && it.type === 'TA' ? `₹${rate}/km` : it.limit !== undefined ? `Limit ₹${it.limit}` : undefined}>
                      <NumberInput value={it.amount || null} min={0} unit="₹" disabled={rate !== null && it.type === 'TA'} onChange={(a) => patch(it.id, { amount: a ?? 0 })} />
                    </Field>
                    <Field label="Receipt" className="col-span-1 sm:col-span-2">
                      {it.receipt ? (
                        <span className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-md bg-slate-100 px-2 text-xs text-ink-2">
                          <Paperclip size={12} className="shrink-0" />
                          <span className="truncate">{it.receiptName}</span>
                          <button type="button" onClick={() => patch(it.id, { receipt: false, receiptName: undefined })} className="text-ink-4 hover:text-ink" aria-label="Remove receipt">
                            <X size={12} />
                          </button>
                        </span>
                      ) : (
                        <span className="flex gap-1.5">
                          <Button
                            size="sm"
                            icon={Paperclip}
                            onClick={() => {
                              fileFor.current = it.id;
                              fileInput.current?.click();
                            }}
                          >
                            Upload
                          </Button>
                          <Button size="sm" variant="ghost" icon={Camera} onClick={() => patch(it.id, { receipt: true, receiptName: `IMG_${it.date.replace(/-/g, '')}_${String(n + 1).padStart(2, '0')}.jpg` })} title="Simulated camera capture">
                            Capture
                          </Button>
                        </span>
                      )}
                    </Field>
                  </div>
                  {it.type === 'TA' && (
                    <div className={cn('mt-2 flex flex-wrap items-center gap-2 text-xs', v?.flagged ? 'text-red-700' : 'text-ink-3')}>
                      <MapPin size={12} />
                      GPS distance for {fmtShortDate(it.date)}: <span className="tabular font-medium">{it.gpsKm ?? 0} km</span>
                      {v && v.diffKm !== 0 && <span>({v.diffKm > 0 ? '+' : ''}{v.diffKm} km vs claimed)</span>}
                      {(it.gpsKm ?? 0) === 0 && <span>· no attendance / tracking that day</span>}
                      {it.gpsKm !== undefined && it.claimedKm !== it.gpsKm && (
                        <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => patch(it.id, { claimedKm: it.gpsKm })}>
                          Use GPS distance
                        </button>
                      )}
                      <SimulatedBadge label="GPS simulated" />
                    </div>
                  )}
                  {it.violationNote && (
                    <div className="mt-2 flex items-start gap-1.5 text-xs text-red-700">
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {it.violationNote}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {checked.length > 0 && (
          <div className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Live policy check</span>
              <span className="tabular text-sm font-semibold">{fmtMoney(totals.total)}</span>
            </div>
            <TypeBreakdown claim={{ items: checked }} />
            {totals.violations > 0 ? (
              <div className="mt-3 space-y-2">
                <Callout tone="warning" title={`${totals.violations} line(s) outside the grade ${policy.grade} policy (${fmtMoney(totals.flaggedAmount)})`}>
                  You can still submit — flagged lines are highlighted to approvers. A justification is required.
                </Callout>
                <Field label="Justification for exceptions" required>
                  <Textarea value={justification} onChange={(e) => setJustification(e.target.value)} rows={2} placeholder="e.g. Diversion due to road closure on NH-48" />
                </Field>
              </div>
            ) : (
              <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 size={13} /> All lines are within policy.
              </p>
            )}
          </div>
        )}

        {errors.length > 0 && (
          <Callout tone="danger" title="Fix these before saving">
            <ul className="list-disc pl-4">
              {errors.slice(0, 6).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Callout>
        )}
        <p className="text-xs text-ink-3">
          On submit the approval rule engine picks a route by amount and policy flags (e.g. claims above ₹5,000 add a second manager level and Finance with ALL quorum). Approvers see claimed km next to GPS km.
        </p>
      </div>
    </Drawer>
  );
}
