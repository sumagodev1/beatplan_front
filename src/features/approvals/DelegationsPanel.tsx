import { useMemo, useState } from 'react';
import { CalendarRange, Plus, UserRoundCheck } from 'lucide-react';
import type { ApprovalRequestType, Delegation, Workspace } from '@/types';
import { REQUEST_TYPES, currentStep } from '@/lib/approvals';
import { notify } from '@/lib/notify';
import { userPermissions } from '@/lib/rbac';
import { addDays, fmtShortDate, nowISO, todayISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms } from '@/hooks';
import { Badge, Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, Input, MultiSelect, Panel, Radio, Select, Textarea, type Column } from '@/components/ui';
import { empName, PersonCell } from '@/components/domain/Common';

type DelegationState = 'ACTIVE' | 'SCHEDULED' | 'ENDED';

function stateOf(d: Delegation): DelegationState {
  const today = todayISO();
  if (!d.active || d.endsOn < today) return 'ENDED';
  if (d.startsOn > today) return 'SCHEDULED';
  return 'ACTIVE';
}

/** Approval delegation: an approver hands their approvals to a colleague for a date range. */
export function DelegationsPanel({ ws, meId, manageAll }: { ws: Workspace; meId: string; manageAll: boolean }) {
  const perms = usePerms();
  const [open, setOpen] = useState(false);
  const canCreate = perms.any('approval.delegation.manage', 'approval.request.act');
  const rows = useMemo(
    () => (manageAll ? ws.delegations : ws.delegations.filter((d) => d.fromUserId === meId || d.toUserId === meId)).slice().sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1)),
    [ws.delegations, manageAll, meId],
  );

  const end = async (d: Delegation) => {
    if (!(await confirm({ title: 'End this delegation?', message: `${empName(ws, d.toUserId)} will stop receiving new approvals on behalf of ${empName(ws, d.fromUserId)}. Requests already routed stay with the delegate.`, confirmLabel: 'End delegation' }))) return;
    const ok = mutateWs(
      (w) => {
        const x = w.delegations.find((y) => y.id === d.id);
        if (x) {
          x.active = false;
          if (x.endsOn > todayISO()) x.endsOn = todayISO();
        }
      },
      { audit: { module: 'Approvals', action: 'delegation.ended', target: `${empName(ws, d.fromUserId)} → ${empName(ws, d.toUserId)}` } },
    );
    if (ok) toast.success('Delegation ended');
  };

  const columns: Column<Delegation>[] = [
    { key: 'from', header: 'Delegated by', cell: (d) => <PersonCell name={empName(ws, d.fromUserId)} sub={ws.employees.find((e) => e.id === d.fromUserId)?.designation} />, sortValue: (d) => empName(ws, d.fromUserId) },
    { key: 'to', header: 'Delegate', cell: (d) => <PersonCell name={empName(ws, d.toUserId)} sub={ws.employees.find((e) => e.id === d.toUserId)?.designation} />, sortValue: (d) => empName(ws, d.toUserId) },
    { key: 'period', header: 'Period', cell: (d) => `${fmtShortDate(d.startsOn)} – ${fmtShortDate(d.endsOn)}`, sortValue: (d) => d.startsOn },
    { key: 'types', header: 'Request types', sortable: false, cell: (d) => (d.types === 'ALL' ? 'All types' : d.types.map((t) => REQUEST_TYPES[t].label).join(', ')), hideBelow: 'md' },
    { key: 'reason', header: 'Reason', sortable: false, cell: (d) => <span className="text-ink-2">{d.reason}</span>, hideBelow: 'lg' },
    {
      key: 'state',
      header: 'Status',
      sortValue: (d) => stateOf(d),
      cell: (d) => {
        const s = stateOf(d);
        return <Badge tone={s === 'ACTIVE' ? 'green' : s === 'SCHEDULED' ? 'sky' : 'neutral'} dot>{s === 'ACTIVE' ? 'Active now' : s === 'SCHEDULED' ? 'Scheduled' : 'Ended'}</Badge>;
      },
    },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (d) =>
        stateOf(d) !== 'ENDED' && (d.fromUserId === meId || manageAll) ? (
          <Button size="xs" variant="ghost" onClick={() => void end(d)}>
            End
          </Button>
        ) : null,
    },
  ];

  return (
    <Panel
      title="Approval delegations"
      description="While a delegation is active, new approvals for the delegator are routed to the delegate (shown on the route as “delegate of …”)."
      actions={
        canCreate ? (
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setOpen(true)}>
            New delegation
          </Button>
        ) : undefined
      }
    >
      <DataTable rows={rows} columns={columns} rowKey={(d) => d.id} empty={<EmptyState icon={UserRoundCheck} title="No delegations" description="Delegate your approvals before going on leave so requests do not wait for you." compact />} />
      {open && <NewDelegationDialog ws={ws} meId={meId} manageAll={manageAll} onClose={() => setOpen(false)} />}
    </Panel>
  );
}

function NewDelegationDialog({ ws, meId, manageAll, onClose }: { ws: Workspace; meId: string; manageAll: boolean; onClose: () => void }) {
  const [fromId, setFromId] = useState(meId);
  const [toId, setToId] = useState('');
  const [startsOn, setStartsOn] = useState(todayISO());
  const [endsOn, setEndsOn] = useState(addDays(todayISO(), 3));
  const [allTypes, setAllTypes] = useState(true);
  const [types, setTypes] = useState<ApprovalRequestType[]>([]);
  const [reason, setReason] = useState('');
  const [reroute, setReroute] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const approvers = useMemo(
    () => ws.employees.filter((e) => e.status === 'ACTIVE' && e.id !== fromId && (userPermissions(ws, e.id).has('approval.request.act') || e.roleIds.includes('role_org_admin'))),
    [ws, fromId],
  );
  const fromOptions = manageAll ? ws.employees.filter((e) => e.status === 'ACTIVE') : ws.employees.filter((e) => e.id === meId);
  const pendingMine = ws.approvals.filter((r) => {
    const s = currentStep(r);
    return s && s.approverIds.includes(fromId) && !s.decisions.some((d) => d.userId === fromId) && (allTypes || types.includes(r.type));
  });
  const startsToday = startsOn <= todayISO();

  const save = () => {
    if (!toId) return setError('Choose a delegate.');
    if (endsOn < startsOn) return setError('The end date must be on or after the start date.');
    if (!allTypes && types.length === 0) return setError('Pick at least one request type.');
    if (reason.trim().length < 3) return setError('Add a short reason (shown to requesters on the route).');
    const chained = ws.delegations.find((d) => d.active && d.fromUserId === toId && d.endsOn >= startsOn && d.startsOn <= endsOn);
    if (chained) return setError(`${empName(ws, toId)} has delegated their own approvals in this period — choose someone else.`);
    setError(null);
    let moved = 0;
    const ok = mutateWs(
      (w) => {
        const dlg: Delegation = { id: uid('dlg'), fromUserId: fromId, toUserId: toId, startsOn, endsOn, types: allTypes ? 'ALL' : types, reason: reason.trim(), active: true };
        w.delegations.unshift(dlg);
        if (reroute && startsToday) {
          for (const r of w.approvals) {
            const s = currentStep(r);
            if (!s || !s.approverIds.includes(fromId) || s.decisions.some((d) => d.userId === fromId)) continue;
            if (!allTypes && !types.includes(r.type)) continue;
            if (r.requesterId === toId) continue;
            s.approverIds = Array.from(new Set(s.approverIds.map((id) => (id === fromId ? toId : id))));
            s.delegations = [...(s.delegations ?? []), { fromUserId: fromId, toUserId: toId }];
            r.history.push({ at: nowISO(), actor: 'Delegation', text: `Re-routed from ${empName(ws, fromId)} to delegate ${empName(ws, toId)}` });
            moved++;
          }
        }
        notify(w as Workspace, [toId], {
          title: 'Approvals delegated to you',
          body: `${empName(ws, fromId)} delegated ${allTypes ? 'all' : types.length} approval type(s) to you from ${fmtShortDate(startsOn)} to ${fmtShortDate(endsOn)}.`,
          eventKey: 'approval.delegated',
          module: 'Approvals',
          link: 'approvals',
        });
      },
      { audit: { module: 'Approvals', action: 'delegation.created', target: `${empName(ws, fromId)} → ${empName(ws, toId)}`, after: { startsOn, endsOn, types: allTypes ? 'ALL' : types }, reason: reason.trim() } },
    );
    if (ok) {
      toast.success('Delegation created', moved ? `${moved} pending request(s) re-routed to ${empName(ws, toId)}` : `Applies to new requests from ${fmtShortDate(startsOn)}`);
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Delegate approvals"
      description="Route approvals to a colleague for a period — e.g. while on leave."
      icon={CalendarRange}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Create delegation
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {manageAll && (
          <Field label="Delegated by" className="sm:col-span-2">
            <Select value={fromId} onChange={(v) => setFromId(v)} options={fromOptions.map((e) => ({ value: e.id, label: `${e.fullName} — ${e.designation}` }))} />
          </Field>
        )}
        <Field label="Delegate to" required className="sm:col-span-2" hint="Only active users whose roles can act on approvals are listed.">
          <Select value={toId} onChange={setToId} placeholder="Choose a colleague…" options={approvers.map((e) => ({ value: e.id, label: `${e.fullName} — ${e.designation}` }))} />
        </Field>
        <Field label="From" required>
          <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </Field>
        <Field label="To" required>
          <Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <div className="mb-1.5 text-[13px] font-medium text-ink-2">Request types</div>
          <div className="flex flex-wrap gap-4">
            <Radio name="dlg-types" checked={allTypes} onChange={() => setAllTypes(true)} label="All request types" />
            <Radio name="dlg-types" checked={!allTypes} onChange={() => setAllTypes(false)} label="Selected types" />
          </div>
          {!allTypes && (
            <MultiSelect
              className="mt-2"
              value={types}
              onChange={(v) => setTypes(v as ApprovalRequestType[])}
              options={(Object.keys(REQUEST_TYPES) as ApprovalRequestType[]).map((k) => ({ value: k, label: REQUEST_TYPES[k].label }))}
            />
          )}
        </div>
        <Field label="Reason" required className="sm:col-span-2">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. On approved leave" />
        </Field>
        <div className="sm:col-span-2">
          <Checkbox
            checked={reroute && startsToday}
            disabled={!startsToday}
            onChange={setReroute}
            label={`Also re-route ${pendingMine.length} request(s) currently waiting on ${fromId === meId ? 'me' : empName(ws, fromId)}`}
            description={startsToday ? 'Without this, only requests raised after now go to the delegate.' : 'Available when the delegation starts today.'}
          />
        </div>
        {error && (
          <Callout tone="danger" className="sm:col-span-2">
            {error}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
