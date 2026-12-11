import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CheckCheck, Clock3, Inbox, ListChecks, Send, ShieldAlert, Timer, UserRoundCheck } from 'lucide-react';
import type { ApprovalRequest, ApprovalRequestType, Workspace } from '@/types';
import { canAct, currentStep, decide, isStepOverdue, pendingFor, REQUEST_TYPES, runSlaCheck } from '@/lib/approvals';
import { addDays, fmtShortDate, relativeTime, todayISO } from '@/lib/time';
import { fmtMoney } from '@/lib/format';
import { DynIcon } from '@/lib/icons';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useWorkspace } from '@/hooks';
import { Badge, Button, Drawer, EmptyState, FilterBar, Input, PageHeader, Panel, SearchInput, Select, SimulatedBadge, StatCard, StatusBadge, Tabs, type TabItem } from '@/components/ui';
import { empName } from '@/components/domain/Common';
import { ApprovalDetail } from './ApprovalDetail';
import { DelegationsPanel } from './DelegationsPanel';
import { approvalUniverse, isSlaBreached, levelText, useMediaQuery, type InboxPortal } from './helpers';

type TabKey = 'mine' | 'pending' | 'sla' | 'done' | 'raised' | 'delegations';

export interface ApprovalsInboxProps {
  portal: InboxPortal;
}

/** Unified approvals interface (Dynamic Approval & Rule Engine) — shared by the Org Admin and Manager portals. */
export function ApprovalsInbox({ portal }: ApprovalsInboxProps) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const { employeeIds } = useScope();
  const [params, setParams] = useSearchParams();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [selected, setSelected] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState<string>('');
  const [requester, setRequester] = useState<string>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const universe = useMemo(() => approvalUniverse(ws, portal, me.id, { isOrgAdmin: perms.isOrgAdmin, scopeIds: employeeIds }), [ws, portal, me.id, perms.isOrgAdmin, employeeIds]);
  const lists = useMemo(() => {
    const mine = pendingFor(ws, me.id);
    const pending = universe.filter((r) => r.status === 'PENDING');
    const sla = pending.filter(isSlaBreached);
    const done = universe.filter((r) => r.status !== 'PENDING');
    const raised = ws.approvals.filter((r) => r.requesterId === me.id);
    return { mine, pending, sla, done, raised };
  }, [ws, me.id, universe]);

  const canSeeAll = portal === 'ORG' ? perms.isOrgAdmin || perms.has('approval.request.act') : true;
  const manageAllDelegations = portal === 'ORG' && (perms.isOrgAdmin || perms.has('approval.delegation.manage'));

  const tabs: TabItem<TabKey>[] = [
    { key: 'mine', label: 'Awaiting me', icon: Inbox, count: lists.mine.length },
    { key: 'pending', label: portal === 'ORG' ? 'All pending' : 'Team pending', icon: Clock3, count: lists.pending.length, hidden: !canSeeAll },
    { key: 'sla', label: 'Escalated / SLA breached', icon: Timer, count: lists.sla.length },
    { key: 'done', label: 'Completed', icon: CheckCheck },
    { key: 'raised', label: 'My requests', icon: Send, count: lists.raised.filter((r) => r.status === 'PENDING').length || undefined },
    { key: 'delegations', label: 'Delegations', icon: UserRoundCheck },
  ];
  const tab = (tabs.find((t) => t.key === params.get('tab') && !t.hidden)?.key ?? 'mine') as TabKey;
  const selectedId = params.get('id');

  const base = tab === 'delegations' ? [] : lists[tab];
  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const out = base.filter(
      (r) =>
        (!type || r.type === type) &&
        (!requester || r.requesterId === requester) &&
        (!from || r.createdAt.slice(0, 10) >= from) &&
        (!to || r.createdAt.slice(0, 10) <= to) &&
        (!ql || r.code.toLowerCase().includes(ql) || r.title.toLowerCase().includes(ql) || empName(ws, r.requesterId).toLowerCase().includes(ql)),
    );
    return out.sort((a, b) => {
      if (a.status === 'PENDING' && b.status === 'PENDING') return (currentStep(a)?.dueAt ?? '') < (currentStep(b)?.dueAt ?? '') ? -1 : 1;
      return a.updatedAt < b.updatedAt ? 1 : -1;
    });
  }, [base, q, type, requester, from, to, ws]);

  const requesters = useMemo(() => {
    const ids = Array.from(new Set(base.map((r) => r.requesterId)));
    return ids.map((id) => ({ value: id, label: empName(ws, id) })).sort((a, b) => a.label.localeCompare(b.label));
  }, [base, ws]);

  const selectedReq = selectedId ? ws.approvals.find((r) => r.id === selectedId || r.refId === selectedId) : undefined;
  // On desktop, auto-open the first request of the list.
  const activeReq = selectedReq ?? (desktop ? rows[0] : undefined);

  useEffect(() => setSelected([]), [tab]);

  const setTab = (k: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', k);
    next.delete('id');
    setParams(next, { replace: true });
  };
  const openReq = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else next.delete('id');
    setParams(next, { replace: true });
  };

  const actionable = rows.filter((r) => canAct(ws, r, me.id) && perms.has('approval.request.act'));
  const bulkApprove = async () => {
    const ids = selected.filter((id) => actionable.some((r) => r.id === id));
    if (!ids.length) return;
    if (!(await confirm({ title: `Approve ${ids.length} request(s)?`, message: 'Each request moves to its next level, or reaches final approval when this is the last level.', confirmLabel: 'Approve all' }))) return;
    let okCount = 0;
    const failed: string[] = [];
    const done = mutateWs(
      (d) => {
        for (const id of ids) {
          const res = decide(d as Workspace, id, me.id, 'APPROVED', 'Bulk approved');
          if (res.ok) okCount++;
          else failed.push(res.message);
        }
      },
      { audit: { module: 'Approvals', action: 'approval.bulk_approved', target: `${ids.length} request(s)`, after: { ids } } },
    );
    if (done) {
      toast.success(`${okCount} approved`, failed.length ? `${failed.length} skipped: ${failed[0]}` : undefined);
      setSelected([]);
    }
  };

  const runSla = () => {
    let res = { reminded: 0, escalated: 0 };
    const ok = mutateWs(
      (d) => {
        res = runSlaCheck(d as Workspace);
      },
      { audit: { module: 'Approvals', action: 'approval.sla_check', target: 'SLA scheduler (manual run)' } },
    );
    if (ok) toast.info('SLA check complete', `${res.reminded} reminder(s) sent · ${res.escalated} request(s) escalated`);
  };

  const mineOverdue = lists.mine.filter((r) => isStepOverdue(currentStep(r))).length;
  const decidedToday = ws.approvals.filter((r) => r.steps.some((s) => s.decisions.some((d) => d.userId === me.id && d.at.slice(0, 10) === todayISO()))).length;
  const pendingValue = lists.mine.reduce((s, r) => s + (r.amount ?? 0), 0);

  const detail = activeReq ? <ApprovalDetail key={activeReq.id} ws={ws} req={activeReq} meId={me.id} portal={portal} /> : null;

  return (
    <>
      <PageHeader
        title={portal === 'ORG' ? 'Approvals' : 'Approvals inbox'}
        description={
          portal === 'ORG'
            ? 'One inbox for every request type. Routes are resolved by the approval rules through the hierarchy — multi-level, ANY / ALL quorum, delegation and SLA escalation.'
            : 'Requests from your team and those routed to you through the hierarchy.'
        }
        icon={ListChecks}
        actions={
          portal === 'ORG' && (perms.isOrgAdmin || perms.has('approval.request.act')) ? (
            <>
              <SimulatedBadge label="SLA scheduler simulated" />
              <Button icon={ShieldAlert} onClick={runSla}>
                Run SLA check now
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Awaiting me" value={lists.mine.length} icon={Inbox} hint={pendingValue ? `${fmtMoney(pendingValue)} in claims & orders` : 'Across all request types'} onClick={() => setTab('mine')} />
        <StatCard label="Past SLA (mine)" value={mineOverdue} icon={Timer} hint="Will remind or escalate per rule" onClick={() => setTab('sla')} />
        <StatCard label={portal === 'ORG' ? 'Pending in organization' : 'Pending in team'} value={lists.pending.length} icon={Clock3} hint={`${lists.sla.length} breached SLA`} onClick={canSeeAll ? () => setTab('pending') : undefined} />
        <StatCard label="Decided by me today" value={decidedToday} icon={CheckCheck} hint={`${lists.raised.filter((r) => r.status === 'PENDING').length} of my own requests pending`} />
      </div>

      <Tabs items={tabs} value={tab} onChange={setTab} className="mb-4" />

      {tab === 'delegations' ? (
        <DelegationsPanel ws={ws} meId={me.id} manageAll={manageAllDelegations} />
      ) : (
        <>
          <FilterBar className="mb-3">
            <SearchInput value={q} onChange={setQ} placeholder="Search code, title or requester" className="w-full sm:w-64" />
            <Select
              className="w-full sm:w-48"
              value={type}
              onChange={setType}
              placeholder="All request types"
              options={(Object.keys(REQUEST_TYPES) as ApprovalRequestType[]).map((k) => ({ value: k, label: REQUEST_TYPES[k].label }))}
            />
            <Select className="w-full sm:w-48" value={requester} onChange={setRequester} placeholder="All requesters" options={requesters} />
            <div className="flex w-full items-center gap-1.5 sm:w-auto">
              <Input type="date" inputSize="sm" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Submitted from" className="w-full sm:w-36" />
              <span className="text-xs text-ink-3">to</span>
              <Input type="date" inputSize="sm" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Submitted to" className="w-full sm:w-36" />
            </div>
            {(q || type || requester || from || to) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setQ('');
                  setType('');
                  setRequester('');
                  setFrom('');
                  setTo('');
                }}
              >
                Clear
              </Button>
            )}
            <span className="ml-auto hidden gap-1 sm:flex">
              {[7, 30].map((n) => (
                <Button
                  key={n}
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setFrom(addDays(todayISO(), -n));
                    setTo('');
                  }}
                >
                  Last {n} days
                </Button>
              ))}
            </span>
          </FilterBar>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(320px,420px)_1fr]">
            <Panel
              title={`${rows.length} request${rows.length === 1 ? '' : 's'}`}
              actions={
                selected.length > 0 ? (
                  <>
                    <span className="text-xs text-ink-3">{selected.length} selected</span>
                    <Button size="xs" variant="ghost" onClick={() => setSelected([])}>
                      Clear
                    </Button>
                    <Button size="xs" variant="success" icon={CheckCheck} onClick={() => void bulkApprove()}>
                      Approve selected
                    </Button>
                  </>
                ) : actionable.length > 1 && (tab === 'mine' || tab === 'pending' || tab === 'sla') ? (
                  <Button size="xs" variant="ghost" onClick={() => setSelected(actionable.map((r) => r.id))}>
                    Select all I can approve ({actionable.length})
                  </Button>
                ) : undefined
              }
              bodyClassName="max-h-[calc(100vh-330px)] min-h-[200px] overflow-y-auto"
            >
              {rows.length === 0 ? (
                <EmptyState
                  icon={tab === 'mine' ? CheckCheck : Inbox}
                  title={tab === 'mine' ? 'Nothing is waiting for you' : 'No requests match'}
                  description={tab === 'mine' ? 'Requests routed to you by the approval rules will appear here.' : 'Try clearing filters or another tab.'}
                  compact
                />
              ) : (
                <ul className="divide-y divide-line">
                  {rows.map((r) => (
                    <RequestRow
                      key={r.id}
                      ws={ws}
                      req={r}
                      active={activeReq?.id === r.id}
                      selectable={canAct(ws, r, me.id) && perms.has('approval.request.act')}
                      checked={selected.includes(r.id)}
                      onCheck={(c) => setSelected((s) => (c ? [...s, r.id] : s.filter((x) => x !== r.id)))}
                      onOpen={() => openReq(r.id)}
                    />
                  ))}
                </ul>
              )}
            </Panel>
            {desktop && (
              <Panel bodyClassName="p-4 max-h-[calc(100vh-280px)] overflow-y-auto">
                {detail ?? <EmptyState icon={Inbox} title="Select a request" description="Its details, approval route and history show here." />}
              </Panel>
            )}
          </div>
          {!desktop && (
            <Drawer open={Boolean(selectedReq)} onClose={() => openReq(null)} title={selectedReq ? `${selectedReq.code} · ${REQUEST_TYPES[selectedReq.type].label}` : ''} width="lg">
              <div className="max-w-[calc(100vw-2.5rem)]">{detail}</div>
            </Drawer>
          )}
        </>
      )}
    </>
  );
}

function RequestRow({ ws, req, active, selectable, checked, onCheck, onOpen }: { ws: Workspace; req: ApprovalRequest; active: boolean; selectable: boolean; checked: boolean; onCheck: (c: boolean) => void; onOpen: () => void }) {
  const step = currentStep(req);
  const overdue = isStepOverdue(step);
  return (
    <li className={cn('flex items-start gap-2.5 px-3 py-2.5', active ? 'bg-brand-50/70' : 'hover:bg-slate-50')}>
      <span className="flex w-4 shrink-0 pt-1">
        {selectable && <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label={`Select ${req.code}`} className="h-4 w-4 accent-[var(--brand)]" />}
      </span>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-2.5 text-left">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-ink-2">
          <DynIcon name={REQUEST_TYPES[req.type].icon} size={14} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="line-clamp-2 text-[13px] leading-5 font-medium text-ink">{req.title}</span>
            {req.amount !== undefined && <span className="tabular shrink-0 text-[13px] font-medium">{fmtMoney(req.amount)}</span>}
          </span>
          <span className="mt-0.5 block truncate text-xs text-ink-3">
            {req.code} · {empName(ws, req.requesterId)} · {req.status === 'PENDING' ? relativeTime(req.createdAt) : fmtShortDate(req.updatedAt)}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1">
            {req.status === 'PENDING' ? <Badge tone="sky">{levelText(req)}</Badge> : <StatusBadge status={req.status} />}
            {step && step.approverIds.length > 1 && <Badge tone={step.quorum === 'ALL' ? 'violet' : 'neutral'}>{step.quorum}</Badge>}
            {overdue && <Badge tone="red">Overdue {relativeTime(step!.dueAt).replace(' ago', '')}</Badge>}
            {!overdue && step && <span className="text-[11px] text-ink-4">due {relativeTime(step.dueAt)}</span>}
            {req.steps.some((s) => s.status === 'ESCALATED') && <Badge tone="violet">Escalated</Badge>}
            {req.steps.some((s) => s.delegations?.length) && <Badge tone="neutral">Delegated</Badge>}
          </span>
        </span>
      </button>
    </li>
  );
}
