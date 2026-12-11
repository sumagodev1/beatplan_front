import type { ReactNode } from 'react';
import { ArrowRight, Check, Clock, CornerUpLeft, GitBranch, Shield, ShieldAlert, UserCheck, X } from 'lucide-react';
import type { ApprovalRequest, ApprovalStep, Employee, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { fmtDateTime, relativeTime } from '@/lib/time';
import { isStepOverdue } from '@/lib/approvals';
import { pathOf } from '@/lib/hierarchy';
import { Avatar, Badge, StatusBadge } from '@/components/ui';

export function PersonCell({ name, sub, size = 'sm', right }: { name: string; sub?: ReactNode; size?: 'xs' | 'sm' | 'md'; right?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={name} size={size} />
      <span className="min-w-0">
        <span className="block truncate text-[13px] leading-5 font-medium text-ink">{name}</span>
        {sub && <span className="block truncate text-xs leading-4 text-ink-3">{sub}</span>}
      </span>
      {right}
    </span>
  );
}

export function EmployeeCell({ ws, id, sub }: { ws: Workspace; id: string | null | undefined; sub?: 'designation' | 'code' | ReactNode }) {
  const e = ws.employees.find((x) => x.id === id);
  if (!e) return <span className="text-ink-4">—</span>;
  const subtitle = sub === 'designation' ? e.designation : sub === 'code' ? e.employeeCode : sub ?? e.designation;
  return <PersonCell name={e.fullName} sub={subtitle} />;
}

export const empName = (ws: Workspace, id: string | null | undefined) => ws.employees.find((e) => e.id === id)?.fullName ?? '—';
export const custName = (ws: Workspace, id: string | null | undefined) => ws.customers.find((c) => c.id === id)?.name ?? '—';
export const roleName = (ws: Workspace, id: string | null | undefined) => ws.roles.find((r) => r.id === id)?.name ?? '—';

export function RoleChips({ ws, employee, max = 3 }: { ws: Workspace; employee: Employee; max?: number }) {
  const roles = employee.roleIds.map((id) => ws.roles.find((r) => r.id === id)).filter(Boolean);
  return (
    <span className="flex flex-wrap gap-1">
      {roles.slice(0, max).map((r) => (
        <span key={r!.id} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-ink-2">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: r!.color }} />
          {r!.name}
        </span>
      ))}
      {roles.length > max && <span className="text-xs text-ink-3">+{roles.length - max}</span>}
    </span>
  );
}

/** Breadcrumb of a hierarchy node: Zone › Region › City › Beat. */
export function NodePath({ ws, nodeId, className, onNavigate }: { ws: Workspace; nodeId: string | null | undefined; className?: string; onNavigate?: (id: string) => void }) {
  if (!nodeId) return <span className="text-ink-4">—</span>;
  const path = pathOf(ws, nodeId);
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1 text-xs text-ink-3', className)}>
      {path.map((n, i) => (
        <span key={n.id} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-ink-4">›</span>}
          {onNavigate ? (
            <button type="button" onClick={() => onNavigate(n.id)} className={cn('hover:text-brand-700 hover:underline', i === path.length - 1 && 'font-medium text-ink-2')}>
              {n.name}
            </button>
          ) : (
            <span className={cn(i === path.length - 1 && 'font-medium text-ink-2')}>{n.name}</span>
          )}
        </span>
      ))}
    </span>
  );
}

const STEP_ICON: Record<ApprovalStep['status'], typeof Check> = {
  WAITING: Clock,
  PENDING: Clock,
  APPROVED: Check,
  REJECTED: X,
  RETURNED: CornerUpLeft,
  ESCALATED: ShieldAlert,
  SKIPPED: ArrowRight,
};

const STEP_RING: Record<ApprovalStep['status'], string> = {
  WAITING: 'bg-slate-100 text-slate-500',
  PENDING: 'bg-amber-100 text-amber-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-red-100 text-red-700',
  RETURNED: 'bg-amber-100 text-amber-700',
  ESCALATED: 'bg-violet-100 text-violet-700',
  SKIPPED: 'bg-slate-100 text-slate-500',
};

const VIA_LABEL: Record<ApprovalStep['resolvedVia'], string> = {
  BACK_TRAVERSAL: 'Hierarchy back-traversal',
  ROLE: 'Role-based',
  USER: 'Specific user',
  FALLBACK: 'Fallback to Org Admin',
};

/** Visual route of an approval through hierarchy levels (Dynamic Approval & Rule Engine). */
export function ApprovalRoute({ ws, req, compact }: { ws: Workspace; req: ApprovalRequest; compact?: boolean }) {
  return (
    <ol className="relative">
      <li className="relative flex gap-3 pb-4">
        <span className="absolute top-6 bottom-0 left-[11px] w-px bg-line" aria-hidden />
        <span className="relative z-[1] flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700">
          <UserCheck size={13} />
        </span>
        <div className="min-w-0 text-[13px]">
          <div className="font-medium">Submitted by {empName(ws, req.requesterId)}</div>
          <div className="text-xs text-ink-3">{fmtDateTime(req.createdAt)}</div>
        </div>
      </li>
      {req.steps.map((s, i) => {
        const Icon = STEP_ICON[s.status];
        const overdue = s.status === 'PENDING' && isStepOverdue(s);
        return (
          <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
            {i < req.steps.length - 1 && <span className="absolute top-6 bottom-0 left-[11px] w-px bg-line" aria-hidden />}
            <span className={cn('relative z-[1] flex h-6 w-6 shrink-0 items-center justify-center rounded-full', STEP_RING[s.status])}>
              <Icon size={13} />
            </span>
            <div className="min-w-0 flex-1 text-[13px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">
                  Level {s.levelNo} · {s.label}
                </span>
                <StatusBadge status={s.status} />
                {s.approverIds.length > 1 && <Badge tone={s.quorum === 'ALL' ? 'violet' : 'sky'}>{s.quorum === 'ALL' ? 'ALL must approve' : 'ANY one approves'}</Badge>}
                {overdue && <Badge tone="red">SLA breached</Badge>}
              </div>
              {!compact && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
                  <span className="inline-flex items-center gap-1">
                    {s.resolvedVia === 'FALLBACK' ? <Shield size={11} /> : <GitBranch size={11} />}
                    {VIA_LABEL[s.resolvedVia]}
                    {s.nodeName ? ` · ${s.nodeName}` : ''}
                  </span>
                  <span>
                    SLA {s.slaHours}h · {s.onSlaBreach === 'REMIND' ? 'remind' : s.onSlaBreach === 'ESCALATE_NEXT' ? 'escalate to next level' : 'escalate to Org Admin'}
                  </span>
                  {s.status === 'PENDING' && <span>due {relativeTime(s.dueAt)}</span>}
                </div>
              )}
              <div className="mt-1 flex flex-wrap gap-1.5">
                {s.approverIds.map((uid) => {
                  const dec = s.decisions.find((d) => d.userId === uid || d.onBehalfOf === uid);
                  const del = s.delegations?.find((d) => d.toUserId === uid);
                  return (
                    <span key={uid} className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs', dec ? (dec.decision === 'APPROVED' ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50') : 'border-line bg-surface')}>
                      <Avatar name={empName(ws, uid)} size="xs" />
                      {empName(ws, uid)}
                      {del && <span className="text-ink-3">(delegate of {empName(ws, del.fromUserId)})</span>}
                    </span>
                  );
                })}
              </div>
              {s.decisions.map((d, j) => (
                <div key={j} className="mt-1 text-xs text-ink-2">
                  <span className="font-medium">{empName(ws, d.userId)}</span> {d.decision.toLowerCase()} · {fmtDateTime(d.at)}
                  {d.comment && <span className="text-ink-3"> — “{d.comment}”</span>}
                </div>
              ))}
            </div>
          </li>
        );
      })}
      {req.steps.length === 0 && <li className="text-xs text-ink-3">No approval levels matched — auto-approved by rule.</li>}
    </ol>
  );
}

export function MoneyText({ value, className }: { value: number; className?: string }) {
  return <span className={cn('tabular', className)}>₹{Math.round(value).toLocaleString('en-IN')}</span>;
}
