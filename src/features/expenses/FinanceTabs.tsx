import { useMemo, useState } from 'react';
import { Banknote, Download, FileSpreadsheet, Pencil, Plus, Scale } from 'lucide-react';
import type { ExpenseClaim, ExpensePolicy, Workspace } from '@/types';
import { notify } from '@/lib/notify';
import { fmtMoney, fmtMoneyCompact } from '@/lib/format';
import { fmtDateTime, fmtMonth, fmtShortDate, nowISO, todayISO } from '@/lib/time';
import { downloadText, toCsv, uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, DataTable, Dialog, EmptyState, Field, Input, NumberInput, Panel, SimulatedBadge, StatusBadge, type Column } from '@/components/ui';
import { BarChartX, ChartCard, DonutChart } from '@/components/charts';
import { empName, PersonCell } from '@/components/domain/Common';
import { useScopedClaims } from './ClaimsReview';
import { claimTotals, EXPENSE_TYPE_META, EXPENSE_TYPES, KM_TOLERANCE, violationKind, VIOLATION_KIND_LABEL } from './policy';

/* ============================== Policies ============================== */
const POLICY_FIELDS: { key: keyof Omit<ExpensePolicy, 'grade'>; label: string; unit: string; step?: number }[] = [
  { key: 'daPerDay', label: 'Daily allowance', unit: '₹/day' },
  { key: 'ratePerKmBike', label: 'Two-wheeler rate', unit: '₹/km', step: 0.5 },
  { key: 'ratePerKmCar', label: 'Car rate', unit: '₹/km', step: 0.5 },
  { key: 'lodgingPerNight', label: 'Lodging cap', unit: '₹/night' },
  { key: 'clientMealCap', label: 'Client meal cap', unit: '₹' },
  { key: 'miscCap', label: 'Miscellaneous cap', unit: '₹' },
  { key: 'receiptAbove', label: 'Receipt required above', unit: '₹' },
];

export function PoliciesTab() {
  const ws = useWorkspace();
  const perms = usePerms();
  const canEdit = perms.has('exp.policy.manage');
  const [editing, setEditing] = useState<ExpensePolicy | 'new' | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    ws.employees.filter((e) => e.status === 'ACTIVE').forEach((e) => m.set(e.grade, (m.get(e.grade) ?? 0) + 1));
    return m;
  }, [ws.employees]);

  const columns: Column<ExpensePolicy>[] = [
    { key: 'grade', header: 'Grade', cell: (p) => <span className="font-semibold">{p.grade}</span> },
    { key: 'emps', header: 'Employees', align: 'right', sortValue: (p) => counts.get(p.grade) ?? 0, cell: (p) => counts.get(p.grade) ?? 0, hideBelow: 'sm' },
    ...POLICY_FIELDS.map<Column<ExpensePolicy>>((f) => ({
      key: f.key,
      header: f.label,
      align: 'right',
      sortValue: (p) => p[f.key],
      hideBelow: f.key === 'miscCap' || f.key === 'lodgingPerNight' ? 'md' : undefined,
      cell: (p) => (
        <span>
          ₹{p[f.key].toLocaleString('en-IN')}
          <span className="text-ink-4">{f.unit.replace('₹', '')}</span>
        </span>
      ),
    })),
    {
      key: 'edit',
      header: '',
      sortable: false,
      align: 'right',
      cell: (p) => (
        <Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEditing(p)} disabled={!canEdit} title={canEdit ? 'Edit policy' : 'Requires exp.policy.manage'}>
          Edit
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Callout tone="info" title="How the policy engine checks claims">
        Each line is checked against the claimant's grade: TA at the per-km rate for the travel mode, DA per working day, caps for lodging, client meals and miscellaneous, and a receipt above the threshold. Claimed kilometres are compared with the
        GPS-filtered distance of that day (tolerance {Math.round(KM_TOLERANCE.pct * 100)}% or {KM_TOLERANCE.absKm} km). Changes apply to new and edited claims; submitted claims keep the limits recorded at submission.
      </Callout>
      <Panel
        title="Expense policy by grade"
        description="Versioned configuration — every change is recorded in configuration history."
        actions={
          canEdit ? (
            <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
              Add grade
            </Button>
          ) : (
            <Badge tone="neutral">View only · requires exp.policy.manage</Badge>
          )
        }
      >
        <DataTable rows={ws.expensePolicies} columns={columns} rowKey={(p) => p.grade} />
      </Panel>
      {editing && <PolicyDialog ws={ws} policy={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PolicyDialog({ ws, policy, onClose }: { ws: Workspace; policy: ExpensePolicy | null; onClose: () => void }) {
  const last = ws.expensePolicies[ws.expensePolicies.length - 1];
  const [draft, setDraft] = useState<ExpensePolicy>(policy ?? { ...(last ?? { daPerDay: 500, ratePerKmBike: 4, ratePerKmCar: 9, lodgingPerNight: 2500, clientMealCap: 800, miscCap: 500, receiptAbove: 500 }), grade: `G${ws.expensePolicies.length + 1}` });
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!draft.grade.trim()) return setError('Grade code is required.');
    if (!policy && ws.expensePolicies.some((p) => p.grade === draft.grade.trim())) return setError('This grade already has a policy.');
    if (POLICY_FIELDS.some((f) => !(draft[f.key] >= 0))) return setError('All limits must be zero or more.');
    const ok = mutateWs(
      (d) => {
        const i = d.expensePolicies.findIndex((p) => p.grade === (policy?.grade ?? draft.grade));
        const next = { ...draft, grade: draft.grade.trim() };
        if (i >= 0) d.expensePolicies[i] = next;
        else d.expensePolicies.push(next);
      },
      {
        config: { area: 'POLICIES', summary: `Expense policy ${draft.grade} ${policy ? 'updated' : 'added'}` },
        audit: { module: 'Expenses', action: policy ? 'expense_policy.updated' : 'expense_policy.created', target: `Grade ${draft.grade}`, before: policy ?? undefined, after: draft },
      },
    );
    if (ok) {
      toast.success(`Grade ${draft.grade} policy saved`, 'Recorded as a new configuration version');
      onClose();
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={policy ? `Edit grade ${policy.grade} policy` : 'Add grade policy'}
      icon={Scale}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save policy
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Grade" required>
          <Input value={draft.grade} disabled={Boolean(policy)} onChange={(e) => setDraft({ ...draft, grade: e.target.value.toUpperCase() })} />
        </Field>
        {POLICY_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            <NumberInput value={draft[f.key]} min={0} step={f.step} unit={f.unit} onChange={(v) => setDraft({ ...draft, [f.key]: v ?? 0 })} />
          </Field>
        ))}
        {error && (
          <Callout tone="danger" className="sm:col-span-2">
            {error}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}

/* ============================== Payroll export ============================== */
export function PayrollTab() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const claims = useScopedClaims(ws);
  const canExport = perms.has('exp.claim.export');
  const ready = claims.filter((c) => c.status === 'APPROVED' && !c.exportedAt);
  const exported = claims.filter((c) => c.status === 'APPROVED' && c.exportedAt);
  const [selReady, setSelReady] = useState<string[]>([]);
  const [selExported, setSelExported] = useState<string[]>([]);
  const jobs = ws.exports.filter((j) => /payroll|claims/i.test(j.reportName));

  const payrollRows = (list: ExpenseClaim[]) =>
    list.map((c) => {
      const e = ws.employees.find((x) => x.id === c.employeeId);
      const t = claimTotals(c);
      return { employeeCode: e?.employeeCode ?? '', employee: e?.fullName ?? '', grade: e?.grade ?? '', claimNo: c.claimNo, periodFrom: c.periodFrom, periodTo: c.periodTo, ...Object.fromEntries(EXPENSE_TYPES.map((k) => [k, t.byType[k]])), total: c.total, payrollMonth: todayISO().slice(0, 7) };
    });

  const doExport = async (format: 'CSV' | 'XLSX') => {
    const list = ready.filter((c) => selReady.includes(c.id));
    if (!list.length) return;
    if (!(await confirm({ title: `Export ${list.length} claim(s) to payroll (${format})?`, message: `Total ${fmtMoney(list.reduce((s, c) => s + c.total, 0))}. Claims are marked as exported and move to “Exported, awaiting payment”.`, confirmLabel: 'Export' }))) return;
    if (format === 'CSV') downloadText(`payroll-claims-${todayISO()}.csv`, toCsv(payrollRows(list)), 'text/csv');
    const ok = mutateWs(
      (d) => {
        const at = nowISO();
        for (const c of d.claims) {
          if (!list.some((x) => x.id === c.id)) continue;
          c.exportedAt = at;
          c.history.push({ at, actor: me.fullName, text: `Included in payroll export (${format})` });
        }
        d.exports.unshift({ id: uid('exp'), reportName: `Payroll export · ${list.length} claims`, format, requestedBy: me.fullName, at, status: 'READY', rows: list.length, sizeKb: Math.max(2, Math.round(list.length * (format === 'XLSX' ? 1.8 : 0.4))) });
      },
      { audit: { module: 'Expenses', action: 'expense.payroll_exported', target: `${list.length} claim(s) · ${format}`, after: { claims: list.map((c) => c.claimNo) } } },
    );
    if (ok) {
      setSelReady([]);
      toast.success(`${list.length} claim(s) exported`, format === 'CSV' ? 'CSV downloaded to your device' : 'XLSX generation is simulated in this demo — no file is produced');
    }
  };

  const markPaid = async () => {
    const list = exported.filter((c) => selExported.includes(c.id));
    if (!list.length) return;
    if (!(await confirm({ title: `Mark ${list.length} claim(s) as paid?`, message: 'Record that payroll has paid these claims. Employees are notified.', confirmLabel: 'Mark paid' }))) return;
    const ok = mutateWs(
      (d) => {
        const at = nowISO();
        for (const c of d.claims) {
          if (!list.some((x) => x.id === c.id)) continue;
          c.status = 'PAID';
          c.paidAt = at;
          c.history.push({ at, actor: me.fullName, text: 'Marked paid (payroll)' });
          notify(d as Workspace, [c.employeeId], { title: 'Expense claim paid', body: `${c.claimNo} · ${fmtMoney(c.total)} credited with payroll`, eventKey: 'expense.decided', module: 'Expenses', link: 'expenses', at });
        }
      },
      { audit: { module: 'Expenses', action: 'expense.marked_paid', target: `${list.length} claim(s)`, after: { claims: list.map((c) => c.claimNo) } } },
    );
    if (ok) {
      setSelExported([]);
      toast.success(`${list.length} claim(s) marked paid`, 'Payment itself happens in your payroll system (simulated link)');
    }
  };

  const cols = (withExport: boolean): Column<ExpenseClaim>[] => [
    { key: 'claimNo', header: 'Claim', cell: (c) => <span className="font-mono text-xs">{c.claimNo}</span> },
    { key: 'employee', header: 'Employee', sortValue: (c) => empName(ws, c.employeeId), cell: (c) => <PersonCell name={empName(ws, c.employeeId)} sub={ws.employees.find((e) => e.id === c.employeeId)?.employeeCode} /> },
    { key: 'period', header: 'Period', hideBelow: 'md', sortValue: (c) => c.periodFrom, cell: (c) => `${fmtShortDate(c.periodFrom)} – ${fmtShortDate(c.periodTo)}` },
    { key: 'total', header: 'Amount', align: 'right', sortValue: (c) => c.total, cell: (c) => <span className="font-medium">{fmtMoney(c.total)}</span> },
    ...(withExport ? [{ key: 'exportedAt', header: 'Exported', sortValue: (c: ExpenseClaim) => c.exportedAt ?? '', cell: (c: ExpenseClaim) => <span className="text-xs text-ink-3">{fmtDateTime(c.exportedAt)}</span> }] : []),
  ];

  return (
    <div className="space-y-4">
      {!canExport && <Callout tone="neutral">You can view payroll status. Exporting and marking claims paid requires “exp.claim.export”.</Callout>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel
          title="Ready for payroll"
          description={`${ready.length} approved claim(s) · ${fmtMoney(ready.reduce((s, c) => s + c.total, 0))}`}
          actions={
            canExport ? (
              <>
                <Button size="sm" icon={Download} disabled={!selReady.length} onClick={() => void doExport('CSV')}>
                  Export CSV
                </Button>
                <Button size="sm" icon={FileSpreadsheet} disabled={!selReady.length} onClick={() => void doExport('XLSX')}>
                  Export XLSX
                </Button>
                <SimulatedBadge label="XLSX simulated" />
              </>
            ) : undefined
          }
        >
          <DataTable rows={ready} columns={cols(false)} rowKey={(c) => c.id} selectable={canExport} selected={selReady} onSelectedChange={setSelReady} pageSize={10} emptyTitle="No approved claims waiting for export" />
        </Panel>
        <Panel
          title="Exported, awaiting payment"
          description={`${exported.length} claim(s) · ${fmtMoney(exported.reduce((s, c) => s + c.total, 0))}`}
          actions={
            canExport ? (
              <Button size="sm" variant="primary" icon={Banknote} disabled={!selExported.length} onClick={() => void markPaid()}>
                Mark paid
              </Button>
            ) : undefined
          }
        >
          <DataTable rows={exported} columns={cols(true)} rowKey={(c) => c.id} selectable={canExport} selected={selExported} onSelectedChange={setSelExported} pageSize={10} emptyTitle="Nothing exported is awaiting payment" />
        </Panel>
      </div>
      <Panel title="Export jobs" description="Files produced from expense data (CSV downloads are real; XLSX / PDF generation is simulated).">
        <DataTable
          rows={jobs}
          rowKey={(j) => j.id}
          pageSize={8}
          empty={<EmptyState icon={FileSpreadsheet} title="No exports yet" compact />}
          columns={[
            { key: 'reportName', header: 'Export' },
            { key: 'format', header: 'Format', cell: (j) => <Badge tone="neutral">{j.format}</Badge> },
            { key: 'rows', header: 'Rows', align: 'right' },
            { key: 'requestedBy', header: 'By', hideBelow: 'md' },
            { key: 'at', header: 'When', sortValue: (j) => j.at, cell: (j) => <span className="text-xs text-ink-3">{fmtDateTime(j.at)}</span> },
            { key: 'status', header: 'Status', cell: (j) => <StatusBadge status={j.status} /> },
          ]}
          initialSort={{ key: 'at', dir: 'desc' }}
        />
      </Panel>
    </div>
  );
}

/* ============================== Analytics ============================== */
export function ExpenseAnalyticsTab() {
  const ws = useWorkspace();
  const claims = useScopedClaims(ws).filter((c) => c.status !== 'DRAFT');
  const items = claims.flatMap((c) => c.items.map((i) => ({ ...i, employeeId: c.employeeId, status: c.status })));
  const months = Array.from(new Set(items.map((i) => i.date.slice(0, 7)))).sort();
  const byMonth = months.map((m) => {
    const row: Record<string, string | number> = { month: m };
    for (const t of EXPENSE_TYPES) row[t] = items.filter((i) => i.date.startsWith(m) && i.type === t).reduce((s, i) => s + i.amount, 0);
    return row;
  });
  const curMonth = months[months.length - 1] ?? todayISO().slice(0, 7);
  const typeTotals = EXPENSE_TYPES.map((t) => ({ key: t, label: EXPENSE_TYPE_META[t].short, value: items.filter((i) => i.type === t && i.date.startsWith(curMonth)).reduce((s, i) => s + i.amount, 0), color: EXPENSE_TYPE_META[t].color }));
  const flagged = items.filter((i) => i.violation);
  const kinds = (['KM', 'CAP', 'RECEIPT', 'RATE'] as const).map((k) => ({ kind: VIOLATION_KIND_LABEL[k], count: flagged.filter((i) => violationKind(i.violationNote) === k).length, amount: flagged.filter((i) => violationKind(i.violationNote) === k).reduce((s, i) => s + i.amount, 0) }));
  const byEmp = new Map<string, { count: number; amount: number; total: number; claimedKm: number; gpsKm: number }>();
  for (const i of items) {
    const r = byEmp.get(i.employeeId) ?? { count: 0, amount: 0, total: 0, claimedKm: 0, gpsKm: 0 };
    r.total += i.amount;
    r.claimedKm += i.claimedKm ?? 0;
    r.gpsKm += i.gpsKm ?? 0;
    if (i.violation) {
      r.count++;
      r.amount += i.amount;
    }
    byEmp.set(i.employeeId, r);
  }
  const top = [...byEmp.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.count - a.count || b.amount - a.amount).slice(0, 8);
  const total = items.reduce((s, i) => s + i.amount, 0);

  if (!items.length) return <EmptyState icon={Banknote} title="No submitted claims yet" description="Analytics appear once employees submit expense claims." />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard
          title="Spend by month and type"
          description={`Submitted, approved and paid claims · ${fmtMoney(total)} total`}
          table={{ columns: ['Month', ...EXPENSE_TYPES.map((t) => EXPENSE_TYPE_META[t].short)], rows: byMonth.map((r) => [fmtMonth(String(r.month)), ...EXPENSE_TYPES.map((t) => Number(r[t]))]) }}
        >
          <BarChartX data={byMonth} xKey="month" xFormat={(m) => fmtMonth(m)} stacked series={EXPENSE_TYPES.map((t) => ({ key: t, label: EXPENSE_TYPE_META[t].short, color: EXPENSE_TYPE_META[t].color }))} yFormat={(v) => fmtMoneyCompact(v)} height={240} barSize={56} />
        </ChartCard>
        <ChartCard title={`Spend mix · ${fmtMonth(curMonth)}`} description="Share of claimed amount by expense type" table={{ columns: ['Type', 'Amount'], rows: typeTotals.map((t) => [t.label, t.value]) }}>
          <DonutChart data={typeTotals} centerLabel="this month" centerValue={fmtMoneyCompact(typeTotals.reduce((s, t) => s + t.value, 0))} format={(v) => fmtMoney(v)} />
        </ChartCard>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard title="Policy violations by kind" description={`${flagged.length} flagged line(s) · ${fmtMoney(flagged.reduce((s, i) => s + i.amount, 0))}`} table={{ columns: ['Kind', 'Lines', 'Amount'], rows: kinds.map((k) => [k.kind, k.count, k.amount]) }}>
          <BarChartX data={kinds} xKey="kind" horizontal series={[{ key: 'count', label: 'Flagged lines', color: '#ec4647' }]} height={200} />
        </ChartCard>
        <Panel title="Top flagged employees" description="Ranked by number of flagged lines; km compares claimed with GPS-filtered distance.">
          <DataTable
            rows={top}
            rowKey={(r) => r.id}
            pageSize={8}
            columns={[
              { key: 'emp', header: 'Employee', sortValue: (r) => empName(ws, r.id), cell: (r) => <PersonCell name={empName(ws, r.id)} sub={ws.employees.find((e) => e.id === r.id)?.designation} /> },
              { key: 'count', header: 'Flags', align: 'right', cell: (r) => (r.count ? <Badge tone="red">{r.count}</Badge> : '0') },
              { key: 'amount', header: 'Flagged', align: 'right', sortValue: (r) => r.amount, cell: (r) => fmtMoney(r.amount) },
              { key: 'km', header: 'Km claimed / GPS', align: 'right', hideBelow: 'sm', sortValue: (r) => r.claimedKm - r.gpsKm, cell: (r) => <span className={r.claimedKm - r.gpsKm > Math.max(2, r.gpsKm * 0.1) ? 'font-medium text-red-700' : undefined}>{Math.round(r.claimedKm)} / {Math.round(r.gpsKm)}</span> },
              { key: 'total', header: 'Total claimed', align: 'right', hideBelow: 'md', sortValue: (r) => r.total, cell: (r) => fmtMoney(r.total) },
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}

