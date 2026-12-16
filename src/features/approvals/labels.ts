/**
 * Names instead of codes for approvers and requesters (UI review M9): entity, action, state and rule labels of an
 * approval request. Order of preference: labels the server sends on the request (optional `*Labels` fields), the
 * published entity list, the workflow / rule definitions when the person may read them (Studio permissions), and
 * last a readable form of the code ("in_review" → "In review"). Codes stay available in tooltips.
 */
import { useCallback, useMemo } from 'react';
import { recordsApi, rulesApi, workflowsApi } from '@/features/studio/api';
import { labelOf, useStudioCached, useStudioPerms } from '@/features/studio/hooks';
import type { ApprovalInboxItem } from '@/features/studio/schemas';

/** "IN_PROGRESS" / "send_back" → "In progress" / "Send back". */
export function humanize(code: string | null | undefined): string {
  if (!code) return '—';
  const s = code.replace(/[_.-]+/g, ' ').trim().toLowerCase();
  return s ? s[0].toUpperCase() + s.slice(1) : code;
}

type Labels = { en?: string | null; hi?: string | null; mr?: string | null } | null | undefined;
export interface ApprovalLabeller {
  entity: (key: string, server?: Labels) => string;
  action: (entityKey: string, action: string, server?: Labels) => string;
  state: (entityKey: string, state: string | null, server?: Labels) => string;
  rule: (key: string, server?: Labels) => string;
}

export function useApprovalLabels(): ApprovalLabeller {
  const perms = useStudioPerms();
  const entities = useStudioCached('published-entities', () => recordsApi.entities());
  const rules = useStudioCached('rules', () => rulesApi.list(), perms.ruleManage);
  const wfKeys = useMemo(() => [...new Set((entities.data ?? []).map((e) => e.definition.workflowKey).filter((k): k is string => Boolean(k)))].sort(), [entities.data]);
  // one cached read of every workflow in use (Studio readers only; others get readable codes)
  const wfs = useStudioCached(`wf-labels:${wfKeys.join(',')}`, () => Promise.all(wfKeys.map((k) => workflowsApi.get(k).catch(() => null))), perms.workflowManage && wfKeys.length > 0);
  const byEntity = useMemo(() => {
    const m = new Map<string, { actions: Map<string, string>; states: Map<string, string> }>();
    for (const e of entities.data ?? []) {
      const w = wfs.data?.find((x) => x?.key === e.definition.workflowKey);
      const spec = w?.published ?? w?.draft;
      m.set(e.key, {
        actions: new Map((spec?.transitions ?? []).filter((tr) => tr.labels?.en).map((tr) => [tr.action, labelOf(tr.labels, tr.action)])),
        states: new Map((spec?.states ?? []).map((s) => [s.code, labelOf(s.labels, s.code)])),
      });
    }
    return m;
  }, [entities.data, wfs.data]);
  const has = (l: Labels) => Boolean(l && (l.en || l.hi || l.mr));
  const entity = useCallback((key: string, server?: Labels) => (has(server) ? labelOf(server, key) : labelOf(entities.data?.find((e) => e.key === key)?.labels, '') || humanize(key)), [entities.data]);
  const action = useCallback((entityKey: string, a: string, server?: Labels) => (has(server) ? labelOf(server, a) : (byEntity.get(entityKey)?.actions.get(a) ?? humanize(a))), [byEntity]);
  const state = useCallback((entityKey: string, s: string | null, server?: Labels) => (!s ? '—' : has(server) ? labelOf(server, s) : (byEntity.get(entityKey)?.states.get(s) ?? humanize(s))), [byEntity]);
  const rule = useCallback((key: string, server?: Labels) => (has(server) ? labelOf(server, key) : labelOf(rules.data?.find((r) => r.key === key)?.labels, '') || humanize(key)), [rules.data]);
  return useMemo(() => ({ entity, action, state, rule }), [entity, action, state, rule]);
}

/** "Approve asset → Active" of an inbox row. */
export function actionLine(l: ApprovalLabeller, r: Pick<ApprovalInboxItem, 'entityKey' | 'action' | 'toState' | 'actionLabels' | 'toStateLabels'>): string {
  const a = l.action(r.entityKey, r.action, r.actionLabels);
  return r.toState ? `${a} → ${l.state(r.entityKey, r.toState, r.toStateLabels)}` : a;
}
