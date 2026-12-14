import { useState } from 'react';
import { AlertTriangle, FileText, Paperclip, Route as RouteIcon } from 'lucide-react';
import type { ExpenseClaim, ExpenseItem, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { fmtDate, fmtDateTime, fmtShortDate } from '@/lib/time';
import { fmtMoney } from '@/lib/format';
import { Badge, Dialog, KeyValue, SectionTitle, StatusBadge, Timeline } from '@/components/ui';
import { StackBar } from '@/components/charts';
import { ApprovalRoute, PersonCell } from '@/components/domain/Common';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { claimTotals, EXPENSE_TYPE_META, EXPENSE_TYPES, kmVariance, policyForEmployee, TRAVEL_MODE_LABEL } from './policy';

export function ReceiptThumb({ item, size = 34 }: { item: ExpenseItem; size?: number }) {
  const [open, setOpen] = useState(false);
  if (!item.receipt) return <span className="text-xs text-ink-4">—</span>;
  const name = item.receiptName ?? `receipt_${item.date}.jpg`;
  const pdf = /\.pdf$/i.test(name);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`${name} — click to preview (simulated)`} className="inline-flex rounded-md focus-visible:ring-2">
        {pdf ? (
          <span className="flex items-center justify-center rounded-md border border-line bg-red-50 text-red-600" style={{ width: size, height: size }}>
            <FileText size={size * 0.5} />
          </span>
        ) : (
          <PhotoTile name={name} size={size} />
        )}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Receipt" description={`${name} · uploaded with the claim (simulated preview)`} size="sm">
        <div className="flex flex-col items-center gap-3">
          {pdf ? (
            <div className="flex h-56 w-full flex-col items-center justify-center rounded-lg border border-line bg-slate-50 text-ink-3">
              <FileText size={40} />
              <span className="mt-2 text-xs">{name}</span>
            </div>
          ) : (
            <PhotoTile name={name} size={240} />
          )}
          <div className="text-xs text-ink-3">
            {EXPENSE_TYPE_META[item.type].label} · {fmtDate(item.date)} · {fmtMoney(item.amount)}
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function KmCell({ item }: { item: ExpenseItem }) {
  if (item.claimedKm === undefined) return <span className="text-ink-4">—</span>;
  const v = kmVariance(item);
  return (
    <span className="inline-flex flex-col">
      <span className="tabular text-[13px]">
        {item.claimedKm} km <span className="text-ink-3">claimed</span>
      </span>
      <span className={cn('tabular text-xs', v?.flagged ? 'font-medium text-red-700' : 'text-ink-3')}>
        GPS {item.gpsKm ?? '—'} km{v && v.diffKm !== 0 ? ` (${v.diffKm > 0 ? '+' : ''}${v.diffKm})` : ''}
      </span>
    </span>
  );
}

/** Line items table: type, km vs GPS, limit, receipt and violation indicator. */
export function ClaimItemsTable({ items, compact }: { items: ExpenseItem[]; compact?: boolean }) {
  const sorted = [...items].sort((a, b) => (a.date === b.date ? EXPENSE_TYPES.indexOf(a.type) - EXPENSE_TYPES.indexOf(b.type) : a.date < b.date ? -1 : 1));
  return (
    // Focusable so keyboard users can scroll the wide table (axe scrollable-region-focusable).
    <div className="overflow-x-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-brand-500" tabIndex={0} role="region" aria-label="Expense line items">
      <table className="w-full min-w-[620px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
            <th className="px-3 py-2 font-medium">Date</th>
            <th className="px-3 py-2 font-medium">Type</th>
            <th className="px-3 py-2 font-medium">Description</th>
            <th className="px-3 py-2 font-medium">Distance</th>
            <th className="px-3 py-2 text-right font-medium">Amount</th>
            <th className="px-3 py-2 text-right font-medium">Limit</th>
            {!compact && <th className="px-3 py-2 font-medium">Receipt</th>}
          </tr>
        </thead>
        <tbody>
          {sorted.map((it) => (
            <tr key={it.id} className={cn('border-b border-line align-top last:border-b-0', it.violation && 'bg-red-50/40')}>
              <td className="px-3 py-2 whitespace-nowrap">{fmtShortDate(it.date)}</td>
              <td className="px-3 py-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="h-2 w-2 rounded-sm" style={{ background: EXPENSE_TYPE_META[it.type].color }} />
                  {EXPENSE_TYPE_META[it.type].short}
                </span>
              </td>
              <td className="px-3 py-2">
                <div>{it.description}</div>
                {it.travelMode && <div className="text-xs text-ink-3">{TRAVEL_MODE_LABEL[it.travelMode]}</div>}
                {it.violation && (
                  <div className="mt-0.5 inline-flex items-start gap-1 text-xs text-red-700">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    {it.violationNote ?? 'Policy violation'}
                  </div>
                )}
              </td>
              <td className="px-3 py-2">
                <KmCell item={it} />
              </td>
              <td className={cn('tabular px-3 py-2 text-right font-medium', it.violation && 'text-red-700')}>{fmtMoney(it.amount)}</td>
              <td className="tabular px-3 py-2 text-right text-ink-3">{it.limit !== undefined ? fmtMoney(it.limit) : '—'}</td>
              {!compact && (
                <td className="px-3 py-2">
                  <ReceiptThumb item={it} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TypeBreakdown({ claim }: { claim: Pick<ExpenseClaim, 'items'> }) {
  const t = claimTotals(claim);
  const segs = EXPENSE_TYPES.filter((k) => t.byType[k] > 0).map((k) => ({ label: EXPENSE_TYPE_META[k].short, value: t.byType[k], color: EXPENSE_TYPE_META[k].color }));
  return (
    <div>
      <StackBar segments={segs} />
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {segs.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            {s.label} <span className="tabular font-medium text-ink">{fmtMoney(s.value)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Full claim view used by the Finance/Org drawer, the approvals pane and the employee portal. */
export function ClaimDetail({ ws, claim, showRoute = true, compact }: { ws: Workspace; claim: ExpenseClaim; showRoute?: boolean; compact?: boolean }) {
  const emp = ws.employees.find((e) => e.id === claim.employeeId);
  const pol = policyForEmployee(ws, claim.employeeId);
  const t = claimTotals(claim);
  const req = claim.approvalRequestId ? ws.approvals.find((a) => a.id === claim.approvalRequestId) : undefined;
  const kmFlag = t.claimedKm > 0 && t.claimedKm - t.gpsKm > Math.max(2, t.gpsKm * 0.1);
  return (
    <div className="space-y-5">
      <KeyValue
        cols={compact ? 2 : 4}
        items={[
          { label: 'Employee', value: emp ? <PersonCell name={emp.fullName} sub={`${emp.employeeCode} · Grade ${emp.grade}`} /> : '—' },
          { label: 'Period', value: `${fmtShortDate(claim.periodFrom)} – ${fmtShortDate(claim.periodTo)}` },
          { label: 'Status', value: <StatusBadge status={claim.status} /> },
          { label: 'Total claimed', value: <span className="tabular font-semibold">{fmtMoney(t.total)}</span> },
          { label: 'Line items', value: claim.items.length },
          {
            label: 'Policy flags',
            value: t.violations ? (
              <Badge tone="red" icon={<AlertTriangle size={11} />}>
                {t.violations} flag{t.violations > 1 ? 's' : ''} · {fmtMoney(t.flaggedAmount)}
              </Badge>
            ) : (
              <Badge tone="green">Within policy</Badge>
            ),
          },
          {
            label: 'Travel (claimed vs GPS)',
            value: t.claimedKm ? (
              <span className={cn('tabular inline-flex items-center gap-1', kmFlag && 'font-medium text-red-700')}>
                <RouteIcon size={13} /> {t.claimedKm} km / {t.gpsKm} km
              </span>
            ) : (
              '—'
            ),
          },
          { label: 'Submitted', value: claim.submittedAt ? fmtDateTime(claim.submittedAt) : 'Not submitted' },
        ]}
      />
      <div>
        <SectionTitle title="Spend by type" description={`Grade ${pol.grade} policy · DA ₹${pol.daPerDay}/day · ₹${pol.ratePerKmBike}/km two-wheeler · ₹${pol.ratePerKmCar}/km car · receipts above ₹${pol.receiptAbove}`} />
        <TypeBreakdown claim={claim} />
      </div>
      <div>
        <SectionTitle
          title="Line items"
          description="Claimed kilometres are compared with the GPS-filtered distance of the same day."
          actions={
            <span className="inline-flex items-center gap-1 text-xs text-ink-3">
              <Paperclip size={12} /> {claim.items.filter((i) => i.receipt).length} receipt(s)
            </span>
          }
        />
        <ClaimItemsTable items={claim.items} compact={compact} />
      </div>
      {showRoute && req && (
        <div>
          <SectionTitle title="Approval route" description={`${req.code} · rule “${req.ruleName ?? 'Default'}”`} />
          <ApprovalRoute ws={ws} req={req} />
        </div>
      )}
      {claim.history.length > 0 && (
        <div>
          <SectionTitle title="History" />
          <Timeline items={[...claim.history].reverse().map((h, i) => ({ id: String(i), title: h.text, meta: `${h.actor} · ${fmtDateTime(h.at)}` }))} />
        </div>
      )}
    </div>
  );
}
