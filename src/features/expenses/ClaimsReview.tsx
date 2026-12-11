import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { AlertTriangle, ArrowUpRight, Banknote, Check, CheckCheck, Clock3, CornerUpLeft, Download, ShieldAlert, X } from 'lucide-react';
import type { ExpenseClaim, Workspace } from '@/types';
import { canAct, currentStep, decide } from '@/lib/approvals';
import { fmtMoney } from '@/lib/format';
import { addDays, fmtMonth, fmtShortDate, todayISO } from '@/lib/time';
import { downloadText, toCsv } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useWorkspace } from '@/hooks';
import { Badge, Button, DataTable, Drawer, FilterBar, NumberInput, Panel, SearchInput, Select, StatCard, StatusBadge, Textarea, type Column } from '@/components/ui';
import { empName, PersonCell } from '@/components/domain/Common';
import { runDecision } from '@/features/approvals/ApprovalDetail';
import { ClaimDetail } from './ClaimDetail';
import { claimTotals, EXPENSE_TYPE_META } from './policy';

export function useScopedClaims(ws: Workspace) {
  const perms = usePerms();
  const { employeeIds } = useScope();
  return useMemo(() => (perms.isOrgAdmin ? ws.claims : ws.claims.filter((c) => employeeIds.has(c.employeeId))), [ws.claims, perms.isOrgAdmin, employeeIds]);
}

export function claimToCsvRows(ws: Workspace, claims: ExpenseClaim[]) {
  return claims.flatMap((c) => {
    const e = ws.employees.find((x) => x.id === c.employeeId);
    return c.items.map((i) => ({
      claimNo: c.claimNo,
      employeeCode: e?.employeeCode ?? '',
      employee: e?.fullName ?? '',
      grade: e?.grade ?? '',
      date: i.date,
      type: EXPENSE_TYPE_META[i.type].short,
      description: i.description,
      claimedKm: i.claimedKm ?? '',
      gpsKm: i.gpsKm ?? '',
      amount: i.amount,
      limit: i.limit ?? '',
      receipt: i.receipt ? i.receiptName ?? 'yes' : 'no',
      policyFlag: i.violation ? i.violationNote ?? 'yes' : '',
      claimStatus: c.status,
    }));
  });
}

export function ClaimsReview() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const claims = useScopedClaims(ws);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [employee, setEmployee] = useState('');
  const [month, setMonth] = useState('');
  const [flags, setFlags] = useState('');
  const [minAmt, setMinAmt] = useState<number | null>(null);
  const [maxAmt, setMaxAmt] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  const reqOf = (c: ExpenseClaim) => (c.approvalRequestId ? ws.approvals.find((a) => a.id === c.approvalRequestId) : undefined);
  const months = useMemo(() => Array.from(new Set(claims.map((c) => c.periodFrom.slice(0, 7)))).sort().reverse(), [claims]);
  const employees = useMemo(() => Array.from(new Set(claims.map((c) => c.employeeId))).map((id) => ({ value: id, label: empName(ws, id) })).sort((a, b) => a.label.localeCompare(b.label)), [claims, ws]);

  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return claims.filter((c) => {
      const t = claimTotals(c);
      return (
        (!status || c.status === status) &&
        (!employee || c.employeeId === employee) &&
        (!month || c.periodFrom.slice(0, 7) === month) &&
        (!flags || (flags === 'flagged' ? t.violations > 0 : t.violations === 0)) &&
        (minAmt === null || c.total >= minAmt) &&
        (maxAmt === null || c.total <= maxAmt) &&
        (!ql || c.claimNo.toLowerCase().includes(ql) || c.title.toLowerCase().includes(ql) || empName(ws, c.employeeId).toLowerCase().includes(ql))
      );
    });
  }, [claims, status, employee, month, flags, minAmt, maxAmt, q, ws]);

  const nonDraft = claims.filter((c) => c.status !== 'DRAFT');
  const pending = claims.filter((c) => c.status === 'SUBMITTED');
  const approved = claims.filter((c) => c.status === 'APPROVED');
  const paidMonth = claims.filter((c) => c.status === 'PAID' && (c.paidAt ?? '') >= addDays(todayISO(), -30));
  const flagged = nonDraft.filter((c) => claimTotals(c).violations > 0);
  const sumOf = (l: ExpenseClaim[]) => l.reduce((s, c) => s + c.total, 0);

  const actionable = (c: ExpenseClaim) => {
    const r = reqOf(c);
    return Boolean(r && perms.has('exp.claim.approve') && perms.has('approval.request.act') && canAct(ws, r, me.id));
  };

  const columns: Column<ExpenseClaim>[] = [
    { key: 'claimNo', header: 'Claim', cell: (c) => <span className="font-mono text-xs">{c.claimNo}</span> },
    { key: 'employee', header: 'Employee', sortValue: (c) => empName(ws, c.employeeId), cell: (c) => <PersonCell name={empName(ws, c.employeeId)} sub={`Grade ${ws.employees.find((e) => e.id === c.employeeId)?.grade ?? '—'}`} /> },
    { key: 'period', header: 'Period', hideBelow: 'md', sortValue: (c) => c.periodFrom, cell: (c) => <span className="text-ink-2">{fmtShortDate(c.periodFrom)} – {fmtShortDate(c.periodTo)}</span> },
    { key: 'items', header: 'Items', align: 'right', hideBelow: 'lg', sortValue: (c) => c.items.length, cell: (c) => c.items.length },
    { key: 'total', header: 'Amount', align: 'right', sortValue: (c) => c.total, cell: (c) => <span className="font-medium">{fmtMoney(c.total)}</span> },
    {
      key: 'flags',
      header: 'Policy',
      sortValue: (c) => claimTotals(c).violations,
      cell: (c) => {
        const t = claimTotals(c);
        return t.violations ? (
          <Badge tone="red" icon={<AlertTriangle size={11} />}>
            {t.violations} · {fmtMoney(t.flaggedAmount)}
          </Badge>
        ) : (
          <span className="text-xs text-ink-3">Clean</span>
        );
      },
    },
    { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'level',
      header: 'Approval',
      hideBelow: 'lg',
      sortable: false,
      cell: (c) => {
        const r = reqOf(c);
        const s = r && currentStep(r);
        if (!s) return <span className="text-xs text-ink-4">—</span>;
        return (
          <span className="text-xs text-ink-2">
            L{s.levelNo}/{r!.steps.length} · {s.approverIds.map((id) => empName(ws, id).split(' ')[0]).join(', ')}
            {s.quorum === 'ALL' && s.approverIds.length > 1 ? ' (ALL)' : ''}
          </span>
        );
      },
    },
    { key: 'submittedAt', header: 'Submitted', hideBelow: 'xl', sortValue: (c) => c.submittedAt ?? '', cell: (c) => <span className="text-xs text-ink-3">{c.submittedAt ? fmtShortDate(c.submittedAt) : 'Draft'}</span> },
  ];

  const openId = params.get('id');
  const detail = openId ? ws.claims.find((c) => c.id === openId || c.claimNo === openId) : undefined;
  const setOpen = (id: string | null) => {
    const n = new URLSearchParams(params);
    if (id) n.set('id', id);
    else n.delete('id');
    setParams(n, { replace: true });
  };

  const bulkApprove = async () => {
    const targets = claims.filter((c) => selected.includes(c.id) && actionable(c));
    if (!targets.length) return toast.info('Nothing to approve', 'None of the selected claims is waiting at your approval level.');
    if (!(await confirm({ title: `Approve ${targets.length} claim(s)?`, message: `Total ${fmtMoney(sumOf(targets))}. Claims with further levels move to the next approver; others reach final approval.`, confirmLabel: 'Approve' }))) return;
    let ok = 0;
    const done = mutateWs(
      (d) => {
        for (const c of targets) {
          const res = decide(d as Workspace, c.approvalRequestId!, me.id, 'APPROVED', 'Bulk approved');
          if (res.ok) ok++;
        }
      },
      { audit: { module: 'Expenses', action: 'expense.bulk_approved', target: `${targets.length} claim(s)`, after: { claims: targets.map((c) => c.claimNo) } } },
    );
    if (done) {
      toast.success(`${ok} claim(s) approved`);
      setSelected([]);
    }
  };

  const exportCsv = () => {
    downloadText(`expense-claims-${todayISO()}.csv`, toCsv(claimToCsvRows(ws, rows)), 'text/csv');
    toast.success('CSV downloaded', `${rows.length} claims · line-item detail`);
  };

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Pending approval" value={pending.length} hint={fmtMoney(sumOf(pending))} icon={Clock3} onClick={() => setStatus('SUBMITTED')} />
        <StatCard label="Returned" value={claims.filter((c) => c.status === 'RETURNED').length} hint="Awaiting employee correction" icon={CornerUpLeft} onClick={() => setStatus('RETURNED')} />
        <StatCard label="Approved, unpaid" value={approved.length} hint={fmtMoney(sumOf(approved))} icon={CheckCheck} onClick={() => setStatus('APPROVED')} />
        <StatCard label="Paid · last 30 days" value={fmtMoney(sumOf(paidMonth))} hint={`${paidMonth.length} claim(s)`} icon={Banknote} onClick={() => setStatus('PAID')} />
        <StatCard label="Claims with policy flags" value={flagged.length} hint={`${Math.round((flagged.length / Math.max(1, nonDraft.length)) * 100)}% of submitted`} icon={ShieldAlert} onClick={() => setFlags('flagged')} className="col-span-2 lg:col-span-1" />
      </div>

      <Panel
        title="Claims"
        description="Line items are checked against each employee's grade policy; travel is verified against GPS distance."
        actions={
          <>
            {selected.length > 0 && (
              <Button size="sm" variant="success" icon={CheckCheck} onClick={() => void bulkApprove()}>
                Approve {selected.length} selected
              </Button>
            )}
            <Button size="sm" icon={Download} onClick={exportCsv} disabled={!perms.has('exp.claim.export')} title={!perms.has('exp.claim.export') ? 'Requires exp.claim.export' : undefined}>
              Export CSV
            </Button>
          </>
        }
      >
        <FilterBar className="border-b border-line px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder="Claim no., title or employee" className="w-full sm:w-60" />
          <Select className="w-full sm:w-40" value={status} onChange={setStatus} placeholder="All statuses" options={['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'PAID'].map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase() }))} />
          <Select className="w-full sm:w-48" value={employee} onChange={setEmployee} placeholder="All employees" options={employees} />
          <Select className="w-full sm:w-36" value={month} onChange={setMonth} placeholder="All months" options={months.map((m) => ({ value: m, label: fmtMonth(m) }))} />
          <Select className="w-full sm:w-40" value={flags} onChange={setFlags} placeholder="Any policy result" options={[{ value: 'flagged', label: 'With violations' }, { value: 'clean', label: 'Within policy' }]} />
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <NumberInput value={minAmt} onChange={setMinAmt} unit="₹ min" className="w-full sm:w-28" />
            <NumberInput value={maxAmt} onChange={setMaxAmt} unit="₹ max" className="w-full sm:w-28" />
          </div>
          {(q || status || employee || month || flags || minAmt !== null || maxAmt !== null) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQ('');
                setStatus('');
                setEmployee('');
                setMonth('');
                setFlags('');
                setMinAmt(null);
                setMaxAmt(null);
              }}
            >
              Clear filters
            </Button>
          )}
        </FilterBar>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(c) => c.id}
          onRowClick={(c) => setOpen(c.id)}
          selectable={perms.has('exp.claim.approve')}
          selected={selected}
          onSelectedChange={(ids) => setSelected(ids.filter((id) => actionable(claims.find((c) => c.id === id)!)))}
          initialSort={{ key: 'submittedAt', dir: 'desc' }}
          emptyTitle="No claims match these filters"
          rowClassName={(c) => (claimTotals(c).violations > 0 && c.status === 'SUBMITTED' ? 'bg-red-50/30' : undefined)}
        />
      </Panel>

      {detail && <ClaimReviewDrawer ws={ws} claim={detail} meId={me.id} onClose={() => setOpen(null)} onOpenApproval={(id) => navigate(`/org/approvals?id=${id}`)} />}
    </>
  );
}

function ClaimReviewDrawer({ ws, claim, meId, onClose, onOpenApproval }: { ws: Workspace; claim: ExpenseClaim; meId: string; onClose: () => void; onOpenApproval: (id: string) => void }) {
  const perms = usePerms();
  const [comment, setComment] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const req = claim.approvalRequestId ? ws.approvals.find((a) => a.id === claim.approvalRequestId) : undefined;
  const can = Boolean(req && perms.has('exp.claim.approve') && perms.has('approval.request.act') && canAct(ws, req, meId));

  const act = (decision: 'APPROVED' | 'REJECTED' | 'RETURNED') => {
    if (!req) return;
    if (decision !== 'APPROVED' && !comment.trim()) return setErr('A comment is required to reject or return.');
    setErr(null);
    if (runDecision(req, meId, decision, comment.trim() || undefined)) setComment('');
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="xl"
      title={`${claim.claimNo} · ${claim.title}`}
      description={`${empName(ws, claim.employeeId)} · ${fmtMoney(claim.total)}`}
      footer={
        <>
          {req && (
            <Button variant="ghost" iconRight={ArrowUpRight} onClick={() => onOpenApproval(req.id)} className="mr-auto">
              Open in approvals ({req.code})
            </Button>
          )}
          <Button
            icon={Download}
            onClick={() => {
              downloadText(`${claim.claimNo}.csv`, toCsv(claimToCsvRows(ws, [claim])), 'text/csv');
              toast.success('CSV downloaded');
            }}
          >
            CSV
          </Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="max-w-[calc(100vw-2.5rem)]">
      {can && (
        <div className="mb-5 rounded-lg border border-line bg-slate-50/70 p-3">
          <div className="mb-1 text-[13px] font-medium text-ink-2">Your decision (level {req!.currentStep + 1} of {req!.steps.length})</div>
          <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional for approval · required to reject or return" invalid={Boolean(err)} />
          {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="success" icon={Check} onClick={() => act('APPROVED')}>
              Approve
            </Button>
            <Button icon={CornerUpLeft} onClick={() => act('RETURNED')}>
              Return for correction
            </Button>
            <Button variant="danger" icon={X} onClick={() => act('REJECTED')}>
              Reject
            </Button>
          </div>
        </div>
      )}
      <ClaimDetail ws={ws} claim={claim} />
      </div>
    </Drawer>
  );
}
