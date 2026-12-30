import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarClock, CheckCircle2, ClipboardCheck, Clock, MapPinPlus, Timer, TrendingUp, XCircle } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { Visit, Workspace } from '@/types';
import { isProductive } from '@/lib/kpi';
import { resolvePolicy } from '@/lib/policy';
import { addDays, fmtShortDate, fmtWeekday, startOfMonth, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, DataTable, Dialog, EmptyState, Field, FilterBar, Input, PageHeader, Panel, Segmented, Select, StatCard, StatusBadge, Tabs, Textarea } from '@/components/ui';
import { custName } from '@/components/domain/Common';
import { CLASS_TONE, pendingApprovalFor } from '@/features/field/helpers';
import { requestUnplannedVisit } from '@/features/field/ops';
import { plannableCustomers } from '@/features/field/CustomerPicker';
import { VisitsTable } from '@/features/field/VisitsTable';
import { VisitDetailDrawer } from '@/features/field/VisitDetail';
import { MissedReasonDialog, type MissedTarget } from '@/features/field/MissedReasonDialog';

type TabKey = 'history' | 'followups' | 'missed' | 'requests';

interface NeedsReason {
  key: string;
  date: string;
  customerId: string;
  target: MissedTarget;
  source: string;
}

export default function MyVisitsPage() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const tab = (params.get('tab') as TabKey) ?? 'history';
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const today = todayISO();
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const [status, setStatus] = useState('');
  const [missTarget, setMissTarget] = useState<MissedTarget | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);

  const mine = useMemo(() => ws.visits.filter((v) => v.employeeId === me.id), [ws.visits, me.id]);
  const from = addDays(today, range === '7d' ? -6 : range === '30d' ? -29 : -89);
  const history = mine.filter((v) => v.date >= from && v.date <= addDays(today, 14) && (!status || v.status === status));
  const month = mine.filter((v) => v.date >= startOfMonth(today) && v.date <= today);
  const completed = month.filter((v) => v.status === 'COMPLETED');
  const productive = completed.filter(isProductive).length;
  const avg = completed.length ? Math.round(completed.reduce((s, v) => s + (v.durationMin ?? 0), 0) / completed.length) : 0;

  const followUps = mine.filter((v) => v.followUp && v.followUp.date >= addDays(today, -14)).sort((a, b) => a.followUp!.date.localeCompare(b.followUp!.date));
  const needsReason: NeedsReason[] = useMemo(() => {
    const out: NeedsReason[] = [];
    for (const p of ws.beatPlans) {
      if (p.employeeId !== me.id || p.isTemplate || !['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(p.status)) continue;
      for (const s of p.stops) {
        if (s.date >= today || s.date < addDays(today, -14)) continue;
        const v = s.visitId ? ws.visits.find((x) => x.id === s.visitId) : undefined;
        if (s.status === 'PLANNED' || (s.status === 'MISSED' && !v?.missedReason)) out.push({ key: s.id, date: s.date, customerId: s.customerId, target: { planId: p.id, stopId: s.id, customerId: s.customerId, label: p.code }, source: `${p.code} · stop ${s.sequence}` });
      }
    }
    for (const v of mine) if (v.status === 'MISSED' && !v.missedReason && !v.stopId) out.push({ key: v.id, date: v.date, customerId: v.customerId, target: { visitId: v.id, customerId: v.customerId, label: v.code }, source: v.planned ? 'Planned' : 'Unplanned' });
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [ws.beatPlans, ws.visits, mine, me.id, today]);
  const requests = mine.filter((v) => !v.planned).sort((a, b) => b.date.localeCompare(a.date));

  const pol = resolvePolicy(ws, me.id).effective.visit;
  const canUnplanned = perms.has('visit.unplanned.create') && pol.allowUnplanned;
  const unplannedTitle = !perms.has('visit.unplanned.create') ? 'Requires visit.unplanned.create' : !pol.allowUnplanned ? 'Your visit policy does not allow unplanned visits' : undefined;

  const followColumns: Column<Visit>[] = [
    { key: 'due', header: 'Follow-up', sortValue: (v) => v.followUp!.date, cell: (v) => <span className={v.followUp!.date < today ? 'font-medium text-red-600' : v.followUp!.date === today ? 'font-medium text-amber-700' : 'text-ink-2'}>{fmtWeekday(v.followUp!.date)}</span> },
    { key: 'cust', header: term.customer, sortValue: (v) => custName(ws, v.customerId), cell: (v) => <span className="font-medium">{custName(ws, v.customerId)}</span> },
    { key: 'note', header: 'Note', sortable: false, cell: (v) => <span className="text-ink-2">{v.followUp!.note}</span>, hideBelow: 'sm' },
    { key: 'from', header: `From ${term.visit.toLowerCase()}`, sortValue: (v) => v.date, cell: (v) => <span className="text-xs text-ink-3">{v.code} · {fmtShortDate(v.date)}</span>, hideBelow: 'md' },
    { key: 'state', header: '', sortable: false, cell: (v) => (v.followUp!.date < today ? <Badge tone="red">overdue</Badge> : v.followUp!.date === today ? <Badge tone="amber">today</Badge> : <Badge tone="neutral">upcoming</Badge>) },
  ];
  const reasonColumns: Column<NeedsReason>[] = [
    { key: 'date', header: 'Date', sortValue: (r) => r.date, cell: (r) => <span className="text-ink-2">{fmtWeekday(r.date)}</span> },
    {
      key: 'cust',
      header: term.customer,
      sortValue: (r) => custName(ws, r.customerId),
      cell: (r) => {
        const c = ws.customers.find((x) => x.id === r.customerId);
        return (
          <span className="flex items-center gap-1.5 font-medium">
            {c?.name} {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
          </span>
        );
      },
    },
    { key: 'src', header: 'Source', sortable: false, cell: (r) => <span className="text-xs text-ink-3">{r.source}</span>, hideBelow: 'sm' },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (r) => (
        <Button size="xs" icon={XCircle} onClick={() => setMissTarget(r.target)}>
          Add reason
        </Button>
      ),
    },
  ];
  const requestColumns: Column<Visit>[] = [
    { key: 'date', header: 'Date', sortValue: (v) => v.date, cell: (v) => <span className="text-ink-2">{fmtShortDate(v.date)}</span> },
    { key: 'cust', header: term.customer, sortValue: (v) => custName(ws, v.customerId), cell: (v) => <span className="font-medium">{custName(ws, v.customerId)}</span> },
    { key: 'purpose', header: 'Purpose', sortable: false, cell: (v) => <span className="text-ink-2">{v.notes ?? '—'}</span>, hideBelow: 'sm' },
    {
      key: 'approval',
      header: 'Approval',
      sortable: false,
      cell: (v) => {
        const req = pendingApprovalFor(ws, 'UNPLANNED_VISIT', v.id) ?? ws.approvals.find((a) => a.type === 'UNPLANNED_VISIT' && a.refId === v.id);
        return req ? <StatusBadge status={req.status} /> : <span className="text-xs text-ink-3">not required</span>;
      },
    },
    { key: 'status', header: 'Visit', sortValue: (v) => v.status, cell: (v) => <StatusBadge status={v.status} />, hideBelow: 'sm' },
  ];

  return (
    <>
      <PageHeader
        icon={ClipboardCheck}
        title={`My ${term.visits.toLowerCase()}`}
        description={`Your ${term.visit.toLowerCase()} history with check-in verification, follow-ups due and missed ${term.visits.toLowerCase()} that need a reason.`}
        actions={
          <Button variant="primary" icon={MapPinPlus} onClick={() => setRequestOpen(true)} disabled={!canUnplanned} title={unplannedTitle}>
            Unplanned {term.visit.toLowerCase()}
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Completed this month" value={completed.length} icon={CheckCircle2} />
        <StatCard label="Productive" value={`${completed.length ? Math.round((productive / completed.length) * 100) : 0}%`} icon={TrendingUp} hint={`${productive} with order / positive outcome`} />
        <StatCard label="Avg. duration" value={`${avg}m`} icon={Timer} />
        <StatCard label="Follow-ups due" value={followUps.filter((v) => v.followUp!.date <= today).length} icon={CalendarClock} onClick={() => setParam('tab', 'followups')} />
        <StatCard label="Need a missed reason" value={needsReason.length} icon={XCircle} onClick={() => setParam('tab', 'missed')} />
      </div>

      {needsReason.length > 0 && tab !== 'missed' && (
        <Callout
          tone="warning"
          className="mb-4"
          title={`${needsReason.length} planned ${term.visits.toLowerCase()} have no outcome`}
          action={
            <Button size="sm" onClick={() => setParam('tab', 'missed')}>
              Review
            </Button>
          }
        >
          Record why they were missed so your plan adherence is reported correctly.
        </Callout>
      )}

      <Panel>
        <div className="border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParam('tab', k === 'history' ? null : k)}
            items={[
              { key: 'history', label: 'History' },
              { key: 'followups', label: 'Follow-ups', count: followUps.length },
              { key: 'missed', label: 'Missed — needs reason', count: needsReason.length },
              { key: 'requests', label: `Unplanned requests`, icon: Clock, count: requests.length },
            ]}
          />
        </div>
        {tab === 'history' && (
          <>
            <FilterBar className="border-b border-line px-4 py-3">
              <Segmented ariaLabel="Period" size="sm" value={range} onChange={setRange} options={[{ key: '7d', label: '7 days' }, { key: '30d', label: '30 days' }, { key: '90d', label: '90 days' }]} />
              <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'CANCELLED'].map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase() }))} className="w-36" />
            </FilterBar>
            <VisitsTable ws={ws} rows={history} onOpen={(v) => setParam('id', v.id)} showEmployee={false} emptyTitle={`No ${term.visits.toLowerCase()} in this period`} />
          </>
        )}
        {tab === 'followups' && <DataTable rows={followUps} columns={followColumns} rowKey={(v) => v.id} onRowClick={(v) => setParam('id', v.id)} initialSort={{ key: 'due', dir: 'asc' }} emptyTitle="No follow-ups" />}
        {tab === 'missed' && (needsReason.length === 0 ? <EmptyState icon={CheckCircle2} title="All caught up" description="Every past planned stop has a visit or a missed reason." /> : <DataTable rows={needsReason} columns={reasonColumns} rowKey={(r) => r.key} initialSort={{ key: 'date', dir: 'desc' }} />)}
        {tab === 'requests' && <DataTable rows={requests} columns={requestColumns} rowKey={(v) => v.id} onRowClick={(v) => setParam('id', v.id)} initialSort={{ key: 'date', dir: 'desc' }} emptyTitle="No unplanned visits" />}
      </Panel>

      <VisitDetailDrawer visitId={openId} onClose={() => setParam('id', null)} portal="EMPLOYEE" />
      <MissedReasonDialog ws={ws} target={missTarget} onClose={() => setMissTarget(null)} />
      <UnplannedDialog ws={ws} open={requestOpen} onClose={() => setRequestOpen(false)} onDone={() => setParam('tab', 'requests')} needsApproval={pol.unplannedNeedsApproval} />
    </>
  );
}

function UnplannedDialog({ ws, open, onClose, onDone, needsApproval }: { ws: Workspace; open: boolean; onClose: () => void; onDone: () => void; needsApproval: boolean }) {
  const me = useMe();
  const term = useTerm();
  const [cust, setCust] = useState('');
  const [date, setDate] = useState(todayISO());
  const [purpose, setPurpose] = useState('');
  const custs = useMemo(() => plannableCustomers(ws, me.id).sort((a, b) => a.name.localeCompare(b.name)), [ws, me.id]);
  const save = () => {
    let approval = false;
    const ok = mutateWs(
      (d) => {
        approval = requestUnplannedVisit(d as Workspace, { id: me.id, name: me.fullName }, { employeeId: me.id, customerId: cust, date, purpose }).needsApproval;
      },
      { audit: { module: 'Visits', action: 'visit.unplanned_requested', target: custName(ws, cust), after: { date, purpose, needsApproval } } },
    );
    if (ok) {
      toast.success(approval ? 'Request sent for approval' : `Unplanned ${term.visit.toLowerCase()} scheduled`, approval ? `Your approver is notified; the ${term.visit.toLowerCase()} is flagged until approved.` : 'You can check in from the mobile app.');
      setCust('');
      setPurpose('');
      onDone();
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={MapPinPlus}
      title={`Unplanned ${term.visit.toLowerCase()}`}
      description={needsApproval ? 'Your policy requires approval for visits outside your plan.' : 'Your policy allows unplanned visits without approval.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!cust || !purpose.trim()}>
            {needsApproval ? 'Request approval' : 'Schedule'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={term.customer} required className="sm:col-span-2">
          <Select value={cust} onChange={setCust} options={custs.map((c) => ({ value: c.id, label: `${c.name} · ${c.category} · ${c.city}` }))} placeholder="Select…" />
        </Field>
        <Field label="Date" required>
          <Input type="date" value={date} min={todayISO()} max={addDays(todayISO(), 7)} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Approver">
          <div className="flex h-9 items-center text-[13px] text-ink-2">{needsApproval ? 'Routed by the approval engine' : '—'}</div>
        </Field>
        <Field label="Purpose" required className="sm:col-span-2">
          <Textarea rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Urgent stock replacement request from owner" />
        </Field>
        <div className="text-xs text-ink-3 sm:col-span-2">Check-in, photos and the visit form are captured in the mobile app.</div>
      </div>
    </Dialog>
  );
}
