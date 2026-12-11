import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, CheckCircle2, Copy, GitBranch, Network, Plus, Save, Trash2, Undo2, UserRoundCheck, Users, XCircle } from 'lucide-react';
import type { ApprovalLevelDef, ApprovalRequest, ApprovalRequestType, ApprovalRule, ConditionRow, Delegation } from '@/types';
import { buildRoute, REQUEST_TYPES } from '@/lib/approvals';
import { compileConditions, describeConditions, truthy } from '@/lib/jsonlogic';
import { levelById, managerChain } from '@/lib/hierarchy';
import { DynIcon } from '@/lib/icons';
import { cn, uid } from '@/lib/utils';
import { addDays, fmtDate, fmtDateTime, nowISO, todayISO } from '@/lib/time';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms, useWorkspace } from '@/hooks';
import {
  Badge, Button, Callout, Dialog, EmptyState, Field, IconButton, Input, MultiSelect, NumberInput, Panel, PageHeader, Segmented, Select, Switch, Tabs, Textarea, DataTable, type Column,
} from '@/components/ui';
import { ApprovalRoute, EmployeeCell, empName } from '@/components/domain/Common';
import { JsonBlock } from '@/features/studio/FieldDesigner';
import { sameJson } from '@/features/studio/fieldUtils';

type TabKey = 'rules' | 'tester' | 'delegations';
const TYPES = Object.keys(REQUEST_TYPES) as ApprovalRequestType[];
const OPS: ConditionRow['operator'][] = ['>', '>=', '<', '<=', '==', '!=', 'in'];
const OP_LABEL: Record<ConditionRow['operator'], string> = { '>': 'greater than', '>=': 'at least', '<': 'less than', '<=': 'at most', '==': 'equals', '!=': 'not equal to', in: 'is one of' };
const BREACH: { value: ApprovalLevelDef['onSlaBreach']; label: string }[] = [
  { value: 'REMIND', label: 'Remind approver' },
  { value: 'ESCALATE_NEXT', label: 'Escalate to next level' },
  { value: 'ESCALATE_ORG_ADMIN', label: 'Escalate to Org Admin' },
];

function fieldLabels(type: ApprovalRequestType): Record<string, string> {
  return Object.fromEntries(REQUEST_TYPES[type].contextFields.map((f) => [f.key, f.label]));
}

export default function ApprovalRulesPage() {
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) || 'rules';
  const setTab = (t: TabKey) => {
    const p = new URLSearchParams(params);
    p.set('tab', t);
    setParams(p, { replace: true });
  };
  const ws = useWorkspace();
  const activeDelegations = ws.delegations.filter((d) => d.active && d.startsOn <= todayISO() && d.endsOn >= todayISO()).length;
  return (
    <>
      <PageHeader
        icon={GitBranch}
        title="Approval rules"
        description="Conditional, multi-level approval routing. Rules are evaluated by priority per request type; levels resolve approvers by hierarchy back-traversal, role or named users, with ANY/ALL quorum, SLA escalation and delegation."
      />
      {!perms.has('approval.rule.manage') && <Callout tone="neutral" className="mb-4">Read-only — editing rules needs “approval.rule.manage”.</Callout>}
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'rules', label: 'Rules', count: ws.approvalRules.length },
          { key: 'tester', label: 'Route tester' },
          { key: 'delegations', label: 'Delegations', count: activeDelegations },
        ]}
      />
      {tab === 'rules' && <RulesTab />}
      {tab === 'tester' && <RouteTester />}
      {tab === 'delegations' && <DelegationsTab />}
    </>
  );
}

/* ================================================================== rules */
function RulesTab() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const canManage = perms.has('approval.rule.manage') && !block;
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id') ?? ws.approvalRules[0]?.id;
  const saved = ws.approvalRules.find((r) => r.id === selectedId);
  const [draft, setDraft] = useState<ApprovalRule | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => setDraft(saved ? structuredClone(saved) : null), [saved?.id, saved?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !!draft && !!saved && !sameJson(draft, saved);

  const select = async (id: string) => {
    if (id === selectedId) return;
    if (dirty && !(await confirm({ title: 'Discard unsaved changes?', confirmLabel: 'Discard', tone: 'danger' }))) return;
    const p = new URLSearchParams(params);
    p.set('id', id);
    setParams(p);
  };

  const groups = TYPES.map((t) => ({ type: t, rules: ws.approvalRules.filter((r) => r.requestType === t).sort((a, b) => a.priority - b.priority) }));

  const reorder = (rule: ApprovalRule, dir: -1 | 1) => {
    const list = ws.approvalRules.filter((r) => r.requestType === rule.requestType).sort((a, b) => a.priority - b.priority);
    const i = list.findIndex((r) => r.id === rule.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const order = list.map((r) => r.id);
    [order[i], order[j]] = [order[j], order[i]];
    mutateWs(
      (w) => {
        order.forEach((id, k) => {
          const r = w.approvalRules.find((x) => x.id === id);
          if (r) r.priority = (k + 1) * 10;
        });
      },
      { config: { area: 'APPROVALS', summary: `Reordered ${REQUEST_TYPES[rule.requestType].label} rules` }, audit: { module: 'Approval Rules', action: 'approval_rule.reordered', target: rule.name, after: { order } } },
    );
  };

  const toggleActive = (rule: ApprovalRule, v: boolean) =>
    mutateWs(
      (w) => {
        const r = w.approvalRules.find((x) => x.id === rule.id);
        if (r) {
          r.isActive = v;
          r.updatedAt = nowISO();
        }
      },
      { config: { area: 'APPROVALS', summary: `${v ? 'Enabled' : 'Disabled'} rule “${rule.name}”` }, audit: { module: 'Approval Rules', action: v ? 'approval_rule.enabled' : 'approval_rule.disabled', target: rule.name } },
    );

  const save = () => {
    if (!draft) return;
    if (!draft.name.trim()) return toast.error('Name is required');
    if (draft.levels.length === 0) return toast.error('Add at least one approval level');
    for (const l of draft.levels) {
      if (l.approverType === 'ROLE' && !l.roleId) return toast.error(`Level ${l.levelNo}: choose a role`);
      if (l.approverType === 'SPECIFIC_USER' && !(l.userIds ?? []).length) return toast.error(`Level ${l.levelNo}: choose at least one approver`);
    }
    const next: ApprovalRule = { ...draft, condition: compileConditions(draft.conditions, draft.combinator), levels: draft.levels.map((l, i) => ({ ...l, levelNo: i + 1 })), updatedAt: nowISO() };
    const ok = mutateWs(
      (w) => {
        const i = w.approvalRules.findIndex((r) => r.id === next.id);
        if (i < 0) throw new Error('Rule no longer exists');
        w.approvalRules[i] = next;
      },
      { config: { area: 'APPROVALS', summary: `Updated rule “${next.name}” (${next.levels.length} levels)` }, audit: { module: 'Approval Rules', action: 'approval_rule.updated', target: next.name, before: { levels: saved?.levels.length, condition: saved?.condition }, after: { levels: next.levels.length, condition: next.condition } } },
    );
    if (ok) toast.success('Rule saved', 'New requests are routed with this rule; requests already in flight keep their route.');
  };

  const duplicate = () => {
    if (!saved) return;
    const copy: ApprovalRule = { ...structuredClone(saved), id: uid('rule'), name: `${saved.name} (copy)`, priority: saved.priority + 5, isActive: false, updatedAt: nowISO(), levels: saved.levels.map((l) => ({ ...l, id: uid('lvl') })) };
    const ok = mutateWs((w) => void w.approvalRules.push(copy), { config: { area: 'APPROVALS', summary: `Duplicated rule “${saved.name}”` }, audit: { module: 'Approval Rules', action: 'approval_rule.created', target: copy.name } });
    if (ok) {
      toast.success('Rule duplicated (disabled)');
      select(copy.id);
    }
  };

  const remove = async () => {
    if (!saved) return;
    if (!(await confirm({ title: `Delete rule “${saved.name}”?`, message: 'Requests of this type fall through to the next matching rule, or to the default direct-manager route.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    const ok = mutateWs((w) => void (w.approvalRules = w.approvalRules.filter((r) => r.id !== saved.id)), { config: { area: 'APPROVALS', summary: `Deleted rule “${saved.name}”` }, audit: { module: 'Approval Rules', action: 'approval_rule.deleted', target: saved.name } });
    if (ok) {
      toast.success('Rule deleted');
      setParams({ tab: 'rules' });
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <Panel
        title="Rules by request type"
        description="Lower position = evaluated first; first matching rule wins"
        actions={
          <Button size="sm" icon={Plus} disabled={!canManage} onClick={() => setCreating(true)}>
            New rule
          </Button>
        }
        bodyClassName="p-2"
      >
        {block && <Callout tone="warning" className="mb-2">{block}</Callout>}
        {groups.map((g) => (
          <div key={g.type} className="mb-3">
            <div className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">
              <DynIcon name={REQUEST_TYPES[g.type].icon} size={12} />
              {REQUEST_TYPES[g.type].label}
            </div>
            {g.rules.length === 0 && <div className="px-2 py-1 text-xs text-ink-3">No rules — default: direct manager</div>}
            {g.rules.map((r, i) => (
              <div key={r.id} className={cn('group flex items-start gap-2 rounded-lg px-2 py-1.5', r.id === selectedId ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-slate-50')}>
                <button type="button" onClick={() => select(r.id)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-1.5">
                    <span className="tabular flex h-4 min-w-4 items-center justify-center rounded bg-slate-200 px-1 text-[10px] font-semibold text-ink-2">{i + 1}</span>
                    <span className={cn('truncate text-[13px] font-medium', !r.isActive && 'text-ink-3 line-through')}>{r.name}</span>
                  </div>
                  <div className="truncate pl-5 text-[11px] text-ink-3">
                    {describeConditions(r.conditions, r.combinator, fieldLabels(r.requestType))} · {r.levels.length} level{r.levels.length > 1 ? 's' : ''}
                  </div>
                </button>
                <div className="flex shrink-0 items-center">
                  <IconButton icon={ArrowUp} label="Evaluate earlier" size="xs" disabled={!canManage || i === 0 || dirty} onClick={() => reorder(r, -1)} />
                  <IconButton icon={ArrowDown} label="Evaluate later" size="xs" disabled={!canManage || i === g.rules.length - 1 || dirty} onClick={() => reorder(r, 1)} />
                  <Switch size="sm" checked={r.isActive} disabled={!canManage} onChange={(v) => toggleActive(r, v)} />
                </div>
              </div>
            ))}
          </div>
        ))}
      </Panel>

      {!draft || !saved ? (
        <Panel>
          <EmptyState icon={GitBranch} title="Select a rule" />
        </Panel>
      ) : (
        <RuleEditor draft={draft} setDraft={setDraft} saved={saved} dirty={dirty} readOnly={!canManage} onSave={save} onDuplicate={duplicate} onDelete={remove} />
      )}

      <NewRuleDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); select(id); }} />
    </div>
  );
}

function RuleEditor({ draft, setDraft, saved, dirty, readOnly, onSave, onDuplicate, onDelete }: { draft: ApprovalRule; setDraft: (fn: (d: ApprovalRule | null) => ApprovalRule | null) => void; saved: ApprovalRule; dirty: boolean; readOnly: boolean; onSave: () => void; onDuplicate: () => void; onDelete: () => void }) {
  const ws = useWorkspace();
  const update = (patch: Partial<ApprovalRule>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const ctxFields = REQUEST_TYPES[draft.requestType].contextFields;
  const compiled = compileConditions(draft.conditions, draft.combinator);
  const setLevels = (levels: ApprovalLevelDef[]) => update({ levels });
  const roles = ws.roles.filter((r) => r.isActive);
  const employees = ws.employees.filter((e) => e.status === 'ACTIVE');

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="truncate text-[15px] font-semibold">{draft.name || 'Untitled rule'}</h2>
            <Badge tone="neutral">{REQUEST_TYPES[draft.requestType].label}</Badge>
            {saved.isActive ? <Badge tone="green" dot>Active</Badge> : <Badge tone="neutral" dot>Disabled</Badge>}
            {dirty && <Badge tone="amber" dot>Unsaved</Badge>}
          </div>
          <div className="text-xs text-ink-3">Updated {fmtDateTime(saved.updatedAt)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={Undo2} disabled={!dirty} onClick={() => setDraft(() => structuredClone(saved))}>
            Discard
          </Button>
          <Button size="sm" icon={Copy} disabled={readOnly} onClick={onDuplicate}>
            Duplicate
          </Button>
          <Button size="sm" icon={Trash2} variant="ghost" className="text-red-600 hover:bg-red-50" disabled={readOnly} onClick={onDelete}>
            Delete
          </Button>
          <Button size="sm" variant="primary" icon={Save} disabled={!dirty || readOnly} onClick={onSave}>
            Save rule
          </Button>
        </div>
      </div>

      <Panel title="Rule" bodyClassName="p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={draft.name} disabled={readOnly} onChange={(e) => update({ name: e.target.value })} />
          </Field>
          <Field label="Request type">
            <Select value={draft.requestType} disabled={readOnly} onChange={(v) => update({ requestType: v as ApprovalRequestType, conditions: [] })} options={TYPES.map((t) => ({ value: t, label: REQUEST_TYPES[t].label }))} />
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <Textarea rows={2} value={draft.description} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} />
          </Field>
        </div>
      </Panel>

      <Panel
        title="When does this rule apply?"
        description="Conditions on request attributes. Empty = applies to every request of this type."
        actions={<Segmented size="sm" value={draft.combinator} onChange={(v) => !readOnly && update({ combinator: v })} options={[{ key: 'and', label: 'All (AND)' }, { key: 'or', label: 'Any (OR)' }]} />}
        bodyClassName="p-4 space-y-3"
      >
        {draft.conditions.map((c) => {
          const meta = ctxFields.find((f) => f.key === c.field);
          return (
            <div key={c.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_150px_1fr_auto]">
              <Select selectSize="sm" value={c.field} disabled={readOnly} onChange={(v) => update({ conditions: draft.conditions.map((x) => (x.id === c.id ? { ...x, field: v } : x)) })} options={ctxFields.map((f) => ({ value: f.key, label: f.label }))} placeholder="Attribute…" />
              <Select selectSize="sm" value={c.operator} disabled={readOnly} onChange={(v) => update({ conditions: draft.conditions.map((x) => (x.id === c.id ? { ...x, operator: v as ConditionRow['operator'] } : x)) })} options={OPS.filter((o) => meta?.kind === 'number' || ['==', '!=', 'in'].includes(o)).map((o) => ({ value: o, label: OP_LABEL[o] }))} />
              <Input inputSize="sm" value={c.value} disabled={readOnly} type={meta?.kind === 'number' && c.operator !== 'in' ? 'number' : 'text'} placeholder={c.operator === 'in' ? 'A, B, C' : 'Value'} onChange={(e) => update({ conditions: draft.conditions.map((x) => (x.id === c.id ? { ...x, value: e.target.value } : x)) })} />
              <IconButton icon={Trash2} label="Remove condition" size="sm" variant="danger" disabled={readOnly} onClick={() => update({ conditions: draft.conditions.filter((x) => x.id !== c.id) })} />
            </div>
          );
        })}
        <Button size="sm" icon={Plus} disabled={readOnly || ctxFields.length === 0} onClick={() => update({ conditions: [...draft.conditions, { id: uid('c'), field: ctxFields[0]?.key ?? '', operator: ctxFields[0]?.kind === 'number' ? '>' : '==', value: '' }] })}>
          Add condition
        </Button>
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-[13px]">
            <div className="text-[11px] font-medium text-ink-3 uppercase">Reads as</div>
            <div className="mt-0.5 font-medium text-ink">{describeConditions(draft.conditions, draft.combinator, fieldLabels(draft.requestType))}</div>
          </div>
          <div>
            <div className="mb-1 text-[11px] font-medium text-ink-3 uppercase">Compiled JSONLogic (approval_rules.condition)</div>
            <JsonBlock value={compiled} className="max-h-40 text-[11px]" />
          </div>
        </div>
      </Panel>

      <Panel
        title="Approval levels"
        description="Executed in order; each level must complete before the next starts."
        actions={
          <Button size="sm" icon={Plus} disabled={readOnly || draft.levels.length >= 6} onClick={() => setLevels([...draft.levels, { id: uid('lvl'), levelNo: draft.levels.length + 1, approverType: 'BACK_TRAVERSAL', upLevels: Math.min(6, draft.levels.length + 1), quorum: 'ANY', slaHours: 24, onSlaBreach: 'ESCALATE_NEXT' }])}>
            Add level
          </Button>
        }
        bodyClassName="p-4 space-y-3"
      >
        {draft.levels.length === 0 && <Callout tone="warning">No levels — add at least one.</Callout>}
        {draft.levels.map((l, i) => {
          const patch = (p: Partial<ApprovalLevelDef>) => setLevels(draft.levels.map((x) => (x.id === l.id ? { ...x, ...p } : x)));
          return (
            <div key={l.id} className="rounded-lg border border-line p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-brand-contrast">{i + 1}</span>
                  <span className="text-[13px] font-semibold">Level {i + 1}</span>
                </div>
                <div className="flex items-center gap-1">
                  <IconButton icon={ArrowUp} label="Move up" size="xs" disabled={readOnly || i === 0} onClick={() => { const a = draft.levels.slice(); [a[i - 1], a[i]] = [a[i], a[i - 1]]; setLevels(a); }} />
                  <IconButton icon={ArrowDown} label="Move down" size="xs" disabled={readOnly || i === draft.levels.length - 1} onClick={() => { const a = draft.levels.slice(); [a[i + 1], a[i]] = [a[i], a[i + 1]]; setLevels(a); }} />
                  <IconButton icon={Trash2} label="Remove level" size="xs" variant="danger" disabled={readOnly} onClick={() => setLevels(draft.levels.filter((x) => x.id !== l.id))} />
                </div>
              </div>
              <Segmented
                size="sm"
                className="mb-3"
                value={l.approverType}
                onChange={(v) => !readOnly && patch({ approverType: v, upLevels: v === 'BACK_TRAVERSAL' ? Math.max(1, l.upLevels) : l.upLevels })}
                options={[
                  { key: 'BACK_TRAVERSAL', label: 'Hierarchy', icon: Network },
                  { key: 'ROLE', label: 'Role', icon: Users },
                  { key: 'SPECIFIC_USER', label: 'Named users', icon: UserRoundCheck },
                ]}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {l.approverType === 'BACK_TRAVERSAL' && (
                  <Field label="Reporting levels up" hint={l.upLevels === 1 ? 'Direct manager’s node' : `${l.upLevels} levels above the requester`}>
                    <NumberInput value={l.upLevels} min={1} max={6} disabled={readOnly} onChange={(v) => patch({ upLevels: Math.max(1, Math.min(6, v ?? 1)) })} />
                  </Field>
                )}
                {l.approverType === 'ROLE' && (
                  <Field label="Role">
                    <Select value={l.roleId ?? ''} disabled={readOnly} onChange={(v) => patch({ roleId: v })} options={roles.map((r) => ({ value: r.id, label: r.name }))} placeholder="Choose role…" />
                  </Field>
                )}
                {l.approverType === 'SPECIFIC_USER' && (
                  <Field label="Approvers" className="sm:col-span-2">
                    <MultiSelect value={l.userIds ?? []} onChange={(v) => !readOnly && patch({ userIds: v })} options={employees.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} placeholder="Select people…" />
                  </Field>
                )}
                <Field label="Quorum" hint={l.quorum === 'ANY' ? 'First approval completes the level' : 'Every approver must approve'}>
                  <Segmented size="sm" value={l.quorum} onChange={(v) => !readOnly && patch({ quorum: v })} options={[{ key: 'ANY', label: 'ANY' }, { key: 'ALL', label: 'ALL' }]} />
                </Field>
                <Field label="SLA">
                  <NumberInput value={l.slaHours} min={1} unit="hours" disabled={readOnly} onChange={(v) => patch({ slaHours: Math.max(1, v ?? 24) })} />
                </Field>
                <Field label="On SLA breach">
                  <Select value={l.onSlaBreach} disabled={readOnly} onChange={(v) => patch({ onSlaBreach: v as ApprovalLevelDef['onSlaBreach'] })} options={BREACH} />
                </Field>
              </div>
            </div>
          );
        })}
      </Panel>

      <Panel title="Options" bodyClassName="p-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Switch checked={draft.allowDelegation} disabled={readOnly} onChange={(v) => update({ allowDelegation: v })} label="Allow delegation" description="Approvers on leave are replaced by their active delegate" />
        <Switch checked={draft.fallbackToOrgAdmin} disabled={readOnly} onChange={(v) => update({ fallbackToOrgAdmin: v })} label="Fallback to Org Admin" description="If a level resolves to nobody (vacant node), route to Org Admin" />
        <Switch checked={draft.isActive} disabled={readOnly} onChange={(v) => update({ isActive: v })} label="Rule active" description="Disabled rules are skipped during matching" />
      </Panel>
    </div>
  );
}

function NewRuleDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const ws = useWorkspace();
  const [type, setType] = useState<ApprovalRequestType>('EXPENSE');
  const [name, setName] = useState('');
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  const create = () => {
    const maxPri = Math.max(0, ...ws.approvalRules.filter((r) => r.requestType === type).map((r) => r.priority));
    const rule: ApprovalRule = {
      id: uid('rule'),
      name: name.trim(),
      requestType: type,
      description: '',
      combinator: 'and',
      conditions: [],
      condition: null,
      priority: maxPri + 10,
      levels: [{ id: uid('lvl'), levelNo: 1, approverType: 'BACK_TRAVERSAL', upLevels: 1, quorum: 'ANY', slaHours: 24, onSlaBreach: 'ESCALATE_NEXT' }],
      allowDelegation: true,
      fallbackToOrgAdmin: true,
      isActive: true,
      updatedAt: nowISO(),
    };
    const ok = mutateWs((w) => void w.approvalRules.push(rule), { config: { area: 'APPROVALS', summary: `Created rule “${rule.name}”` }, audit: { module: 'Approval Rules', action: 'approval_rule.created', target: rule.name } });
    if (ok) {
      toast.success('Rule created', 'It is evaluated after existing rules of this type — reorder if needed.');
      onCreated(rule.id);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="New approval rule" icon={GitBranch} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={name.trim().length < 3} onClick={create}>Create</Button></>}>
      <div className="space-y-4">
        <Field label="Request type">
          <Select value={type} onChange={(v) => setType(v as ApprovalRequestType)} options={TYPES.map((t) => ({ value: t, label: REQUEST_TYPES[t].label }))} />
        </Field>
        <Field label="Rule name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Claims with policy violations" />
        </Field>
      </div>
    </Dialog>
  );
}

/* ================================================================== tester */
function RouteTester() {
  const ws = useWorkspace();
  const employees = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE').sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees]);
  const defaultRequester = useMemo(() => {
    const deep = employees.map((e) => ({ e, n: managerChain(ws, e.id).length })).sort((a, b) => b.n - a.n)[0];
    return deep?.e.id ?? employees[0]?.id ?? '';
  }, [employees, ws]);
  const [type, setType] = useState<ApprovalRequestType>('EXPENSE');
  const [requesterId, setRequesterId] = useState(defaultRequester);
  const [ctx, setCtx] = useState<Record<string, string>>({ amount: '7200', violations: '1', grade: 'G2', days: '4', leaveType: 'CL', category: 'A', stops: '24', priority: 'URGENT', distanceM: '450', daysAgo: '2', customerType: '' });

  const context = useMemo(() => {
    const out: Record<string, string | number> = {};
    for (const f of REQUEST_TYPES[type].contextFields) {
      const raw = ctx[f.key] ?? '';
      out[f.key] = f.kind === 'number' ? Number(raw || 0) : raw;
    }
    return out;
  }, [ctx, type]);

  const rules = ws.approvalRules.filter((r) => r.requestType === type).sort((a, b) => a.priority - b.priority);
  const trace = rules.map((r) => ({ r, result: r.isActive ? truthy(r.condition, context) : null }));
  const matched = trace.find((t) => t.result)?.r;
  const chain = useMemo(() => (requesterId ? managerChain(ws, requesterId) : []), [ws, requesterId]);
  const now = nowISO();
  const steps = useMemo(() => {
    if (!requesterId) return [];
    const base = matched && !matched.allowDelegation ? { ...ws, delegations: [] } : ws;
    return buildRoute(base, matched, requesterId, type, now);
  }, [ws, matched, requesterId, type]); // eslint-disable-line react-hooks/exhaustive-deps
  const requester = ws.employees.find((e) => e.id === requesterId);
  const fake: ApprovalRequest = { id: 'test', code: 'TEST', type, refId: '', title: 'Test request', summary: '', requesterId, context, ruleId: matched?.id, ruleName: matched?.name, status: 'PENDING', currentStep: 0, steps, createdAt: now, updatedAt: now, history: [] };
  const usedNodes = new Set(steps.map((s) => s.nodeName).filter(Boolean));
  const totalSla = steps.reduce((a, s) => a + s.slaHours, 0);
  const today = todayISO();
  const delegatedFrom = (id: string) => ws.delegations.find((d) => d.active && d.fromUserId === id && d.startsOn <= today && d.endsOn >= today && (d.types === 'ALL' || d.types.includes(type)));

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <Panel title="Test request" description="Simulates how the engine would route a new request — nothing is submitted." bodyClassName="p-4 space-y-4">
        <Field label="Request type">
          <Select value={type} onChange={(v) => setType(v as ApprovalRequestType)} options={TYPES.map((t) => ({ value: t, label: REQUEST_TYPES[t].label }))} />
        </Field>
        <Field label="Requester" hint={requester ? `${requester.designation} · ${chain.length} reporting level${chain.length === 1 ? '' : 's'} above` : undefined}>
          <Select value={requesterId} onChange={setRequesterId} options={employees.map((e) => ({ value: e.id, label: `${e.fullName} — ${e.designation}` }))} />
        </Field>
        {REQUEST_TYPES[type].contextFields.map((f) => (
          <Field key={f.key} label={f.label}>
            <Input type={f.kind === 'number' ? 'number' : 'text'} value={ctx[f.key] ?? ''} onChange={(e) => setCtx((c) => ({ ...c, [f.key]: e.target.value }))} />
          </Field>
        ))}
      </Panel>

      <div className="min-w-0 space-y-4">
        <Panel title="1 · Rule evaluation" description="Active rules in priority order — the first whose condition is true is used.">
          {trace.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-ink-3">No rules for this type — the default route (direct manager, 24h) applies.</p>
          ) : (
            <ul className="divide-y divide-line">
              {trace.map(({ r, result }, i) => {
                const isMatch = r.id === matched?.id;
                return (
                  <li key={r.id} className={cn('flex flex-wrap items-center gap-3 px-4 py-2', isMatch && 'bg-emerald-50/60')}>
                    <span className="tabular w-5 text-xs text-ink-3">#{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium">{r.name}</div>
                      <div className="text-xs text-ink-3">{describeConditions(r.conditions, r.combinator, fieldLabels(type))}</div>
                    </div>
                    {result === null ? <Badge tone="neutral">Disabled</Badge> : isMatch ? <Badge tone="green" icon={<CheckCircle2 size={11} />}>Matched</Badge> : result ? <Badge tone="sky">True — lower priority</Badge> : <Badge tone="neutral" icon={<XCircle size={11} />}>No match</Badge>}
                  </li>
                );
              })}
            </ul>
          )}
          {!matched && trace.length > 0 && <div className="border-t border-line px-4 py-2 text-xs text-amber-700">No rule matched — the engine falls back to the default direct-manager route.</div>}
          {matched && !matched.allowDelegation && <div className="border-t border-line px-4 py-2 text-xs text-ink-3">Delegation is disabled for this rule — original approvers are kept.</div>}
        </Panel>

        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          <Panel title="2 · Requester’s reporting chain" description="Back-traversal: each ancestor node with people is one reporting level.">
            {chain.length === 0 ? (
              <EmptyState icon={Network} title="No reporting chain" description="The requester has no node or no staffed ancestors — levels resolve via fallback." compact />
            ) : (
              <ol className="space-y-0 p-4">
                <li className="flex items-center gap-2 pb-3 text-[13px]">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-[11px] font-semibold text-blue-700">0</span>
                  <span className="font-medium">{requester?.fullName}</span>
                  <span className="text-xs text-ink-3">(requester)</span>
                </li>
                {chain.map((c) => (
                  <li key={c.node.id} className={cn('ml-3 border-l-2 pb-3 pl-4', usedNodes.has(c.node.name) ? 'border-brand-500' : 'border-line')}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-100 px-1 text-[11px] font-semibold text-ink-2">{c.distance}</span>
                      <span className="font-medium">{c.node.name}</span>
                      <span className="text-xs text-ink-3">{levelById(ws, c.node.levelId)?.levelName}</span>
                      {usedNodes.has(c.node.name) && <Badge tone="blue">Used by route</Badge>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.users.map((u) => {
                        const d = delegatedFrom(u.id);
                        return (
                          <span key={u.id} className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-xs">
                            {u.fullName}
                            {d && <span className="text-violet-700">→ delegates to {empName(ws, d.toUserId)}</span>}
                          </span>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel title="3 · Resolved route" description={steps.length ? `${steps.length} level${steps.length > 1 ? 's' : ''} · total SLA ${totalSla}h · rule “${matched?.name ?? 'Default: direct manager'}”` : 'No approvers resolved'} bodyClassName="p-4">
            {steps.length === 0 ? <Callout tone="success">No approver could be resolved and fallback is off — the request would be auto-approved by policy.</Callout> : <ApprovalRoute ws={ws} req={fake} />}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== delegations */
function delegationStatus(d: Delegation): { label: string; tone: 'green' | 'sky' | 'neutral' | 'amber' } {
  const t = todayISO();
  if (!d.active) return { label: 'Ended', tone: 'neutral' };
  if (d.endsOn < t) return { label: 'Expired', tone: 'neutral' };
  if (d.startsOn > t) return { label: 'Scheduled', tone: 'sky' };
  return { label: 'Active', tone: 'green' };
}

function DelegationsTab() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const canManage = (perms.has('approval.delegation.manage') || perms.has('approval.rule.manage')) && !block;
  const [open, setOpen] = useState(false);
  const pendingFor = (userId: string) => ws.approvals.filter((a) => a.status === 'PENDING' && a.steps[a.currentStep]?.approverIds.includes(userId)).length;

  const end = async (d: Delegation) => {
    if (!(await confirm({ title: 'End this delegation?', message: `${empName(ws, d.toUserId)} will stop receiving ${empName(ws, d.fromUserId)}'s approvals for new requests.`, confirmLabel: 'End delegation' }))) return;
    const ok = mutateWs(
      (w) => {
        const x = w.delegations.find((y) => y.id === d.id);
        if (x) x.active = false;
      },
      { audit: { module: 'Approval Rules', action: 'delegation.ended', target: `${empName(ws, d.fromUserId)} → ${empName(ws, d.toUserId)}` } },
    );
    if (ok) toast.success('Delegation ended');
  };

  const columns: Column<Delegation>[] = [
    { key: 'from', header: 'Approver (away)', cell: (d) => <EmployeeCell ws={ws} id={d.fromUserId} />, sortValue: (d) => empName(ws, d.fromUserId) },
    { key: 'to', header: 'Delegate', cell: (d) => <EmployeeCell ws={ws} id={d.toUserId} />, sortValue: (d) => empName(ws, d.toUserId) },
    { key: 'period', header: 'Period', cell: (d) => `${fmtDate(d.startsOn)} – ${fmtDate(d.endsOn)}`, sortValue: (d) => d.startsOn },
    { key: 'types', header: 'Request types', cell: (d) => (d.types === 'ALL' ? 'All types' : d.types.map((t) => REQUEST_TYPES[t].label).join(', ')), hideBelow: 'lg' },
    { key: 'reason', header: 'Reason', cell: (d) => <span className="text-ink-2">{d.reason}</span>, hideBelow: 'xl', sortable: false },
    { key: 'pending', header: 'Pending now', align: 'right', cell: (d) => pendingFor(d.fromUserId), sortValue: (d) => pendingFor(d.fromUserId), hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (d) => { const s = delegationStatus(d); return <Badge tone={s.tone} dot>{s.label}</Badge>; }, sortValue: (d) => delegationStatus(d).label },
    { key: 'act', header: '', sortable: false, align: 'right', cell: (d) => (d.active && d.endsOn >= todayISO() ? <Button size="xs" disabled={!canManage} onClick={() => end(d)}>End</Button> : null) },
  ];

  return (
    <Panel
      title="Approval delegations"
      description="While a delegation is active, new approval steps resolved to the approver go to the delegate instead (shown as “delegate of …” on the route)."
      actions={
        <Button size="sm" variant="primary" icon={Plus} disabled={!canManage} onClick={() => setOpen(true)}>
          New delegation
        </Button>
      }
    >
      <DataTable rows={ws.delegations.slice().sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))} columns={columns} rowKey={(d) => d.id} emptyTitle="No delegations" emptyDescription="Create one when an approver goes on leave." />
      <NewDelegationDialog open={open} onClose={() => setOpen(false)} />
    </Panel>
  );
}

function NewDelegationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const employees = ws.employees.filter((e) => e.status === 'ACTIVE').sort((a, b) => a.fullName.localeCompare(b.fullName));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [start, setStart] = useState(todayISO());
  const [endOn, setEndOn] = useState(addDays(todayISO(), 5));
  const [all, setAll] = useState(true);
  const [types, setTypes] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) {
      setFrom('');
      setTo('');
      setReason('');
      setStart(todayISO());
      setEndOn(addDays(todayISO(), 5));
    }
  }, [open]);
  const overlap = ws.delegations.some((d) => d.active && d.fromUserId === from && d.startsOn <= endOn && d.endsOn >= start);
  const error = from && to && from === to ? 'Approver and delegate must differ' : endOn < start ? 'End date is before start date' : overlap ? 'This approver already has an active delegation in that period' : null;
  const valid = from && to && !error && reason.trim().length >= 3 && (all || types.length > 0);
  const create = () => {
    const d: Delegation = { id: uid('dlg'), fromUserId: from, toUserId: to, startsOn: start, endsOn: endOn, types: all ? 'ALL' : (types as ApprovalRequestType[]), reason: reason.trim(), active: true };
    const ok = mutateWs((w) => void w.delegations.unshift(d), { audit: { module: 'Approval Rules', action: 'delegation.created', target: `${empName(ws, from)} → ${empName(ws, to)}`, after: { startsOn: start, endsOn: endOn, types: d.types } } });
    if (ok) {
      toast.success('Delegation created', 'Applies to approval steps resolved from now on.');
      onClose();
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="New delegation" icon={Users} size="lg" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={create}>Create delegation</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Approver going away" required>
          <Select value={from} onChange={setFrom} placeholder="Select…" options={employees.map((e) => ({ value: e.id, label: `${e.fullName} — ${e.designation}` }))} />
        </Field>
        <Field label="Delegate to" required>
          <Select value={to} onChange={setTo} placeholder="Select…" options={employees.filter((e) => e.id !== from).map((e) => ({ value: e.id, label: `${e.fullName} — ${e.designation}` }))} />
        </Field>
        <Field label="From">
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="date" value={endOn} onChange={(e) => setEndOn(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Switch checked={all} onChange={setAll} label="All request types" />
          {!all && <MultiSelect className="mt-2" value={types} onChange={setTypes} options={TYPES.map((t) => ({ value: t, label: REQUEST_TYPES[t].label }))} placeholder="Choose request types…" />}
        </div>
        <Field label="Reason" required className="sm:col-span-2">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. On annual leave" />
        </Field>
      </div>
      {error && <Callout tone="danger" className="mt-4">{error}</Callout>}
    </Dialog>
  );
}
