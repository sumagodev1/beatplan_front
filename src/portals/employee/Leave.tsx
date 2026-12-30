import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarDays, GitBranch, Plane, Plus, Undo2 } from 'lucide-react';
import type { LeaveRequest } from '@/types';
import { buildRoute, matchRule } from '@/lib/approvals';
import { directManager } from '@/lib/hierarchy';
import { addDays, fmtDate, fmtShortDate, fmtWeekday, nowISO, todayISO } from '@/lib/time';
import { useMe, usePerms, useWorkspace, useWriteBlock } from '@/hooks';
import { confirm } from '@/store/toast';
import { ApprovalRoute, empName } from '@/components/domain/Common';
import {
  Badge, Button, Callout, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, Input, KeyValue, PageHeader, Panel, Progress, Segmented, Select, StatusBadge, Textarea, type Column,
} from '@/components/ui';
import { applyLeave, cancelLeave } from '@/features/ops/actions';
import { TeamLeaveCalendar } from '@/features/ops/AttendanceViews';
import { workingDays } from '@/features/ops/helpers';

type StatusFilter = 'ALL' | LeaveRequest['status'];

export default function LeavePage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const today = todayISO();
  const [params, setParams] = useSearchParams();
  const [applyOpen, setApplyOpen] = useState(false);
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const mine = ws.leaves.filter((l) => l.employeeId === me.id);
  const rows = status === 'ALL' ? mine : mine.filter((l) => l.status === status);
  const open = mine.find((l) => l.id === params.get('id'));
  const canApply = perms.has('leave.request.create');

  // Peers reporting to the same direct manager — the "team holiday calendar".
  const peers = useMemo(() => {
    const mgr = directManager(ws, me.id);
    const ids = new Set<string>([me.id]);
    if (mgr) ws.employees.filter((e) => e.status === 'ACTIVE' && directManager(ws, e.id)?.id === mgr.id).forEach((e) => ids.add(e.id));
    return ids;
  }, [ws, me.id]);

  const holidays = ws.holidays
    .filter((h) => h.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 8);
  const year = today.slice(0, 4);
  const usedOf = (code: string) => mine.filter((l) => l.typeCode === code && l.status === 'APPROVED' && l.from.slice(0, 4) === year).reduce((s, l) => s + l.days, 0);
  const pendingOf = (code: string) => mine.filter((l) => l.typeCode === code && l.status === 'PENDING').reduce((s, l) => s + l.days, 0);

  const cancel = async (l: LeaveRequest) => {
    const ok = await confirm({ title: 'Cancel this leave request?', message: `${l.days} day(s) · ${fmtShortDate(l.from)} → ${fmtShortDate(l.to)}. Your approvers will be notified.`, confirmLabel: 'Cancel request', tone: 'danger' });
    if (ok) cancelLeave(l.id);
  };

  const cols: Column<LeaveRequest>[] = [
    { key: 'type', header: 'Type', cell: (l) => <Badge tone="violet">{l.typeCode}</Badge>, sortValue: (l) => l.typeCode },
    { key: 'from', header: 'Dates', cell: (l) => <span className="whitespace-nowrap">{l.from === l.to ? fmtShortDate(l.from) : `${fmtShortDate(l.from)} → ${fmtShortDate(l.to)}`}</span>, sortValue: (l) => l.from },
    { key: 'days', header: 'Days', align: 'right', cell: (l) => <span className="tabular">{l.days}{l.halfDay ? ' (½)' : ''}</span>, sortValue: (l) => l.days },
    { key: 'reason', header: 'Reason', cell: (l) => <span className="line-clamp-1 max-w-[220px] text-ink-3">{l.reason}</span>, sortable: false, hideBelow: 'lg' },
    { key: 'applied', header: 'Applied', cell: (l) => fmtShortDate(l.appliedAt), sortValue: (l) => l.appliedAt, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (l) => <StatusBadge status={l.status} />, sortValue: (l) => l.status },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (l) =>
        l.status === 'PENDING' ? (
          <Button
            size="xs"
            variant="ghost"
            icon={Undo2}
            disabled={Boolean(block)}
            onClick={(e) => {
              e.stopPropagation();
              void cancel(l);
            }}
          >
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        icon={Plane}
        title="Leave"
        description="Balances, applications and the approval route of each request."
        actions={
          canApply ? (
            <Button icon={Plus} disabled={Boolean(block)} title={block ?? undefined} onClick={() => setApplyOpen(true)}>
              Apply for leave
            </Button>
          ) : undefined
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {ws.leaveTypes.map((t) => {
          const bal = me.leaveBalances[t.code] ?? 0;
          const used = usedOf(t.code);
          const pend = pendingOf(t.code);
          const unlimited = t.annualQuota === 0;
          return (
            <div key={t.code} className="min-w-0 rounded-xl border border-line bg-surface p-4 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-medium text-ink-2">{t.name}</span>
                <Badge tone="violet">{t.code}</Badge>
              </div>
              <div className="tabular mt-2 text-2xl font-semibold">{unlimited ? '—' : bal}</div>
              <div className="text-xs text-ink-3">{unlimited ? 'Unpaid · no balance limit' : `available of ${t.annualQuota} / year`}</div>
              {!unlimited && <Progress className="mt-2" size="sm" value={t.annualQuota - bal} max={t.annualQuota} />}
              <div className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-ink-3">
                <span>Used {used}</span>
                {pend > 0 && <span className="text-amber-700">Pending {pend}</span>}
                <span>{t.accrual === 'MONTHLY' ? 'Monthly accrual' : t.accrual === 'YEARLY' ? 'Yearly credit' : 'No accrual'}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title="My leave requests"
          actions={
            <Segmented ariaLabel="Status"
              size="sm"
              value={status}
              onChange={setStatus}
              options={[
                { key: 'ALL', label: 'All' },
                { key: 'PENDING', label: 'Pending' },
                { key: 'APPROVED', label: 'Approved' },
                { key: 'REJECTED', label: 'Rejected' },
                { key: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
          }
        >
          <DataTable
            rows={rows}
            columns={cols}
            rowKey={(l) => l.id}
            onRowClick={(l) => setParams({ id: l.id }, { replace: true })}
            pageSize={8}
            dense
            initialSort={{ key: 'applied', dir: 'desc' }}
            empty={<EmptyState compact icon={Plane} title="No leave requests" description={canApply ? 'Use “Apply for leave” to submit one.' : undefined} />}
          />
        </Panel>
        <Panel title="Upcoming holidays" description="Organization holiday calendar" bodyClassName="px-4 py-1">
          {holidays.length ? (
            <ul className="divide-y divide-line">
              {holidays.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-2 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{h.name}</div>
                    <div className="text-xs text-ink-3">
                      {fmtWeekday(h.date)} {h.date.slice(0, 4)}
                    </div>
                  </div>
                  <Badge tone={h.type === 'NATIONAL' ? 'sky' : h.type === 'REGIONAL' ? 'teal' : 'neutral'}>{h.type.toLowerCase()}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={CalendarDays} title="No upcoming holidays" />
          )}
        </Panel>
      </div>
      <div className="mt-4">
        <TeamLeaveCalendar employeeIds={peers} />
      </div>

      {applyOpen && <ApplyLeaveDialog onClose={() => setApplyOpen(false)} />}
      <Drawer
        open={Boolean(open)}
        onClose={() => setParams({}, { replace: true })}
        title={open ? `${ws.leaveTypes.find((t) => t.code === open.typeCode)?.name ?? open.typeCode} · ${open.days} day(s)` : ''}
        description={open ? `${fmtDate(open.from)} → ${fmtDate(open.to)}` : undefined}
        footer={
          open?.status === 'PENDING' ? (
            <Button variant="danger" icon={Undo2} disabled={Boolean(block)} onClick={() => void cancel(open)}>
              Cancel request
            </Button>
          ) : undefined
        }
      >
        {open && <LeaveDetail leave={open} />}
      </Drawer>
    </>
  );
}

function LeaveDetail({ leave }: { leave: LeaveRequest }) {
  const ws = useWorkspace();
  const req = ws.approvals.find((a) => a.id === leave.approvalRequestId);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <StatusBadge status={leave.status} />
        <span className="text-xs text-ink-3">Applied {fmtShortDate(leave.appliedAt)}</span>
      </div>
      <KeyValue
        items={[
          { label: 'Type', value: leave.typeCode },
          { label: 'Days', value: `${leave.days}${leave.halfDay ? ' (half day)' : ''}` },
          { label: 'Reason', value: leave.reason, full: true },
          ...(req ? [{ label: 'Approval rule', value: req.ruleName, full: true }] : []),
        ]}
      />
      {req ? (
        <div>
          <div className="mb-2 text-[13px] font-semibold">Approval route</div>
          <ApprovalRoute ws={ws} req={req} />
        </div>
      ) : (
        <Callout tone="neutral">No approval request linked to this leave.</Callout>
      )}
    </div>
  );
}

/** Apply dialog: working-day count, half day, balance check (LWP unlimited) and a live approval-route preview. */
function ApplyLeaveDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const today = todayISO();
  const types = ws.leaveTypes;
  const [form, setForm] = useState({ typeCode: types[0]?.code ?? 'CL', from: addDays(today, 1), to: addDays(today, 1), halfDay: false, reason: '' });
  const [error, setError] = useState<string | null>(null);
  const type = types.find((t) => t.code === form.typeCode);
  const unlimited = !type || type.annualQuota === 0;
  const balance = me.leaveBalances[form.typeCode] ?? 0;
  const single = form.from === form.to;
  const days = form.to < form.from ? 0 : single && form.halfDay ? 0.5 : workingDays(ws, me, form.from, form.to);
  const short = !unlimited && days > balance;

  const preview = useMemo(() => {
    if (!days) return null;
    const rule = matchRule(ws, 'LEAVE', { days, leaveType: form.typeCode });
    return { rule, steps: buildRoute(ws, rule, me.id, 'LEAVE', nowISO()) };
  }, [ws, me.id, days, form.typeCode]);

  const submit = () => {
    if (!type) return setError('Choose a leave type.');
    if (form.to < form.from) return setError('“To” must be on or after “From”.');
    if (days <= 0) return setError('The selected dates contain no working days (weekly offs / holidays).');
    if (short) return setError(`Insufficient ${type.code} balance: ${balance} available, ${days} requested.`);
    if (form.reason.trim().length < 3) return setError('Please give a reason.');
    const ok = applyLeave({ typeCode: type.code, typeName: type.name, from: form.from, to: form.to, days, halfDay: single && form.halfDay, reason: form.reason.trim() });
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      icon={Plane}
      title="Apply for leave"
      description="Working days exclude your weekly offs and organization holidays."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={short}>
            Submit request
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-3">
          <Field label="Leave type" required>
            <Select
              value={form.typeCode}
              options={types.map((t) => ({ value: t.code, label: `${t.name} (${t.code}) · ${t.annualQuota === 0 ? 'unpaid' : `${me.leaveBalances[t.code] ?? 0} left`}` }))}
              onChange={(v) => setForm({ ...form, typeCode: v })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From" required>
              <Input type="date" value={form.from} min={today} onChange={(e) => e.target.value && setForm({ ...form, from: e.target.value, to: e.target.value > form.to ? e.target.value : form.to })} />
            </Field>
            <Field label="To" required>
              <Input type="date" value={form.to} min={form.from} onChange={(e) => e.target.value && setForm({ ...form, to: e.target.value })} />
            </Field>
          </div>
          <Checkbox checked={single && form.halfDay} disabled={!single} onChange={(v) => setForm({ ...form, halfDay: v })} label="Half day" description={single ? 'Counts as 0.5 day' : 'Only for single-day leave'} />
          <Field label="Reason" required error={error}>
            <Textarea rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Family function in Pune" />
          </Field>
        </div>
        <div className="space-y-3">
          <div className="rounded-lg border border-line p-3">
            <div className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">Working days</div>
            <div className="tabular text-2xl font-semibold">{days}</div>
            <div className="mt-1 text-xs text-ink-3">{unlimited ? 'Leave without pay — not limited by balance' : `Balance ${balance} → ${Math.max(0, balance - days)} after approval`}</div>
            {short && (
              <Callout tone="danger" className="mt-2">
                Exceeds the available balance.
              </Callout>
            )}
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold">
              <GitBranch size={14} className="text-ink-3" /> Approval route preview
            </div>
            {preview ? (
              <>
                <div className="mb-2 text-xs text-ink-3">
                  Rule: <b className="text-ink-2">{preview.rule?.name ?? 'Default (direct manager)'}</b>
                </div>
                <ol className="space-y-1.5">
                  {preview.steps.map((s) => (
                    <li key={s.levelNo} className="flex items-start gap-2 text-xs">
                      <span className="tabular grid size-5 shrink-0 place-items-center rounded-full bg-brand-50 text-[10px] font-semibold text-brand-700">{s.levelNo}</span>
                      <span className="min-w-0">
                        <span className="font-medium">{s.label}</span>
                        <span className="block text-ink-3">
                          {s.approverIds.map((id) => empName(ws, id)).join(', ') || 'Unresolved — falls back to Org Admin'}
                          {s.approverIds.length > 1 ? ` · ${s.quorum}` : ''}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <p className="text-xs text-ink-3">Choose valid dates to see who approves.</p>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
