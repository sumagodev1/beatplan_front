import { useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertTriangle, ArrowUpRight, Check, CornerUpLeft, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { ApprovalRequest, Workspace } from '@/types';
import { canAct, currentStep, decide, escalate, isStepOverdue, REQUEST_TYPES } from '@/lib/approvals';
import { fmtDate, fmtDateTime, fmtShortDate, fmtTime, relativeTime } from '@/lib/time';
import { fmtMoney, humanize } from '@/lib/format';
import { DynIcon } from '@/lib/icons';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { usePerms, useTerm } from '@/hooks';
import { Badge, Button, Callout, KeyValue, SectionTitle, StatusBadge, Textarea, Timeline } from '@/components/ui';
import { ApprovalRoute, empName, PersonCell } from '@/components/domain/Common';
import { t, tn } from '@/i18n';
import { ClaimItemsTable, TypeBreakdown } from '@/features/expenses/ClaimDetail';
import { isSlaBreached, levelText, recordLink, type InboxPortal } from './helpers';

export function runDecision(req: ApprovalRequest, actorId: string, decision: 'APPROVED' | 'REJECTED' | 'RETURNED', comment?: string): boolean {
  let message = '';
  const ok = mutateWs(
    (d) => {
      const res = decide(d as Workspace, req.id, actorId, decision, comment);
      if (!res.ok) throw new Error(res.message);
      message = res.message;
    },
    {
      audit: {
        module: 'Approvals',
        action: decision === 'APPROVED' ? 'approval.approved' : decision === 'REJECTED' ? 'approval.rejected' : 'approval.returned',
        target: `${req.code} · ${req.title}`,
        before: { status: req.status, level: req.currentStep + 1 },
        after: { decision },
        reason: comment || undefined,
      },
    },
  );
  if (ok) toast.success(message, `${req.code} · ${REQUEST_TYPES[req.type].label}`);
  return ok;
}

export async function runEscalation(req: ApprovalRequest, actorName: string): Promise<boolean> {
  const reason = await confirmWithReason({
    title: t('apd.escalateTitle', { code: req.code }),
    message: t('apd.escalateBody'),
    confirmLabel: t('apd.escalate'),
    requireReason: t('apd.escalateReason'),
  });
  if (!reason) return false;
  const ok = mutateWs((d) => escalate(d as Workspace, req.id, actorName, reason), {
    audit: { module: 'Approvals', action: 'approval.escalated', target: `${req.code} · ${req.title}`, before: { level: req.currentStep + 1 }, reason },
  });
  if (ok) toast.info(t('apd.escalated'), t('apd.escalatedBody', { code: req.code }));
  return ok;
}

/** Shows the source record behind a request so approvers can decide without leaving the inbox. */
function SourcePreview({ ws, req }: { ws: Workspace; req: ApprovalRequest }) {
  const term = useTerm();
  switch (req.type) {
    case 'EXPENSE': {
      const cl = ws.claims.find((c) => c.id === req.refId);
      if (!cl) return null;
      return (
        <div className="space-y-3">
          <TypeBreakdown claim={cl} />
          <ClaimItemsTable items={cl.items} compact />
        </div>
      );
    }
    case 'LEAVE': {
      const lv = ws.leaves.find((l) => l.id === req.refId);
      if (!lv) return null;
      const bal = ws.employees.find((e) => e.id === lv.employeeId)?.leaveBalances[lv.typeCode];
      return (
        <KeyValue
          cols={2}
          items={[
            { label: t('apd.leaveType'), value: ws.leaveTypes.find((t) => t.code === lv.typeCode)?.name ?? lv.typeCode },
            { label: t('apd.dates'), value: `${fmtShortDate(lv.from)} – ${fmtShortDate(lv.to)} (${tn('apd.days', lv.days)}${lv.halfDay ? `, ${t('apd.halfDay')}` : ''})` },
            { label: t('apd.balanceBefore'), value: bal ?? '—' },
            { label: t('apd.reason'), value: lv.reason },
          ]}
        />
      );
    }
    case 'ATTENDANCE_CORRECTION': {
      const c = ws.corrections.find((x) => x.id === req.refId);
      if (!c) return null;
      return (
        <KeyValue
          cols={2}
          items={[
            { label: t('apd.date'), value: fmtDate(c.date) },
            { label: t('apd.punch'), value: humanize(c.punchType) },
            { label: t('apd.reqIn'), value: c.requestedIn ? fmtTime(c.requestedIn) : '—' },
            { label: t('apd.reqOut'), value: c.requestedOut ? fmtTime(c.requestedOut) : '—' },
            { label: t('apd.reason'), value: c.reason, full: true },
          ]}
        />
      );
    }
    case 'BEAT_PLAN': {
      const p = ws.beatPlans.find((x) => x.id === req.refId);
      if (!p) return null;
      const byDay = new Map<string, number>();
      p.stops.forEach((s) => byDay.set(s.date, (byDay.get(s.date) ?? 0) + 1));
      const catA = p.stops.filter((s) => ws.customers.find((c) => c.id === s.customerId)?.category === 'A').length;
      return (
        <div className="space-y-3">
          <KeyValue
            cols={2}
            items={[
              { label: term.beatPlan, value: `${p.code} · ${p.name}` },
              { label: t('apd.period'), value: `${fmtShortDate(p.startDate)} – ${fmtShortDate(p.endDate)} · ${humanize(p.period)}` },
              { label: t('apd.planned', { visits: term.visits.toLowerCase() }), value: t('apd.stopsOnDays', { n: p.stops.length, d: byDay.size }) },
              { label: t('apd.classA', { customers: term.customers.toLowerCase() }), value: catA },
            ]}
          />
          <div className="flex flex-wrap gap-1.5">
            {[...byDay.entries()].sort().map(([d, n]) => (
              <span key={d} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-ink-2">
                {fmtShortDate(d)} · <span className="tabular font-medium">{n}</span>
              </span>
            ))}
          </div>
        </div>
      );
    }
    case 'CUSTOMER_ONBOARDING': {
      const c = ws.customers.find((x) => x.id === req.refId);
      if (!c) return null;
      const dup = c.duplicateOfId ? ws.customers.find((x) => x.id === c.duplicateOfId) : undefined;
      return (
        <div className="space-y-3">
          {dup && (
            <Callout tone="warning" title={t('apd.dupTitle')}>
              {t('apd.dupBody', { m: Math.round(70), name: dup.name, code: dup.code })}
            </Callout>
          )}
          <KeyValue
            cols={2}
            items={[
              { label: term.customer, value: `${c.name} · ${c.code}` },
              { label: t('apd.typeClass'), value: `${c.type} · ${t('apd.class', { c: c.category })}` },
              { label: t('apd.contact'), value: `${c.contactPerson} · ${c.phone}` },
              { label: t('apd.address'), value: `${c.address}, ${c.city} ${c.pincode}` },
              { label: t('apd.capturedFrom'), value: `${humanize(c.source)} · ${fmtDateTime(c.createdAt)}` },
              { label: t('apd.gps'), value: `${c.location.lat.toFixed(5)}, ${c.location.lng.toFixed(5)}` },
            ]}
          />
        </div>
      );
    }
    case 'TASK': {
      const tk = ws.tasks.find((x) => x.id === req.refId);
      if (!tk) return null;
      return (
        <KeyValue
          cols={2}
          items={[
            { label: term.task, value: `${tk.code} · ${tk.title}` },
            { label: t('apd.priority'), value: <StatusBadge status={tk.priority} /> },
            { label: t('apd.due'), value: fmtDate(tk.dueDate) },
            { label: t('apd.evidence'), value: `${tn('apd.photos', tk.evidence.photos)}${tk.evidence.signature ? ` · ${t('apd.signature')}` : ''}${tk.evidence.gps ? ` · ${t('apd.gps')}` : ''}` },
          ]}
        />
      );
    }
    case 'ORDER': {
      const r = ws.records.find((x) => x.id === req.refId);
      if (!r) return null;
      const entity = ws.entities.find((e) => e.key === r.entityKey);
      const fields = (entity?.fields ?? []).filter((f) => f.showInList).slice(0, 6);
      return (
        <KeyValue
          cols={2}
          items={(fields.length ? fields : (entity?.fields ?? []).slice(0, 6)).map((f) => ({ label: f.label, value: r.data[f.key] === undefined || r.data[f.key] === '' ? '—' : Array.isArray(r.data[f.key]) ? (r.data[f.key] as unknown[]).join(', ') : f.type === 'currency' ? fmtMoney(Number(r.data[f.key])) : String(r.data[f.key]) }))}
        />
      );
    }
    case 'UNPLANNED_VISIT': {
      const v = ws.visits.find((x) => x.id === req.refId);
      if (!v) return null;
      return (
        <KeyValue
          cols={2}
          items={[
            { label: term.visit, value: `${v.code} · ${ws.customers.find((c) => c.id === v.customerId)?.name ?? '—'}` },
            { label: t('apd.date'), value: fmtDate(v.date) },
            { label: t('apd.distance'), value: v.distanceFromCustomerM !== undefined ? t('apd.meters', { m: v.distanceFromCustomerM }) : '—' },
            { label: t('apd.flag'), value: v.flagReason ?? (v.flagged ? t('apd.flagged') : t('apd.none')) },
          ]}
        />
      );
    }
  }
  return null;
}

export interface ApprovalDetailProps {
  ws: Workspace;
  req: ApprovalRequest;
  meId: string;
  portal: InboxPortal;
  onDone?: () => void;
}

export function ApprovalDetail({ ws, req, meId, portal, onDone }: ApprovalDetailProps) {
  const navigate = useNavigate();
  const perms = usePerms();
  const [comment, setComment] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const meta = REQUEST_TYPES[req.type];
  const step = currentStep(req);
  const can = canAct(ws, req, meId) && perms.has('approval.request.act');
  const override = can && step && !step.approverIds.includes(meId);
  const already = step?.decisions.some((d) => d.userId === meId);
  const link = recordLink(ws, portal, req);
  const canEscalate = req.status === 'PENDING' && (perms.isOrgAdmin || (step?.approverIds.includes(meId) ?? false));
  const me = ws.employees.find((e) => e.id === meId);

  const act = (decision: 'APPROVED' | 'REJECTED' | 'RETURNED') => {
    if (decision !== 'APPROVED' && !comment.trim()) {
      setErr(decision === 'REJECTED' ? t('apd.commentToReject') : t('apd.commentToReturn'));
      return;
    }
    setErr(null);
    if (runDecision(req, meId, decision, comment.trim() || undefined)) {
      setComment('');
      onDone?.();
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
            <DynIcon name={meta.icon} size={14} /> {meta.label}
          </span>
          <span>·</span>
          <span className="font-mono">{req.code}</span>
          <StatusBadge status={req.status} />
          {isSlaBreached(req) && <Badge tone="red">{t('apd.slaBreached')}</Badge>}
          {req.steps.some((s) => s.status === 'ESCALATED') && <Badge tone="violet">{t('apd.escalated')}</Badge>}
        </div>
        <h2 className="mt-1 text-base leading-6 font-semibold">{req.title}</h2>
        <p className="text-[13px] text-ink-3">{req.summary}</p>
      </div>

      <KeyValue
        cols={2}
        items={[
          { label: t('apd.requestedBy'), value: <PersonCell name={empName(ws, req.requesterId)} sub={ws.employees.find((e) => e.id === req.requesterId)?.designation} /> },
          { label: t('apd.submitted'), value: `${fmtDateTime(req.createdAt)} (${relativeTime(req.createdAt)})` },
          ...(req.amount !== undefined ? [{ label: t('apd.amount'), value: <span className="tabular font-semibold">{fmtMoney(req.amount)}</span> }] : []),
          { label: t('apd.progress'), value: levelText(req) },
          { label: t('apd.matchedRule'), value: req.ruleName ?? t('apd.defaultRule') },
          ...(step ? [{ label: t('apd.levelDue'), value: <span className={isStepOverdue(step) ? 'font-medium text-red-700' : undefined}>{fmtDateTime(step.dueAt)} ({relativeTime(step.dueAt)})</span> }] : []),
          ...meta.contextFields
            .filter((f) => req.context[f.key] !== undefined && f.key !== 'amount')
            .map((f) => ({ label: f.label, value: f.kind === 'number' ? String(req.context[f.key]) : humanize(String(req.context[f.key])) })),
        ]}
      />

      <div>
        <SectionTitle
          title={t('apd.details')}
          actions={
            link ? (
              <Button size="xs" variant="ghost" iconRight={ArrowUpRight} onClick={() => navigate(link)}>
                {t('apd.openRecord')}
              </Button>
            ) : undefined
          }
        />
        <SourcePreview ws={ws} req={req} />
      </div>

      {req.status === 'PENDING' && (
        <div className="rounded-lg border border-line bg-slate-50/70 p-3">
          {can && !already ? (
            <>
              {override && (
                <Callout tone="info" className="mb-2" icon={ShieldCheck}>
                  {t('apd.override')}
                </Callout>
              )}
              <label htmlFor={`apd-comment-${req.id}`} className="mb-1 block text-[13px] font-medium text-ink-2">{t('apd.comment')} {step && step.quorum === 'ALL' && step.approverIds.length > 1 && <span className="font-normal text-ink-3">· {t('apd.allMust')}</span>}</label>
              <Textarea id={`apd-comment-${req.id}`} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder={t('apd.commentPlaceholder')} invalid={Boolean(err)} />
              {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button variant="success" icon={Check} onClick={() => act('APPROVED')}>
                  {t('apd.approve')}
                </Button>
                <Button icon={CornerUpLeft} onClick={() => act('RETURNED')}>
                  {t('apd.return')}
                </Button>
                <Button variant="danger" icon={X} onClick={() => act('REJECTED')}>
                  {t('apd.reject')}
                </Button>
                {canEscalate && (
                  <Button variant="ghost" icon={ShieldAlert} onClick={() => void runEscalation(req, me?.fullName ?? t('apd.approver'))} className="ml-auto">
                    {t('apd.escalate')}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
              <AlertTriangle size={15} className="text-ink-3" />
              <span className="min-w-0 flex-1">
                {already
                  ? t('apd.waitingOthers')
                  : !perms.has('approval.request.act')
                    ? t('apd.noActPerm')
                    : t('apd.waitingOn', { n: req.currentStep + 1, names: step?.approverIds.map((id) => empName(ws, id)).join(', ') ?? '—' })}
              </span>
              {canEscalate && (
                <Button size="sm" variant="ghost" icon={ShieldAlert} onClick={() => void runEscalation(req, me?.fullName ?? t('apd.approver'))}>
                  {t('apd.escalate')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div>
        <SectionTitle title={t('apd.route')} description={t('apd.routeBody')} />
        <ApprovalRoute ws={ws} req={req} />
      </div>

      <div>
        <SectionTitle title={t('apd.history')} />
        <Timeline items={[...req.history].reverse().map((h, i) => ({ id: String(i), title: h.text, meta: `${h.actor} · ${fmtDateTime(h.at)}` }))} />
      </div>
    </div>
  );
}
