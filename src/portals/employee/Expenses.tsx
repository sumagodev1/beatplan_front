import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, Banknote, FilePen, Hourglass, Pencil, Plus, Receipt, Trash2, Undo2, Wallet } from 'lucide-react';
import type { ExpenseClaim } from '@/types';
import { currentStep } from '@/lib/approvals';
import { fmtMoney } from '@/lib/format';
import { fmtShortDate, nowISO, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useWorkspace } from '@/hooks';
import { Badge, Button, DataTable, Drawer, EmptyState, PageHeader, Panel, Segmented, StatCard, StatusBadge, type Column } from '@/components/ui';
import { empName } from '@/components/domain/Common';
import { ClaimDetail } from '@/features/expenses/ClaimDetail';
import { ClaimEditor } from '@/features/expenses/ClaimEditor';
import { claimTotals, policyForEmployee } from '@/features/expenses/policy';

type View = 'all' | 'open' | 'DRAFT' | 'RETURNED' | 'done';

export default function MyExpensesPage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>('all');
  const [editing, setEditing] = useState<ExpenseClaim | 'new' | null>(null);
  const mine = useMemo(() => ws.claims.filter((c) => c.employeeId === me.id).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), [ws.claims, me.id]);
  const policy = policyForEmployee(ws, me.id);
  const month = todayISO().slice(0, 7);

  const stats = {
    draft: mine.filter((c) => c.status === 'DRAFT'),
    pending: mine.filter((c) => c.status === 'SUBMITTED'),
    returned: mine.filter((c) => c.status === 'RETURNED'),
    approved: mine.filter((c) => c.status === 'APPROVED'),
    paid: mine.filter((c) => c.status === 'PAID' && (c.paidAt ?? '').slice(0, 7) >= month),
  };
  const sumOf = (l: ExpenseClaim[]) => l.reduce((s, c) => s + c.total, 0);

  const rows = mine.filter((c) =>
    view === 'all' ? true : view === 'open' ? c.status === 'SUBMITTED' : view === 'done' ? ['APPROVED', 'PAID', 'REJECTED'].includes(c.status) : c.status === view,
  );
  const selected = mine.find((c) => c.id === params.get('id') || c.claimNo === params.get('id'));
  const open = (id: string | null) => {
    const n = new URLSearchParams(params);
    if (id) n.set('id', id);
    else n.delete('id');
    setParams(n, { replace: true });
  };

  const remove = async (c: ExpenseClaim) => {
    if (!(await confirm({ title: `Delete draft ${c.claimNo}?`, message: 'The draft and its lines are removed.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    if (mutateWs((d) => void (d.claims = d.claims.filter((x) => x.id !== c.id)), { audit: { module: 'Expenses', action: 'expense.draft_deleted', target: c.claimNo } })) {
      toast.success('Draft deleted');
      open(null);
    }
  };

  const withdraw = async (c: ExpenseClaim) => {
    if (!(await confirm({ title: `Withdraw ${c.claimNo}?`, message: 'The pending approval is cancelled and the claim goes back to draft so you can edit it.', confirmLabel: 'Withdraw' }))) return;
    const ok = mutateWs(
      (d) => {
        const cl = d.claims.find((x) => x.id === c.id);
        const req = d.approvals.find((a) => a.id === c.approvalRequestId);
        if (!cl) return;
        if (req && req.status === 'PENDING') {
          req.status = 'CANCELLED';
          req.steps.forEach((s) => {
            if (s.status === 'PENDING' || s.status === 'WAITING') s.status = 'SKIPPED';
          });
          req.updatedAt = nowISO();
          req.history.push({ at: nowISO(), actor: me.fullName, text: 'Withdrawn by requester' });
        }
        cl.status = 'DRAFT';
        cl.history.push({ at: nowISO(), actor: me.fullName, text: 'Withdrawn from approval' });
      },
      { audit: { module: 'Expenses', action: 'expense.withdrawn', target: c.claimNo } },
    );
    if (ok) toast.success('Claim withdrawn', 'It is back in your drafts.');
  };

  const columns: Column<ExpenseClaim>[] = [
    { key: 'claimNo', header: 'Claim', cell: (c) => <span className="font-mono text-xs">{c.claimNo}</span> },
    {
      key: 'title',
      header: 'Title',
      sortValue: (c) => c.periodFrom,
      cell: (c) => (
        <div className="min-w-0">
          <div className="truncate font-medium">{c.title}</div>
          <div className="text-xs text-ink-3">
            {fmtShortDate(c.periodFrom)} – {fmtShortDate(c.periodTo)} · {c.items.length} items
          </div>
        </div>
      ),
    },
    { key: 'total', header: 'Amount', align: 'right', sortValue: (c) => c.total, cell: (c) => <span className="font-medium">{fmtMoney(c.total)}</span> },
    {
      key: 'flags',
      header: 'Policy',
      hideBelow: 'sm',
      sortValue: (c) => claimTotals(c).violations,
      cell: (c) => {
        const v = claimTotals(c).violations;
        return v ? <Badge tone="red" icon={<AlertTriangle size={11} />}>{v} flag{v > 1 ? 's' : ''}</Badge> : <span className="text-xs text-ink-3">OK</span>;
      },
    },
    { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'with',
      header: 'With',
      hideBelow: 'md',
      sortable: false,
      cell: (c) => {
        const req = ws.approvals.find((a) => a.id === c.approvalRequestId);
        const s = req && currentStep(req);
        if (c.status === 'SUBMITTED' && s) return <span className="text-xs text-ink-2">L{s.levelNo}: {s.approverIds.map((id) => empName(ws, id)).join(', ')}</span>;
        if (c.status === 'APPROVED') return <span className="text-xs text-ink-3">Finance · payroll</span>;
        if (c.status === 'PAID') return <span className="text-xs text-ink-3">Paid {fmtShortDate(c.paidAt)}</span>;
        return <span className="text-xs text-ink-4">—</span>;
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="My expenses"
        description={`Claim travel, daily allowance, fuel, lodging, client meals and other expenses. Your grade ${policy.grade} limits are checked as you type; travel is compared with your GPS distance.`}
        icon={Wallet}
        actions={
          perms.has('exp.claim.submit') ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
              New claim
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Drafts" value={stats.draft.length} icon={FilePen} hint={fmtMoney(sumOf(stats.draft))} onClick={() => setView('DRAFT')} />
        <StatCard label="Awaiting approval" value={stats.pending.length} icon={Hourglass} hint={fmtMoney(sumOf(stats.pending))} onClick={() => setView('open')} />
        <StatCard label="Returned to me" value={stats.returned.length} icon={Undo2} hint={stats.returned.length ? 'Correct and resubmit' : 'Nothing to fix'} onClick={() => setView('RETURNED')} />
        <StatCard label="Approved · paid this month" value={fmtMoney(sumOf(stats.approved) + sumOf(stats.paid))} icon={Banknote} hint={`${fmtMoney(sumOf(stats.approved))} awaiting payroll`} onClick={() => setView('done')} />
      </div>

      <Panel
        title="My claims"
        actions={
          <Segmented ariaLabel="Show"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { key: 'all', label: 'All' },
              { key: 'DRAFT', label: 'Drafts' },
              { key: 'open', label: 'Pending' },
              { key: 'RETURNED', label: 'Returned' },
              { key: 'done', label: 'Closed' },
            ]}
          />
        }
      >
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(c) => c.id}
          onRowClick={(c) => open(c.id)}
          rowClassName={(c) => (c.status === 'RETURNED' ? 'bg-amber-50/50' : undefined)}
          empty={
            <EmptyState
              icon={Receipt}
              title={view === 'all' ? 'No claims yet' : 'No claims in this view'}
              description="Create a claim and add your travel, allowance and other expenses."
              action={perms.has('exp.claim.submit') ? <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing('new')}>New claim</Button> : undefined}
            />
          }
        />
      </Panel>

      <Drawer
        open={Boolean(selected)}
        onClose={() => open(null)}
        width="xl"
        title={selected ? `${selected.claimNo} · ${selected.title}` : ''}
        description={selected ? <StatusBadge status={selected.status} /> : undefined}
        footer={
          selected && (
            <>
              {selected.status === 'DRAFT' && (
                <Button variant="ghost" icon={Trash2} onClick={() => void remove(selected)} className="mr-auto text-red-600">
                  Delete draft
                </Button>
              )}
              {selected.status === 'SUBMITTED' && (
                <Button icon={Undo2} onClick={() => void withdraw(selected)} className="mr-auto">
                  Withdraw
                </Button>
              )}
              {(selected.status === 'DRAFT' || selected.status === 'RETURNED') && (
                <Button
                  variant="primary"
                  icon={Pencil}
                  onClick={() => {
                    setEditing(selected);
                    open(null);
                  }}
                >
                  {selected.status === 'RETURNED' ? 'Correct & resubmit' : 'Edit & submit'}
                </Button>
              )}
              <Button onClick={() => open(null)}>Close</Button>
            </>
          )
        }
      >
        <div className="max-w-[calc(100vw-2.5rem)]">{selected && <ClaimDetail ws={ws} claim={selected} />}</div>
      </Drawer>

      {editing && (
        <ClaimEditor
          ws={ws}
          employeeId={me.id}
          claim={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => open(id)}
        />
      )}
    </>
  );
}
