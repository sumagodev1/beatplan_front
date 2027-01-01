/**
 * Organization → Approval rules (PHASE6_CONTRACT §5 / §11.6): rules per entity with triggers (the workflow's
 * transition actions), a JSONLogic condition over the record (+ state, requester, today), a priority (highest wins,
 * then key), 1–N steps (N = the plan's `max_approval_levels`, at most 15; N levels up / role at the nearest ancestor / named people; ANY or ALL; SLA, reminders,
 * escalation), delegation and the self-approval policy. Draft → publish (version n+1; pending requests keep theirs),
 * activate / deactivate, versions. The Rule tester runs the server's matching and routing on a sample record and
 * shows every candidate with its reason and who would approve each step now — with why.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, FlaskConical, GitBranch, History, Plus, Power, Rocket, Save, Trash2, Undo2, X } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, Checkbox, EmptyState, Field, IconButton, Input, NumberInput, PageHeader, SearchInput, Select, Tabs, type TabItem } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { ConditionEditor, describeCondition, varKind, type ConditionVar } from '@/features/forms/ConditionEditor';
import { FormRenderer, type Values } from '@/features/forms/FormRenderer';
import type { FormSchema, Logic } from '@/features/forms/engine';
import { rbacApi } from '@/features/rbac/api';
import { candidateText, reasonText, viaText } from '@/features/approvals/reason';
import { toast } from '@/store/toast';
import { cn } from '@/lib/utils';
import { approvalsApi, entitiesApi, rulesApi, workflowsApi } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { ProblemList, loadOptions, problemDetails } from './publish';
import { DiscardDialog, useUnsavedGuard } from './unsaved';
import { useUserNames } from './userNames';
import { DEFAULT_APPROVAL_LEVELS, MAX_RULE_STEPS, validateRule } from './rules';
import { useOrgEntitlements } from '@/features/platform/orgEntitlements';
import { ApiError } from '@/api/errors';
import type { TenantEntitlements } from '@/features/platform/schemas';
import { fieldLabel } from './display';
import { UserPicker } from './RecordsWorkspace';
import { DefStatusBadge, Gate, LabelsFields, keyFromLabel, labelsBody, labelsDraft, type LabelsDraft } from './ui';
import { ESCALATIONS, RULE_KEY_RE, type Route, type RuleDefinition, type RuleDetail, type RuleStep, type RuleSummary, type RuleTestResult } from './schemas';
import { formatOrgDateTime } from '@/lib/orgFormat';

type TabKey = 'rules' | 'tester' | 'settings';
/** Starting values of a new step in the editor (UI defaults the admin edits before saving — not business rules, L2). */
const NEW_STEP: RuleStep = { route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', slaHours: 24, reminderHours: [], escalation: 'NEXT_LEVEL' };
const BLANK: RuleDefinition = { triggerActions: [], condition: null, priority: 0, treeKey: 'ORG_REPORTING', steps: [NEW_STEP], delegationAllowed: true, selfApproval: 'FORBIDDEN' };

/**
 * §11.9.5 approval levels a rule may have: the plan limit `max_approval_levels` from the organization's entitlements
 * (absent → 5, unlimited → the contract ceiling 15); null = not known here (the server still refuses with 409).
 */
export function planApprovalLevels(e: Pick<TenantEntitlements, 'items'> | null | undefined): number | null {
  if (!e) return null;
  const item = e.items.find((i) => i.key === 'max_approval_levels');
  if (!item) return DEFAULT_APPROVAL_LEVELS;
  if (item.limit === null) return MAX_RULE_STEPS;
  return Math.min(Math.max(item.limit, 1), MAX_RULE_STEPS);
}
/** The limit a 409 QUOTA_EXCEEDED max_approval_levels answer names (null = another error). */
export function quotaLevelsOf(e: unknown): number | null {
  if (!(e instanceof ApiError) || e.code !== 'QUOTA_EXCEEDED') return null;
  const d = (e.details ?? {}) as { key?: unknown; limit?: unknown };
  return d.key === 'max_approval_levels' && typeof d.limit === 'number' ? d.limit : null;
}

/** The definition as the server takes it (no null condition). */
function body(d: RuleDefinition): RuleDefinition {
  const { condition, ...rest } = d;
  return (condition === null || condition === undefined ? rest : { ...rest, condition }) as RuleDefinition;
}

/** Entity key → its name (codes only in tooltips). */
function useEntityNames(): (key: string) => string {
  const perms = useStudioPerms();
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  return useCallback((key: string) => labelOf(entities.data?.find((e) => e.key === key)?.labels, key), [entities.data]);
}

export function ApprovalRulesWorkspace() {
  const perms = useStudioPerms();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as TabKey;
  const tab: TabKey = raw === 'tester' || raw === 'settings' ? raw : 'rules';
  const testRule = params.get('testRule');
  const setTab = (k: TabKey) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', k); return n; }, { replace: true });
  const list = useStudioCached('rules', () => rulesApi.list(), perms.ruleManage);
  const items: TabItem<TabKey>[] = [
    { key: 'rules', label: t('ar.tab.rules'), count: list.data?.length },
    { key: 'tester', label: t('ar.tab.tester') },
    { key: 'settings', label: t('ar.tab.settings') },
  ];
  return (
    <Gate allowed={perms.ruleManage} permission="approval.rule.manage">
      <PageHeader icon={GitBranch} title={t('ar.title')} description={t('ar.subtitle')} />
      <Tabs items={items} value={tab} onChange={setTab} className="mb-4" />
      {tab === 'rules' ? <RulesTab list={list} /> : tab === 'settings' ? <ApprovalSettingsPanel /> : <RuleTester key={testRule ?? ''} rules={list.data ?? []} initialRule={testRule} />}
    </Gate>
  );
}

function RulesTab({ list }: { list: ReturnType<typeof useStudioCached<RuleSummary[]>> }) {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const create = useDialog();
  const selected = params.get('rule') ?? list.data?.[0]?.key ?? null;
  const select = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('rule', k); return n; }, { replace: true });
  const entityName = useEntityNames();
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingState />;
  const needle = q.trim().toLowerCase();
  const shown = list.data.filter((r) => !needle || r.key.includes(needle) || r.entityKey.includes(needle) || entityName(r.entityKey).toLowerCase().includes(needle) || labelOf(r.labels, r.key).toLowerCase().includes(needle));
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button icon={Plus} onClick={() => create.open(true)} data-testid="ar-new">{t('ar.new')}</Button>
      </div>
      {!list.data.length ? (
        <EmptyState icon={GitBranch} title={t('ar.none')} description={t('ar.noneBody')} />
      ) : (
        <div className="grid gap-4 2xl:grid-cols-[260px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="border-b border-line p-3"><SearchInput value={q} onChange={setQ} placeholder={t('st.search')} /></div>
            <ul className="flex max-h-[40vh] flex-wrap gap-1 overflow-y-auto p-1 2xl:block 2xl:max-h-[70vh]" aria-label={t('ar.title')} data-testid="ar-list">
              {shown.map((r) => (
                <li key={r.key}>
                  <button type="button" onClick={() => select(r.key)} aria-current={r.key === selected ? 'true' : undefined} className={cn('w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-2', r.key === selected && 'bg-brand-50')} data-testid={`ar-item-${r.key}`}>
                    <span className="block truncate text-sm font-medium text-ink-1">{labelOf(r.labels, r.key)}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                      <DefStatusBadge status={r.status} />
                      {r.hasDraftChanges && r.publishedVersion && <Badge tone="amber">{t('st.draft')}</Badge>}
                      <span title={r.entityKey}>{entityName(r.entityKey)}</span>
                      <span>{t('ar.priorityShort', { n: r.priority })}</span>
                      {r.pendingRequests > 0 && <span>{t('ar.pending', { n: r.pendingRequests })}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected && <RuleEditor key={selected} ruleKey={selected} />}
        </div>
      )}
      {create.isOpen && <NewRuleDialog onClose={create.close} onCreated={(k) => { create.close(); select(k); }} />}
    </>
  );
}

/* ---------------- entity context: fields (condition vars) + workflow actions (triggers) ---------------- */
function useEntityContext(entityKey: string | null) {
  const perms = useStudioPerms();
  // a rule can also stand on work of the product itself (leave, attendance corrections); only own record types have a definition to read
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  const own = Boolean(entityKey) && (entities.data ?? []).some((e) => e.key === entityKey);
  const entity = useStudioCached(`entity:${entityKey}`, () => entitiesApi.get(entityKey!), own && perms.entityManage);
  const def = entity.data?.published ?? entity.data?.draft ?? null;
  const wfKey = def?.workflowKey ?? null;
  const wf = useStudioCached(`wf:${wfKey}`, () => workflowsApi.get(wfKey!), Boolean(wfKey) && perms.workflowManage);
  return useMemo(() => {
    const schema = (def?.schema ?? null) as FormSchema | null;
    const spec = wf.data?.published ?? wf.data?.draft ?? null;
    const states = (spec?.states ?? []).map((s) => ({ value: s.code, label: labelOf(s.labels, s.code) }));
    const actions = [...new Set((spec?.transitions ?? []).map((x) => x.action))].map((a) => {
      const trs = spec!.transitions.filter((x) => x.action === a);
      const tr = trs[0];
      // the same action from several states: say where it goes, so two "Submit"s can be told apart
      const where = [...new Set(trs.map((x) => labelOf(spec!.states.find((st) => st.code === x.to)?.labels, x.to)))].join(', ');
      return { value: a, label: labelOf(tr.labels, a), detail: where };
    });
    const fieldVars: ConditionVar[] = (schema?.fields ?? [])
      .filter((f) => !['section', 'repeat', 'photo', 'file', 'signature', 'geo'].includes(f.type))
      .map((f) => ({ path: f.key, label: fieldLabel(f), kind: varKind(f.type), options: Array.isArray(f.options) ? f.options.map((o) => ({ value: o.value, label: labelOf(o.labels, o.value) })) : undefined, optionSource: typeof f.options === 'string' ? f.options : undefined }));
    const vars: ConditionVar[] = [...fieldVars, { path: 'state', label: t('ar.var.state'), kind: states.length ? 'choice' : 'text', options: states }, { path: 'requester.id', label: t('ar.var.requester'), kind: 'text' }];
    return { schema, states, actions, vars, workflowKey: wfKey, loading: entities.loading || entity.loading || wf.loading };
  }, [def, wf.data, wfKey, entities.loading, entity.loading, wf.loading]);
}

function RuleEditor({ ruleKey }: { ruleKey: string }) {
  const d = useStudioCached(`rule:${ruleKey}`, () => rulesApi.get(ruleKey));
  if (d.error && !d.data) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <LoadingState />;
  return <RuleEditorLoaded key={d.data.version} rule={d.data} />;
}

function RuleEditorLoaded({ rule }: { rule: RuleDetail }) {
  const [def, setDef] = useState<RuleDefinition>(() => structuredClone(rule.draft));
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft(rule.labels));
  const [saveError, setSaveError] = useState<unknown>(null);
  const ctx = useEntityContext(rule.entityKey);
  const saveDlg = useDialog();
  const pubDlg = useDialog();
  const statusDlg = useDialog();
  const planLevels = planApprovalLevels(useOrgEntitlements((s) => s.data));
  // A 409 QUOTA_EXCEEDED (max_approval_levels) teaches the limit when the entitlements are not readable here.
  const [learnedLevels, setLearnedLevels] = useState<number | null>(null);
  const maxSteps = Math.min(learnedLevels ?? planLevels ?? MAX_RULE_STEPS, MAX_RULE_STEPS);
  const knownLimit = learnedLevels ?? planLevels;
  const issues = useMemo(() => validateRule(def, maxSteps), [def, maxSteps]);
  const dirty = JSON.stringify(body(def)) !== JSON.stringify(body(rule.draft)) || JSON.stringify(labelsBody(labels)) !== JSON.stringify(labelsBody(labelsDraft(rule.labels)));
  const guard = useUnsavedGuard(dirty);
  const discard = useDialog();
  const [, setParams] = useSearchParams();
  const entityName = useEntityNames();
  const roles = useAsync(() => rbacApi.roles(), []);
  const userIds = def.steps.flatMap((x) => (x.route.type === 'USERS' ? x.route.userIds : []));
  const names = useUserNames(userIds);
  const condLoader = useCallback((src: string) => loadOptions(src).then((rows) => rows.map((r) => ({ value: r.value, label: r.label }))), []);
  const actionName = (a: string) => ctx.actions.find((o) => o.value === a)?.label ?? a;
  const roleName = (k: string) => roles.data?.find((r) => r.key === k)?.name ?? k;
  /** §11.8.4 non-blocking warnings: a trigger action / condition field the entity's current workflow / schema lacks. */
  const warningText = (w: { code: string; params?: Record<string, unknown> }) => {
    const p = w.params ?? {};
    const name = String(p.action ?? p.field ?? p.key ?? '');
    if (w.code === 'UNKNOWN_ACTION') return t('ar.warn.UNKNOWN_ACTION', { name: name ? actionName(name) : '—' });
    if (w.code === 'UNKNOWN_FIELD') return t('ar.warn.UNKNOWN_FIELD', { name: name || '—' });
    return w.code;
  };
  /** Plain-language step ("Step 1: 1 level up · any one approves · 24 h"). */
  const stepText = (x: RuleStep, i: number) => {
    const r = x.route;
    const who = r.type === 'LEVELS_UP' ? t('ar.sum.levels', { n: r.levels }) : r.type === 'ROLE_AT_ANCESTOR' ? t('ar.sum.role', { role: roleName(r.roleKey) }) : t('ar.sum.users', { names: r.userIds.map((id) => names.get(id) ?? t('rec.unknownPerson')).join(', ') });
    return `${t('ar.stepN', { n: i + 1 })}: ${who} · ${t(`ar.mode.${x.mode}` as MessageKey)}${x.slaHours ? ` · ${t('rt.sla', { h: x.slaHours })}` : ''}`;
  };
  const pathLabel = (path: string) => {
    const st = /^definition\.steps\.(\d+)/.exec(path);
    if (st) return t('ar.path.step', { n: Number(st[1]) + 1 });
    if (path.startsWith('definition.condition')) return t('ar.path.condition');
    if (path.startsWith('definition.triggerActions')) return t('ar.path.triggers');
    if (path.startsWith('definition.priority')) return t('ar.path.priority');
    return null;
  };
  const set = (p: Partial<RuleDefinition>) => setDef((x) => ({ ...x, ...p }));
  const setStep = (i: number, p: Partial<RuleStep>) => set({ steps: def.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const moveStep = (i: number, by: -1 | 1) => {
    const steps = [...def.steps];
    [steps[i], steps[i + by]] = [steps[i + by], steps[i]];
    set({ steps });
  };
  const triggerOpts: { value: string; label: string; detail: string }[] = [...ctx.actions, ...def.triggerActions.filter((a) => !ctx.actions.some((o) => o.value === a)).map((a) => ({ value: a, label: a, detail: '' }))];
  const [extraAction, setExtraAction] = useState('');
  return (
    <div className="min-w-0 space-y-3" data-testid="ar-editor">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink-1">{labelOf(rule.labels, rule.key)}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
              <span className="font-mono">{rule.key}</span>
              <DefStatusBadge status={rule.status} />
              {rule.publishedVersion ? <Badge>{t('st.version', { n: rule.publishedVersion })}</Badge> : null}
              {rule.hasDraftChanges && <Badge tone="amber">{t('fb.unpublishedDraft')}</Badge>}
              <span title={rule.entityKey}>{t('ar.forEntity', { entity: entityName(rule.entityKey) })}</span>
              {rule.pendingRequests > 0 && <span>{t('ar.pending', { n: rule.pendingRequests })}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dirty && <Button variant="ghost" icon={Undo2} onClick={() => discard.open(true)} data-testid="ar-discard">{t('tm.discard')}</Button>}
            <Button variant="secondary" icon={Save} disabled={!dirty || issues.length > 0} title={issues.length ? t('fb.fixFirst') : undefined} onClick={() => saveDlg.open(true)} data-testid="ar-save">{t('fb.saveDraft')}</Button>
            <Button variant="primary" icon={Rocket} disabled={dirty || !rule.hasDraftChanges} title={dirty ? t('fb.saveFirst') : undefined} onClick={() => pubDlg.open(true)} data-testid="ar-publish">{t('pub.confirm')}</Button>
            {rule.publishedVersion !== null && (
              <Button variant="ghost" icon={Power} onClick={() => statusDlg.open(true)} data-testid="ar-toggle">{rule.status === 'ACTIVE' ? t('ms.deactivate') : t('ms.activate')}</Button>
            )}
          </div>
        </div>
        {dirty && <p className="mt-2 text-xs text-amber-800">{t('fb.unsaved')}</p>}
        {issues.length > 0 && <Callout tone="warning" className="mt-2" title={t('ar.issues')}><ProblemList details={issues} testId="ar-issues" pathLabel={pathLabel} /></Callout>}
        {rule.warnings.length > 0 && (
          <div className="mt-2" data-testid="ar-warnings">
            <Callout tone="info" title={t('ar.warnings')}>
              <ul className="list-disc pl-4 text-xs">
                {rule.warnings.map((w, i) => (
                  <li key={i} title={w.path}>{warningText(w)}</li>
                ))}
              </ul>
            </Callout>
          </div>
        )}
      </Card>

      <Card className="space-y-4">
        <LabelsFields label={t('ar.name')} value={labels} onChange={setLabels} testId="ar-labels" />
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('ar.triggers')}</legend>
          <p className="mb-2 text-xs text-ink-3">{ctx.workflowKey ? t('ar.triggersHint', { wf: ctx.workflowKey }) : t('ar.noWorkflow')}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1" data-testid="ar-triggers">
            {triggerOpts.map((o) => (
              <span key={o.value} title={o.value}>
                <Checkbox checked={def.triggerActions.includes(o.value)} onChange={(v) => set({ triggerActions: v ? [...def.triggerActions, o.value] : def.triggerActions.filter((x) => x !== o.value) })} label={o.detail ? t('ar.actionTo', { action: o.label, to: o.detail }) : o.label} />
              </span>
            ))}
            {!triggerOpts.length && <p className="text-xs text-ink-3">{t('ar.noActions')}</p>}
          </div>
          <details className="mt-2" open={!ctx.workflowKey || undefined}>
            <summary className="cursor-pointer text-xs text-ink-3">{t('ar.otherAction')}</summary>
            <p className="mt-1 text-xs text-ink-3">{t('ar.otherActionHint')}</p>
            <div className="mt-1 flex gap-2">
              <Input value={extraAction} onChange={(e) => setExtraAction(e.target.value.trim())} aria-label={t('ar.addAction')} className="max-w-56 font-mono" data-testid="ar-action-input" />
              <Button size="sm" variant="secondary" disabled={!/^[a-z][a-z0-9_]{0,63}$/.test(extraAction) || def.triggerActions.includes(extraAction)} onClick={() => { set({ triggerActions: [...def.triggerActions, extraAction] }); setExtraAction(''); }}>{t('st.add')}</Button>
            </div>
          </details>
        </fieldset>
        <ConditionEditor value={(def.condition ?? null) as Logic | null} onChange={(v) => set({ condition: v })} vars={ctx.vars} loadOptions={condLoader} label={t('ar.condition')} testId="ar-condition" />
        <p className="-mt-2 text-xs text-ink-3">{t('ar.conditionHint')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('ar.priority')} hint={t('ar.priorityHint')}>
            <NumberInput value={def.priority} onChange={(v) => set({ priority: Math.trunc(v ?? 0) })} min={-1000} max={1000} aria-label={t('ar.priority')} />
          </Field>
          <Field label={t('ar.selfApproval')}>
            <Select value={def.selfApproval} onChange={(v) => set({ selfApproval: v as RuleDefinition['selfApproval'] })} options={[{ value: 'FORBIDDEN', label: t('ar.self.FORBIDDEN') }, { value: 'ALLOWED', label: t('ar.self.ALLOWED') }]} data-testid="ar-self" />
          </Field>
          <div className="pt-6"><Checkbox checked={def.delegationAllowed} onChange={(v) => set({ delegationAllowed: v })} label={t('ar.delegationAllowed')} /></div>
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink-1">{t('ar.steps')}</h3>
          <Button size="xs" variant="secondary" icon={Plus} disabled={def.steps.length >= maxSteps} title={def.steps.length >= maxSteps ? t('ar.stepsFull', { n: maxSteps }) : undefined} onClick={() => set({ steps: [...def.steps, structuredClone(NEW_STEP)] })} data-testid="ar-add-step">{t('ar.addStep')}</Button>
        </div>
        <p className="text-xs text-ink-3">{t('ar.stepsHint')}</p>
        <p className={cn('text-xs', def.steps.length > maxSteps ? 'text-red-700' : 'text-ink-3')} data-testid="ar-steps-limit">
          {knownLimit !== null ? t('ar.stepsLimit', { n: knownLimit, used: def.steps.length }) : t('ar.stepsLimitMax', { n: MAX_RULE_STEPS, used: def.steps.length })}
        </p>
        <ol className="space-y-3">
          {def.steps.map((s, i) => (
            <StepEditor key={i} index={i} step={s} count={def.steps.length} names={names} roles={roles.data ?? []} onChange={(p) => setStep(i, p)} onRemove={() => set({ steps: def.steps.filter((_, j) => j !== i) })} onMove={(by) => moveStep(i, by)} />
          ))}
        </ol>
      </Card>

      {rule.versions.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink-1"><History className="h-4 w-4" aria-hidden />{t('fb.versions')}</h3>
          <ul className="space-y-1 text-sm" data-testid="ar-versions">
            {rule.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap gap-2 text-ink-2"><Badge>{t('st.version', { n: v.version })}</Badge><span>{formatOrgDateTime(v.publishedAt)}</span>{v.reason && <span className="text-ink-3">— {v.reason}</span>}</li>
            ))}
          </ul>
        </Card>
      )}

      <ReasonDialog
        open={saveDlg.isOpen}
        title={t('fb.saveDraft')}
        confirmLabel={t('fb.saveDraft')}
        defaultReason={t('st.draftReason')}
        onClose={() => { saveDlg.close(); setSaveError(null); }}
        onAlreadySaved={() => invalidateStudio()}
        onConfirm={async (reason) => {
          try {
            await rulesApi.update(rule.key, { labels: labelsBody(labels), definition: body(def), version: rule.version, reason });
          } catch (e) {
            setSaveError(e);
            const lim = quotaLevelsOf(e);
            if (lim !== null) setLearnedLevels(lim);
            throw e;
          }
          saveDlg.close();
          invalidateStudio();
          toast.success(t('fb.draftSaved'));
        }}
      >
        <p className="text-sm text-ink-2">{t('ar.saveBody')}</p>
        {problemDetails(saveError) && <Callout tone="danger" className="mt-2" title={t('pub.problems')}><ProblemList details={problemDetails(saveError)!} pathLabel={pathLabel} /></Callout>}
      </ReasonDialog>
      <ReasonDialog
        open={pubDlg.isOpen}
        title={t('ar.publishTitle', { name: labelOf(rule.labels, rule.key) })}
        confirmLabel={t('pub.confirm')}
        onClose={pubDlg.close}
        onConfirm={async (reason) => {
          try {
            await rulesApi.publish(rule.key, { version: rule.version, reason });
          } catch (e) {
            const lim = quotaLevelsOf(e);
            if (lim !== null) setLearnedLevels(lim);
            throw e;
          }
          pubDlg.close();
          invalidateStudio();
          toast.success(t('fb.published'));
        }}
      >
        <div className="space-y-2 text-sm text-ink-2" data-testid="ar-publish-preview">
          <p>{rule.publishedVersion ? t('pub.fromTo', { from: rule.publishedVersion, n: rule.publishedVersion + 1 }) : t('pub.toVersion', { n: 1 })}</p>
          <p>{rule.publishedVersion ? t('ar.publishKeeps', { n: rule.pendingRequests }) : t('ar.publishActivates')}</p>
          <div className="rounded-md border border-line p-2 text-xs" data-testid="ar-publish-summary">
            <p><span className="font-medium">{t('ar.sum.entity')}</span> {entityName(rule.entityKey)}</p>
            <p><span className="font-medium">{t('ar.sum.when')}</span> {rule.draft.triggerActions.length ? rule.draft.triggerActions.map(actionName).join(', ') : t('ar.sum.noTrigger')}</p>
            <p><span className="font-medium">{t('ar.sum.if')}</span> {describeCondition(rule.draft.condition ?? null, ctx.vars) ?? t('ar.sum.always')}</p>
            <ul className="mt-1 list-disc pl-4">{rule.draft.steps.map((x, i) => <li key={i}>{stepText(x, i)}</li>)}</ul>
          </div>
          <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => { pubDlg.close(); setParams((p) => { const n = new URLSearchParams(p); n.set('tab', 'tester'); n.set('testRule', rule.key); return n; }, { replace: true }); }} data-testid="ar-publish-test">
            {t('ar.testThis')}
          </button>
        </div>
      </ReasonDialog>
      <DiscardDialog open={discard.isOpen} onClose={discard.close} onDiscard={() => { setDef(structuredClone(rule.draft)); setLabels(labelsDraft(rule.labels)); }} />
      {guard}
      <ReasonDialog
        open={statusDlg.isOpen}
        title={rule.status === 'ACTIVE' ? t('ms.deactivate') : t('ms.activate')}
        confirmLabel={rule.status === 'ACTIVE' ? t('ms.deactivate') : t('ms.activate')}
        onClose={statusDlg.close}
        onConfirm={async (reason) => {
          await (rule.status === 'ACTIVE' ? rulesApi.deactivate : rulesApi.activate)(rule.key, { version: rule.version, reason });
          statusDlg.close();
          invalidateStudio();
          toast.success(t('st.saved'));
        }}
      >
        <p className="text-sm text-ink-2">{rule.status === 'ACTIVE' ? t('ar.deactivateBody') : t('ar.activateBody')}</p>
      </ReasonDialog>
    </div>
  );
}

function StepEditor({ index, step, count, names, roles, onChange, onRemove, onMove }: { index: number; step: RuleStep; count: number; names: Map<string, string>; roles: { key: string; name: string; status: string }[]; onChange: (p: Partial<RuleStep>) => void; onRemove: () => void; onMove: (by: -1 | 1) => void }) {
  const [reminders, setReminders] = useState(step.reminderHours.join(', '));
  const [remindersBad, setRemindersBad] = useState(false);
  const [userToAdd, setUserToAdd] = useState('');
  const r = step.route;
  const setRoute = (route: Route) => onChange({ route });
  const nameOf = (id: string) => names.get(id) ?? t('common.loading');
  const n = index + 1;
  return (
    <li className="space-y-3 rounded-lg border border-line p-3" data-testid={`ar-step-${index}`}>
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-ink-1">{t('ar.stepN', { n })}</h4>
        <div className="flex gap-1">
          <IconButton icon={ArrowUp} size="sm" label={t('ar.stepUp', { n })} disabled={index === 0} onClick={() => onMove(-1)} />
          <IconButton icon={ArrowDown} size="sm" label={t('ar.stepDown', { n })} disabled={index === count - 1} onClick={() => onMove(1)} />
          <IconButton icon={Trash2} size="sm" label={t('ar.stepRemove', { n })} disabled={count === 1} onClick={onRemove} />
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={t('ar.route')}>
          <Select
            value={r.type}
            onChange={(v) => setRoute(v === 'LEVELS_UP' ? { type: 'LEVELS_UP', levels: 1 } : v === 'ROLE_AT_ANCESTOR' ? { type: 'ROLE_AT_ANCESTOR', roleKey: '' } : { type: 'USERS', userIds: [] })}
            options={(['LEVELS_UP', 'ROLE_AT_ANCESTOR', 'USERS'] as const).map((x) => ({ value: x, label: t(`ar.route.${x}` as MessageKey) }))}
            aria-label={t('ar.routeOf', { n })}
            data-testid={`ar-step-${index}-route`}
          />
        </Field>
        {r.type === 'LEVELS_UP' && (
          <Field label={t('ar.levels')} hint={t('ar.levelsHint')}>
            <NumberInput value={r.levels} min={1} max={15} onChange={(v) => setRoute({ type: 'LEVELS_UP', levels: Math.max(1, Math.trunc(v ?? 1)) })} aria-label={t('ar.levelsOf', { n })} />
          </Field>
        )}
        {r.type === 'ROLE_AT_ANCESTOR' && (
          <Field label={t('ar.role')} hint={t('ar.roleHint')}>
            <Select value={r.roleKey} onChange={(v) => setRoute({ type: 'ROLE_AT_ANCESTOR', roleKey: v })} placeholder="—" options={roles.filter((x) => x.status !== 'INACTIVE').map((x) => ({ value: x.key, label: x.name }))} aria-label={t('ar.roleOf', { n })} data-testid={`ar-step-${index}-role`} />
          </Field>
        )}
        <Field label={t('ar.mode')}>
          <Select value={step.mode} onChange={(v) => onChange({ mode: v as RuleStep['mode'] })} options={[{ value: 'ANY', label: t('ar.mode.ANY') }, { value: 'ALL', label: t('ar.mode.ALL') }]} aria-label={t('ar.modeOf', { n })} data-testid={`ar-step-${index}-mode`} />
        </Field>
      </div>
      {r.type === 'USERS' && (
        <div className="space-y-2">
          <ul className="flex flex-wrap gap-1" aria-label={t('ar.usersOf', { n })}>
            {r.userIds.map((id) => (
              <li key={id}>
                <Badge>
                  <span data-testid={`ar-step-${index}-user-chip`}>{nameOf(id)}</span>
                  <button type="button" className="-my-1 -mr-1 ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded hover:bg-surface-2" aria-label={t('ar.removeUser', { name: nameOf(id) })} onClick={() => setRoute({ type: 'USERS', userIds: r.userIds.filter((x) => x !== id) })}>
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                </Badge>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <UserPicker label={t('ar.addUser')} value={userToAdd} onChange={setUserToAdd} testId={`ar-step-${index}-user`} />
            <Button size="sm" variant="secondary" disabled={!userToAdd || r.userIds.includes(userToAdd) || r.userIds.length >= 20} onClick={() => { setRoute({ type: 'USERS', userIds: [...r.userIds, userToAdd] }); setUserToAdd(''); }} data-testid={`ar-step-${index}-user-add`}>{t('st.add')}</Button>
          </div>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={t('ar.sla')} hint={t('ar.slaHint')}>
          <NumberInput value={step.slaHours} min={0.25} max={1440} step={0.25} unit="h" onChange={(v) => onChange({ slaHours: v })} aria-label={t('ar.slaOf', { n })} />
        </Field>
        <Field label={t('ar.reminders')} hint={t('ar.remindersHint')} error={remindersBad ? t('ar.remindersBad') : null}>
          <Input
            value={reminders}
            onChange={(e) => {
              setReminders(e.target.value);
              const parts = e.target.value.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
              const ok = parts.every((x) => Number.isFinite(x));
              setRemindersBad(!ok);
              if (ok) onChange({ reminderHours: parts });
            }}
            placeholder="4, 12"
            invalid={remindersBad}
            aria-invalid={remindersBad || undefined}
            aria-label={t('ar.remindersOf', { n })}
            data-testid={`ar-step-${index}-reminders`}
          />
        </Field>
        <Field label={t('ar.escalation')}>
          <Select value={step.escalation} onChange={(v) => onChange({ escalation: v as RuleStep['escalation'] })} options={ESCALATIONS.map((x) => ({ value: x, label: t(`ar.esc.${x}` as MessageKey) }))} aria-label={t('ar.escalationOf', { n })} />
        </Field>
      </div>
    </li>
  );
}

function NewRuleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (k: string) => void }) {
  const perms = useStudioPerms();
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft());
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const [entityKey, setEntityKey] = useState('');
  const eff = touched ? key : keyFromLabel(labels.en, 64);
  const missing = [...(!labels.en.trim() ? [t('st.labels.en')] : []), ...(!RULE_KEY_RE.test(eff) ? [t('st.key')] : []), ...(!entityKey ? [t('ar.entity')] : [])];
  return (
    <ReasonDialog
      open
      title={t('ar.new')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        await rulesApi.create({ key: eff, labels: labelsBody(labels), entityKey, definition: body(BLANK), reason });
        invalidateStudio();
        toast.success(t('ar.created'));
        onCreated(eff);
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="ar-new-labels" />
        <Field label={t('st.key')} hint={t('st.key.hint')} required>
          <Input value={eff} maxLength={64} onChange={(e) => { setTouched(true); setKey(e.target.value); }} data-testid="ar-new-key" />
        </Field>
        <Field label={t('ar.entity')} required>
          {entities.error ? <ActionError error={entities.error} /> : (
            <Select value={entityKey} onChange={setEntityKey} placeholder="—" options={(entities.data ?? []).map((e) => ({ value: e.key, label: labelOf(e.labels, e.key) }))} data-testid="ar-new-entity" />
          )}
        </Field>
      </div>
    </ReasonDialog>
  );
}

/* ---------------- Rule tester ---------------- */
function RuleTester({ rules, initialRule }: { rules: RuleSummary[]; initialRule?: string | null }) {
  const perms = useStudioPerms();
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  const entityName = useEntityNames();
  const start = rules.find((r) => r.key === initialRule);
  const [entityKey, setEntityKey] = useState(start?.entityKey ?? rules[0]?.entityKey ?? '');
  const [action, setAction] = useState('');
  const [state, setState] = useState('');
  const [requester, setRequester] = useState('');
  const [owner, setOwner] = useState('');
  const [ruleKey, setRuleKey] = useState(start?.key ?? '');
  const [record, setRecord] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<RuleTestResult | null>(null);
  const ctx = useEntityContext(entityKey || null);
  const [firstEntity] = useState(entityKey);
  useEffect(() => {
    setResult(null);
    setRecord({});
    setAction('');
    setState('');
    if (entityKey !== firstEntity) setRuleKey('');
  }, [entityKey, firstEntity]);
  const entityOpts = [...new Set([...(entities.data ?? []).map((e) => e.key), ...rules.map((r) => r.entityKey)])].map((k) => ({ value: k, label: entityName(k) }));
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await rulesApi.test({ entityKey, transition: action, record, ...(state ? { state } : {}), requesterUserId: requester, ...(owner ? { ownerUserId: owner } : {}), ...(ruleKey ? { ruleKey } : {}) }));
    } catch (e) {
      setError(e);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="space-y-3" data-testid="rt-form">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-1"><FlaskConical className="h-4 w-4" aria-hidden />{t('rt.title')}</h2>
        <p className="text-xs text-ink-3">{t('rt.hint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('ar.entity')} required><Select value={entityKey} onChange={setEntityKey} placeholder="—" options={entityOpts} data-testid="rt-entity" /></Field>
          <Field label={t('rt.action')} required>
            {ctx.actions.length ? <Select value={action} onChange={setAction} placeholder="—" options={ctx.actions} data-testid="rt-action" /> : <Input value={action} onChange={(e) => setAction(e.target.value.trim())} data-testid="rt-action" />}
          </Field>
          <Field label={t('rt.state')}><Select value={state} onChange={setState} options={[{ value: '', label: t('rt.anyState') }, ...ctx.states]} data-testid="rt-state" /></Field>
          <Field label={t('rt.rule')}><Select value={ruleKey} onChange={setRuleKey} options={[{ value: '', label: t('rt.published') }, ...rules.filter((r) => !entityKey || r.entityKey === entityKey).map((r) => ({ value: r.key, label: t('rt.draftOf', { name: labelOf(r.labels, r.key) }) }))]} data-testid="rt-rule" /></Field>
        </div>
        <UserPicker label={t('rt.requester')} value={requester} onChange={setRequester} testId="rt-requester" />
        <UserPicker label={t('rt.owner')} value={owner} onChange={setOwner} testId="rt-owner" />
        <div className="rounded-lg border border-line p-3">
          <h3 className="mb-2 text-[13px] font-medium text-ink-2">{t('rt.sample')}</h3>
          {ctx.schema ? <FormRenderer schema={ctx.schema} values={record} onChange={setRecord} idPrefix="rt" /> : <p className="text-sm text-ink-3">{entityKey ? (ctx.loading ? t('common.loading') : t('rt.noSchema')) : t('rt.pickEntity')}</p>}
        </div>
        <Button icon={FlaskConical} loading={busy} disabled={!entityKey || !action || !requester} onClick={run} data-testid="rt-run">{t('rt.run')}</Button>
        {error ? <ActionError error={error} /> : null}
      </Card>
      <Card aria-live="polite" data-testid="rt-result">
        {!result ? (
          <EmptyState icon={FlaskConical} title={t('rt.noResult')} description={t('rt.noResultBody')} />
        ) : (
          <TestResult result={result} ruleName={(k) => labelOf(rules.find((r) => r.key === k)?.labels, k)} />
        )}
      </Card>
    </div>
  );
}

function TestResult({ result, ruleName }: { result: RuleTestResult; ruleName: (key: string) => string }) {
  const names = new Map(result.steps.flatMap((s) => s.approvers.map((a) => [a.userId, a.name] as const)));
  return (
    <div className="space-y-4 text-sm">
      {result.matched ? (
        <div data-testid="rt-matched">
          <Callout tone="info" title={t('rt.matched', { rule: ruleName(result.matched.ruleKey) })}>
            {result.matched.version === null ? t('rt.matchedDraft', { p: result.matched.priority }) : t('rt.matchedVersion', { v: result.matched.version, p: result.matched.priority })}
          </Callout>
        </div>
      ) : (
        <div data-testid="rt-matched"><Callout tone="neutral" title={t('rt.noMatch')}>{t('rt.noMatchBody')}</Callout></div>
      )}
      <p className="text-ink-2" data-testid="rt-requester-node">{result.requester.nodeName ? t('rt.requesterAt', { name: result.requester.name, node: result.requester.nodeName }) : t('rt.requesterUnplaced', { name: result.requester.name })}</p>
      {result.candidates.length > 0 && (
        <section>
          <h3 className="mb-1 font-medium text-ink-1">{t('rt.candidates')}</h3>
          <ul className="space-y-1" data-testid="rt-candidates">
            {result.candidates.map((c) => (
              <li key={c.ruleKey} className="flex flex-wrap items-center gap-2">
                <Badge tone={c.matched ? 'green' : 'neutral'}>{c.matched ? t('rt.yes') : t('rt.no')}</Badge>
                <span className="font-medium text-ink-1" title={c.ruleKey}>{ruleName(c.ruleKey)}</span>
                <span className="text-ink-3">{candidateText(c.reason)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.steps.length > 0 && (
        <section>
          <h3 className="mb-1 font-medium text-ink-1">{t('rt.approvers')}</h3>
          <ol className="space-y-2" data-testid="rt-steps">
            {result.steps.map((s) => (
              <li key={s.index} className="rounded border border-line p-2">
                <p className="mb-1 text-xs text-ink-3">{t('ar.stepN', { n: s.index + 1 })} · {t(`ar.mode.${s.mode}` as MessageKey)}{s.slaHours ? ` · ${t('rt.sla', { h: s.slaHours })}` : ''}</p>
                <ul className="space-y-0.5">
                  {s.approvers.map((a) => (
                    <li key={`${a.userId}-${a.via}`}><span className="font-medium text-ink-1">{a.name || a.userId}</span> <Badge>{viaText(a.via)}</Badge> <span className="text-ink-3">— {reasonText(a.reason, (id) => names.get(id) ?? id)}</span></li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/**
 * §11.8.4 approval settings: the roles that approve when nobody else can (an empty step, the escalation "to the fallback
 * approvers"). Default Org Admin. Changing them is audited (reason).
 */
function ApprovalSettingsPanel() {
  const settings = useAsync(() => approvalsApi.settings(), []);
  const roles = useAsync(() => rbacApi.roles(), []);
  const [picked, setPicked] = useState<string[] | null>(null);
  const dlg = useDialog();
  if (settings.error && !settings.data) return <ErrorState error={settings.error} onRetry={settings.reload} />;
  if (!settings.data || !roles.data) return <LoadingState />;
  const current = picked ?? settings.data.fallbackRoleKeys;
  const active = roles.data.filter((r) => r.status !== 'INACTIVE');
  const dirty = JSON.stringify([...current].sort()) !== JSON.stringify([...settings.data.fallbackRoleKeys].sort());
  const bad = current.length < 1 || current.length > 10;
  const toggle = (k: string, on: boolean) => setPicked(on ? [...current, k] : current.filter((x) => x !== k));
  return (
    <Card className="max-w-2xl space-y-4" data-testid="ar-settings">
      <div>
        <h2 className="text-base font-semibold text-ink-1">{t('ar.settings.title')}</h2>
        <p className="mt-1 text-sm text-ink-3">{t('ar.settings.body')}</p>
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium text-ink-2">{t('ar.settings.roles')}</legend>
        {active.length ? (
          <div className="grid gap-2 sm:grid-cols-2" data-testid="ar-settings-roles">
            {active.map((r) => (
              <Checkbox key={r.key} checked={current.includes(r.key)} onChange={(c) => toggle(r.key, c)} label={r.name} />
            ))}
          </div>
        ) : (
          <EmptyState title={t('ar.settings.noRoles')} />
        )}
        {bad && <p className="mt-2 text-xs text-red-700" role="alert">{t('ar.settings.count')}</p>}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={Save} disabled={!dirty || bad} onClick={() => dlg.open(true)} data-testid="ar-settings-save">{t('st.save')}</Button>
        {dirty && <Button variant="ghost" onClick={() => setPicked(null)}>{t('p.discard')}</Button>}
        {settings.data.updatedAt && <span className="text-xs text-ink-3">{t('ar.settings.updated', { at: formatOrgDateTime(settings.data.updatedAt) })}</span>}
      </div>
      <ReasonDialog
        open={dlg.isOpen}
        title={t('ar.settings.saveTitle')}
        confirmLabel={t('st.save')}
        onClose={dlg.close}
        onConfirm={async (reason) => {
          await approvalsApi.updateSettings({ fallbackRoleKeys: current, version: settings.data!.version, reason });
          dlg.close();
          setPicked(null);
          toast.success(t('ar.settings.saved'));
          settings.reload();
        }}
      >
        <p className="text-sm text-ink-2">{t('ar.settings.saveBody', { roles: current.map((k) => active.find((r) => r.key === k)?.name ?? k).join(', ') })}</p>
      </ReasonDialog>
    </Card>
  );
}
