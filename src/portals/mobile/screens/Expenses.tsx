/* Expense claims: quick-add items with receipt + GPS km, live policy checks, draft basket → submit; claim history & detail. */
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AlertTriangle, Receipt, Route as RouteIcon, Send, Trash2, Wallet } from 'lucide-react';
import type { ExpenseItem, ExpenseType } from '@/types';
import { applyPolicy, checkItem, defaultTravelMode, EXPENSE_TYPE_META, EXPENSE_TYPES, gpsKmFor, policyForEmployee, ratePerKm, TRAVEL_MODE_LABEL } from '@/features/expenses/policy';
import { fmtMoney } from '@/lib/format';
import { addDays, fmtDate, fmtDateTime, fmtMonth, nowISO, todayISO } from '@/lib/time';
import { cn, uid } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui';
import { ApprovalRoute } from '@/components/domain/Common';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { toast } from '@/store/toast';
import { perform } from '../actions';
import { mobile, useMobile } from '../store';
import { useMobileCtx } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MField, MHeader, MInput, MList, MRow, MScreen, MSection, MSelect, MTextarea, Sheet, SimTag } from '../ui';

/* ------------------------------------------------------------------ list */
export function ExpensesScreen() {
  const { ws, me, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const draft = useMobile((s) => s.expenseDraft);
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const [submitOpen, setSubmitOpen] = useState(false);
  const claims = ws.claims.filter((c) => c.employeeId === me.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const month = todayISO().slice(0, 7);
  const monthTotal = claims.filter((c) => c.periodFrom.slice(0, 7) === month && !['REJECTED', 'DRAFT'].includes(c.status)).reduce((s, c) => s + c.total, 0);
  const pending = claims.filter((c) => c.status === 'SUBMITTED').reduce((s, c) => s + c.total, 0);
  const actionable = claims.filter((c) => c.status === 'DRAFT' || c.status === 'RETURNED');
  const shown = tab === 'open' ? claims.filter((c) => ['DRAFT', 'RETURNED', 'SUBMITTED', 'APPROVED'].includes(c.status)) : claims;
  const policy = policyForEmployee(ws, me.id);
  const checked = applyPolicy(draft, policy);
  const draftTotal = checked.reduce((s, i) => s + i.amount, 0);
  const canSubmit = perms.has('exp.claim.submit');

  return (
    <MScreen
      header={<MHeader title={term.claims} subtitle={`Grade ${me.grade} policy`} back />}
      footer={canSubmit ? <MButton icon={Receipt} onClick={() => navigate('/m/expenses/new')}>Add expense</MButton> : undefined}
    >
      <div className="grid grid-cols-2 gap-2 px-4 pt-4">
        <MCard className="p-3">
          <div className="text-[12px] text-ink-3">Claimed in {fmtMonth(month)}</div>
          <div className="text-[19px] font-semibold tabular">{fmtMoney(monthTotal)}</div>
        </MCard>
        <MCard className="p-3">
          <div className="text-[12px] text-ink-3">Awaiting approval</div>
          <div className="text-[19px] font-semibold tabular">{fmtMoney(pending)}</div>
        </MCard>
      </div>

      {draft.length > 0 && (
        <MSection title="Not yet submitted" action={<span className="text-[13px] font-semibold tabular">{fmtMoney(draftTotal)}</span>}>
          <MList>
            {checked.map((i) => (
              <ItemRow
                key={i.id}
                item={i}
                right={
                  <button type="button" aria-label="Remove item" onClick={() => mobile.set((s) => ({ expenseDraft: s.expenseDraft.filter((x) => x.id !== i.id) }))} className="flex h-11 w-11 items-center justify-center rounded-full text-ink-3 active:bg-slate-100">
                    <Trash2 size={18} />
                  </button>
                }
              />
            ))}
          </MList>
          <MButton className="mt-3" icon={Send} onClick={() => setSubmitOpen(true)} disabled={!canSubmit}>
            Submit {draft.length} item{draft.length > 1 ? 's' : ''} as a claim
          </MButton>
        </MSection>
      )}

      {actionable.length > 0 && (
        <MSection title="Needs your action">
          <MList>
            {actionable.map((c) => (
              <MRow key={c.id} onClick={() => navigate(`/m/expenses/${c.id}`)} title={c.title} subtitle={`${c.claimNo} · ${c.items.length} items · ${fmtMoney(c.total)}`} right={<StatusBadge status={c.status} />} />
            ))}
          </MList>
        </MSection>
      )}

      <MSection title="My claims" className="pb-6">
        <ChipGroup className="mb-3" value={tab} onChange={setTab} options={[{ key: 'open', label: 'Open' }, { key: 'all', label: 'All', count: claims.length }]} />
        {shown.length === 0 ? (
          <MEmpty icon={Wallet} title="No claims yet" text="Add expenses as they happen; submit them together." />
        ) : (
          <MList>
            {shown.map((c) => (
              <MRow
                key={c.id}
                onClick={() => navigate(`/m/expenses/${c.id}`)}
                title={c.title}
                subtitle={`${c.claimNo} · ${fmtDate(c.periodFrom)}${c.periodTo !== c.periodFrom ? ` – ${fmtDate(c.periodTo)}` : ''}`}
                meta={
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={c.status} />
                    {c.items.some((i) => i.violation) && <Badge tone="amber">policy flag</Badge>}
                  </div>
                }
                right={<span className="text-[14px] font-semibold tabular">{fmtMoney(c.total)}</span>}
              />
            ))}
          </MList>
        )}
      </MSection>
      <SubmitDraftSheet open={submitOpen} onClose={() => setSubmitOpen(false)} />
    </MScreen>
  );
}

function ItemRow({ item, right }: { item: ExpenseItem; right?: ReactNode }) {
  return (
    <MRow
      title={`${EXPENSE_TYPE_META[item.type].label} · ${fmtMoney(item.amount)}`}
      subtitle={`${fmtDate(item.date)}${item.claimedKm !== undefined ? ` · ${item.claimedKm} km (GPS ${item.gpsKm ?? '—'} km)` : ''}${item.description ? ` · ${item.description}` : ''}`}
      meta={
        <div className="flex flex-wrap items-center gap-1.5">
          {item.receipt ? <Badge tone="green">receipt</Badge> : <Badge tone="neutral">no receipt</Badge>}
          {item.violation && (
            <span className="flex items-center gap-1 text-[12px] text-amber-800">
              <AlertTriangle size={12} /> {item.violationNote}
            </span>
          )}
        </div>
      }
      right={right}
    />
  );
}

function SubmitDraftSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws, me } = useMobileCtx();
  const draft = useMobile((s) => s.expenseDraft);
  const navigate = useNavigate();
  const items = applyPolicy(draft, policyForEmployee(ws, me.id));
  const dates = items.map((i) => i.date).sort();
  const [title, setTitle] = useState('');
  const defaultTitle = dates.length ? `Field expenses ${fmtDate(dates[0])}${dates[dates.length - 1] !== dates[0] ? ` – ${fmtDate(dates[dates.length - 1])}` : ''}` : 'Field expenses';
  const flags = items.filter((i) => i.violation).length;
  const submit = () => {
    const claimId = uid('clm');
    const ok = perform({ kind: 'EXPENSE_SUBMIT', employeeId: me.id, claimId, existing: false, title: title.trim() || defaultTitle, items, at: nowISO() }, { successMessage: 'Claim submitted for approval' });
    if (ok) {
      mobile.set({ expenseDraft: [] });
      onClose();
      navigate(`/m/expenses/${claimId}`);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Submit claim" footer={<MButton icon={Send} onClick={submit}>Submit {fmtMoney(items.reduce((s, i) => s + i.amount, 0))}</MButton>}>
      <div className="space-y-3">
        <MField label="Claim title">
          <MInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle} />
        </MField>
        <KV label="Items" value={items.length} />
        <KV label="Total" value={fmtMoney(items.reduce((s, i) => s + i.amount, 0))} />
        {flags > 0 && <div className="rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">{flags} item(s) break policy — they will be highlighted for your approver, who may return or reject them.</div>}
        <p className="text-[12.5px] text-ink-3">Routing follows your organization's approval rules (amount, violations, grade).</p>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ new item */
export function NewExpenseScreen() {
  const { ws, me, term } = useMobileCtx();
  const navigate = useNavigate();
  const policy = policyForEmployee(ws, me.id);
  const today = todayISO();
  const [type, setType] = useState<ExpenseType>('TA');
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<NonNullable<ExpenseItem['travelMode']>>(defaultTravelMode(me));
  const gpsKm = useMemo(() => gpsKmFor(ws, me.id, date), [ws, me.id, date]);
  const [km, setKm] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [desc, setDesc] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const rate = type === 'TA' ? ratePerKm(policy, mode) : null;
  const claimedKm = type === 'TA' ? (km === '' ? gpsKm : Number(km)) : undefined;
  const autoAmount = type === 'TA' && rate !== null && claimedKm !== undefined ? Math.round(claimedKm * rate) : type === 'DA' ? policy.daPerDay : undefined;
  const amt = amount === '' ? (autoAmount ?? 0) : Number(amount);
  const item: ExpenseItem = { id: 'preview', type, date, amount: amt, description: desc.trim(), travelMode: type === 'TA' ? mode : undefined, claimedKm, gpsKm: type === 'TA' ? gpsKm : undefined, receipt: !!receipt, receiptName: receipt ?? undefined, violation: false };
  const check = checkItem(item, policy);
  const receiptNeeded = amt > policy.receiptAbove && type !== 'DA' && !(type === 'TA' && mode !== 'PUBLIC');
  const dupDA = type === 'DA' && (ws.claims.some((c) => c.employeeId === me.id && c.status !== 'REJECTED' && c.items.some((i) => i.type === 'DA' && i.date === date)) || mobile.get().expenseDraft.some((i) => i.type === 'DA' && i.date === date));

  const add = () => {
    if (!(amt > 0)) return toast.error('Enter an amount');
    if (dupDA) return toast.error('DA already claimed for this day');
    const saved: ExpenseItem = { ...item, id: uid('exi'), limit: check.limit, violation: check.violation, violationNote: check.notes.join(' · ') || undefined };
    mobile.set((s) => ({ expenseDraft: [...s.expenseDraft, saved] }));
    toast.success('Expense added', check.violation ? 'Saved with a policy flag.' : 'Saved to your unsent items.');
    navigate('/m/expenses', { replace: true });
  };

  return (
    <MScreen header={<MHeader title="Add expense" subtitle={`Grade ${me.grade} · receipts above ${fmtMoney(policy.receiptAbove)}`} back />} footer={<MButton onClick={add}>Add to claim · {fmtMoney(amt)}</MButton>}>
      <div className="space-y-3 px-4 py-4">
        <MCard className="space-y-4">
          <MField label="Type" hint={EXPENSE_TYPE_META[type].hint}>
            <div className="grid grid-cols-3 gap-2">
              {EXPENSE_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => { setType(t); setAmount(''); }} className={cn('h-11 rounded-xl border text-[13px] font-medium', type === t ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}>
                  {EXPENSE_TYPE_META[t].short}
                </button>
              ))}
            </div>
          </MField>
          <MField label="Date">
            <MInput type="date" value={date} min={addDays(today, -30)} max={today} onChange={(e) => setDate(e.target.value)} />
          </MField>
          {type === 'TA' && (
            <>
              <MField label="Travel mode">
                <MSelect value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} options={Object.entries(TRAVEL_MODE_LABEL).map(([value, label]) => ({ value, label }))} />
              </MField>
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                    <RouteIcon size={16} /> GPS distance on {fmtDate(date)}
                  </span>
                  <SimTag>From simulated GPS</SimTag>
                </div>
                <div className="mt-1 text-[22px] font-semibold tabular">{gpsKm} km</div>
                <div className="text-[12px] text-ink-3">Filtered for noisy fixes · {rate !== null ? `₹${rate}/km for ${TRAVEL_MODE_LABEL[mode].toLowerCase()}` : 'public transport is reimbursed at actuals'}</div>
              </div>
              <MField label="Claimed km" hint={`Leave blank to use the GPS distance. Tolerance: 10% or 2 km.`}>
                <MInput inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d.]/g, ''))} placeholder={String(gpsKm)} />
              </MField>
            </>
          )}
          <MField label="Amount (₹)" hint={check.limit !== undefined ? `Policy limit ${fmtMoney(check.limit)}` : undefined}>
            <MInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} placeholder={autoAmount !== undefined ? String(autoAmount) : '0'} />
          </MField>
          <MField label="Description">
            <MTextarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={type === 'CLIENT_MEAL' ? `Which ${term.customer.toLowerCase()}? Who attended?` : 'Optional'} />
          </MField>
          <MField label="Receipt" required={receiptNeeded}>
            {receipt ? (
              <div className="flex items-center gap-3">
                <PhotoTile name={receipt} size={72} />
                <MButton small variant="secondary" block={false} onClick={() => setReceipt(null)}>
                  Remove
                </MButton>
              </div>
            ) : (
              <button type="button" onClick={() => setReceipt(`RCPT_${date.replace(/-/g, '')}_${Math.floor(Math.random() * 900 + 100)}.jpg`)} className="flex h-20 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong text-[14px] text-ink-3 active:bg-slate-50">
                <Receipt size={20} /> Scan / upload receipt <SimTag />
              </button>
            )}
          </MField>
        </MCard>
        {check.violation || dupDA ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle size={15} /> Policy check
            </div>
            <ul className="mt-1 list-disc pl-5">
              {dupDA && <li>DA already claimed for {fmtDate(date)}</li>}
              {check.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        ) : (
          amt > 0 && <div className="rounded-xl bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">Within policy.</div>
        )}
      </div>
    </MScreen>
  );
}

/* ------------------------------------------------------------------ claim detail */
export function ClaimDetailScreen() {
  const { id = '' } = useParams();
  const { ws, me } = useMobileCtx();
  const c = ws.claims.find((x) => x.id === id && x.employeeId === me.id);
  if (!c) return <MScreen header={<MHeader title="Claim" back />}><MEmpty icon={Wallet} title="Claim not found" /></MScreen>;
  const req = c.approvalRequestId ? ws.approvals.find((a) => a.id === c.approvalRequestId) : ws.approvals.find((a) => a.refId === c.id);
  const resubmittable = c.status === 'DRAFT' || c.status === 'RETURNED';
  const items = resubmittable ? applyPolicy(c.items, policyForEmployee(ws, me.id)) : c.items;
  const lastReturn = req?.history.filter((h) => /return/i.test(h.text)).pop();
  const submit = () => perform({ kind: 'EXPENSE_SUBMIT', employeeId: me.id, claimId: c.id, existing: true, title: c.title, items, at: nowISO() }, { successMessage: 'Claim submitted for approval' });
  return (
    <MScreen header={<MHeader title={c.claimNo} subtitle={c.title} back="/m/expenses" />} footer={resubmittable ? <MButton icon={Send} onClick={submit}>{c.status === 'RETURNED' ? 'Resubmit claim' : 'Submit claim'}</MButton> : undefined}>
      <div className="space-y-3 px-4 py-4">
        <MCard>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[12px] text-ink-3">Total</div>
              <div className="text-[24px] font-semibold tabular">{fmtMoney(c.total)}</div>
            </div>
            <StatusBadge status={c.status} />
          </div>
          <div className="mt-2 text-[12.5px] text-ink-3">
            {fmtDate(c.periodFrom)} – {fmtDate(c.periodTo)} · {c.items.length} items
            {c.submittedAt && ` · submitted ${fmtDateTime(c.submittedAt)}`}
          </div>
          {c.status === 'RETURNED' && lastReturn && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-900">Returned: {lastReturn.text}</div>}
          {c.paidAt && <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-900">Paid {fmtDate(c.paidAt)}</div>}
        </MCard>
        <MSection title="Items" className="px-0 pt-1">
          <MList>
            {items.map((i) => (
              <ItemRow key={i.id} item={i} />
            ))}
          </MList>
        </MSection>
        {req && (
          <MSection title={`Approval · ${req.code}`} className="px-0 pt-1">
            <MCard>
              <ApprovalRoute ws={ws} req={req} compact />
            </MCard>
          </MSection>
        )}
        <MSection title="History" className="px-0 pt-1 pb-4">
          <MList>
            {[...c.history].reverse().map((h, i) => (
              <MRow key={i} title={h.text} subtitle={`${h.actor} · ${fmtDateTime(h.at)}`} />
            ))}
          </MList>
        </MSection>
      </div>
    </MScreen>
  );
}
