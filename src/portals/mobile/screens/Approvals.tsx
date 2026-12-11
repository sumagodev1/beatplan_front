/* Approvals inbox: pending for me (incl. delegations), my requests, decided; detail with hierarchy route and decision sheet. */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Check, CornerUpLeft, Inbox, X } from 'lucide-react';
import { canAct, currentStep, decide, isStepOverdue, pendingFor, REQUEST_TYPES } from '@/lib/approvals';
import { fmtMoney } from '@/lib/format';
import { fmtDateTime, relativeTime } from '@/lib/time';
import { Badge, StatusBadge } from '@/components/ui';
import { ApprovalRoute } from '@/components/domain/Common';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { mobileActor } from '../actions';
import { useMobile } from '../store';
import { useMobileCtx } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MField, MHeader, MList, MRow, MScreen, MSection, MTextarea, Sheet } from '../ui';

export function ApprovalsScreen() {
  const { ws, me, perms } = useMobileCtx();
  const navigate = useNavigate();
  const canInbox = perms.has('approval.inbox.view') || perms.has('approval.request.act');
  const [tab, setTab] = useState<'inbox' | 'mine' | 'done'>(canInbox ? 'inbox' : 'mine');
  const inbox = pendingFor(ws, me.id);
  const mine = ws.approvals.filter((a) => a.requesterId === me.id);
  const done = ws.approvals.filter((a) => a.steps.some((s) => s.decisions.some((d) => d.userId === me.id)));
  const list = (tab === 'inbox' ? inbox : tab === 'mine' ? mine : done).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 60);
  return (
    <MScreen header={<MHeader title="Approvals" subtitle={canInbox ? `${inbox.length} waiting for you` : 'Your requests'} />}>
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup
          value={tab}
          onChange={setTab}
          options={[...(canInbox ? [{ key: 'inbox' as const, label: 'Inbox', count: inbox.length }] : []), { key: 'mine', label: 'My requests', count: mine.filter((m) => m.status === 'PENDING').length }, ...(canInbox ? [{ key: 'done' as const, label: 'Decided' }] : [])]}
        />
      </div>
      {list.length === 0 ? (
        <MEmpty icon={Inbox} title={tab === 'inbox' ? 'All caught up' : 'Nothing here'} text={tab === 'inbox' ? 'New requests routed to you will appear here.' : undefined} />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {list.map((r) => {
              const step = currentStep(r);
              const requester = ws.employees.find((e) => e.id === r.requesterId);
              const overdue = isStepOverdue(step);
              return (
                <MRow
                  key={r.id}
                  onClick={() => navigate(`/m/approvals/${r.id}`)}
                  title={r.title}
                  subtitle={`${REQUEST_TYPES[r.type].label} · ${tab === 'mine' ? r.code : requester?.fullName ?? ''} · ${relativeTime(r.createdAt)}`}
                  meta={
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={r.status} />
                      {step && <Badge tone="neutral">Level {step.levelNo}/{r.steps.length}</Badge>}
                      {overdue && <Badge tone="red">SLA breached</Badge>}
                      {step?.delegations?.some((d) => d.toUserId === me.id) && <Badge tone="violet">delegated</Badge>}
                    </div>
                  }
                  right={r.amount ? <span className="text-[14px] font-semibold tabular">{fmtMoney(r.amount)}</span> : undefined}
                />
              );
            })}
          </MList>
        </div>
      )}
    </MScreen>
  );
}

export function ApprovalDetailScreen() {
  const { id = '' } = useParams();
  const { ws, me } = useMobileCtx();
  const offline = useMobile((s) => s.offline);
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | 'RETURNED' | null>(null);
  const [comment, setComment] = useState('');
  const r = ws.approvals.find((x) => x.id === id);
  if (!r) return <MScreen header={<MHeader title="Approval" back />}><MEmpty icon={Inbox} title="Request not found" /></MScreen>;
  const requester = ws.employees.find((e) => e.id === r.requesterId);
  const meta = REQUEST_TYPES[r.type];
  const actionable = canAct(ws, r, me.id) && r.requesterId !== me.id;
  const step = currentStep(r);

  const submit = () => {
    if (!decision) return;
    if (offline) return toast.warning('Needs a connection', 'Approval decisions are recorded online only.');
    if (decision !== 'APPROVED' && !comment.trim()) return toast.error('Comment required', 'Say why you are rejecting or returning this request.');
    let msg = '';
    const ok = mutateWs(
      (d) => {
        const res = decide(d, r.id, me.id, decision, comment.trim() || undefined);
        if (!res.ok) throw new Error(res.message);
        msg = res.message;
      },
      { actor: mobileActor(ws, me.id), audit: { module: 'Approvals (mobile)', action: `approval.${decision.toLowerCase()}`, target: `${r.code} · ${r.title}`, before: { status: r.status, level: step?.levelNo }, reason: comment.trim() || undefined } },
    );
    if (ok) {
      toast.success(msg || 'Decision recorded');
      setDecision(null);
      setComment('');
    }
  };

  return (
    <MScreen
      header={<MHeader title={r.code} subtitle={meta.label} back="/m/approvals" />}
      footer={
        actionable ? (
          <div className="grid grid-cols-3 gap-2">
            <MButton variant="secondary" icon={CornerUpLeft} onClick={() => setDecision('RETURNED')}>
              Return
            </MButton>
            <MButton variant="danger" icon={X} onClick={() => setDecision('REJECTED')}>
              Reject
            </MButton>
            <MButton variant="success" icon={Check} onClick={() => setDecision('APPROVED')}>
              Approve
            </MButton>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-3 px-4 py-4">
        <MCard>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[16px] font-semibold">{r.title}</div>
              <div className="mt-0.5 text-[13px] text-ink-3">{r.summary}</div>
            </div>
            <StatusBadge status={r.status} />
          </div>
          {r.amount ? <div className="mt-2 text-[24px] font-semibold tabular">{fmtMoney(r.amount)}</div> : null}
          <div className="mt-2">
            <KV label="Requested by" value={requester ? `${requester.fullName} · ${requester.designation}` : '—'} />
            <KV label="Submitted" value={fmtDateTime(r.createdAt)} />
            <KV label="Rule" value={r.ruleName ?? 'Default'} />
            {meta.contextFields
              .filter((f) => r.context[f.key] !== undefined && f.key !== 'amount')
              .map((f) => (
                <KV key={f.key} label={f.label} value={String(r.context[f.key])} />
              ))}
          </div>
          {offline && actionable && <div className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-[12.5px] text-ink-2">You are offline — decisions need a connection.</div>}
          {!actionable && r.status === 'PENDING' && r.requesterId !== me.id && <div className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-[12.5px] text-ink-2">Waiting for another approver at this level.</div>}
        </MCard>
        <MSection title="Approval route" className="px-0 pt-1">
          <MCard>
            <ApprovalRoute ws={ws} req={r} />
          </MCard>
        </MSection>
        <MSection title="History" className="px-0 pt-1 pb-4">
          <MList>
            {[...r.history].reverse().map((h, i) => (
              <MRow key={i} title={h.text} subtitle={`${h.actor} · ${fmtDateTime(h.at)}`} />
            ))}
          </MList>
        </MSection>
      </div>
      <Sheet
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision === 'APPROVED' ? 'Approve request' : decision === 'REJECTED' ? 'Reject request' : 'Return for changes'}
        footer={
          <MButton variant={decision === 'APPROVED' ? 'success' : decision === 'REJECTED' ? 'danger' : 'primary'} onClick={submit}>
            Confirm {decision === 'APPROVED' ? 'approval' : decision === 'REJECTED' ? 'rejection' : 'return'}
          </MButton>
        }
      >
        <p className="mb-3 text-[13.5px] text-ink-2">
          {r.code} · {r.title}
          {step && step.quorum === 'ALL' && step.approverIds.length > 1 && decision === 'APPROVED' ? ' — this level needs ALL approvers.' : ''}
        </p>
        <MField label="Comment" required={decision !== 'APPROVED'}>
          <MTextarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={decision === 'APPROVED' ? 'Optional' : 'Required'} />
        </MField>
      </Sheet>
    </MScreen>
  );
}
