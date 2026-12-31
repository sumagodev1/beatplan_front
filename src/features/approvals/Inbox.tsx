/**
 * Unified approvals inbox (PHASE6_CONTRACT §5 / §11.6), shared by the Org Admin and Manager portals: boxes "waiting
 * for me", "delegated to me", "my requests" and "decided by me" (keyset pages), filters (entity, status, overdue), bulk
 * approve / reject with a result per request (never all-or-nothing), and a request drawer that renders the record with
 * its entity's form, the steps with each approver and why they were chosen, the history, and the actions the server
 * allows now (`can`). Every action carries the request version the person looked at and one operation id per dialog,
 * so a retry replays and a request that moved on is refused (409 REQUEST_CHANGED / ALREADY_DECIDED → reload).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CheckCheck, Clock3, Inbox as InboxIcon, MessageSquare, Undo2, UserRoundCheck, X } from 'lucide-react';
import { fmtDateTimeIn, hasMessage, t, type MessageKey } from '@/i18n';
import { ApiError } from '@/api/errors';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { Badge, Button, Callout, Card, Checkbox, DataTable, Dialog, Drawer, Field, FilterBar, PageHeader, Select, Tabs, Textarea, Timeline, type Column, type TabItem } from '@/components/ui';
import { ActionError, ErrorState, LoadingState } from '@/features/platform/ui';
import { OverlapNote, useOperationId } from '@/features/platform/operation';
import { errorMessage } from '@/features/platform/errors';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { approvalsApi, recordsApi, type InboxBox } from '@/features/studio/api';
import { loadOptions } from '@/features/studio/publish';
import { labelOf } from '@/features/studio/hooks';
import { UserPicker } from '@/features/studio/RecordsWorkspace';
import { APPROVAL_STATUSES, type ApprovalAction, type ApprovalInboxItem, type ApprovalPlanStop, type ApprovalRequestDetail, type ApprovalStatus, type BulkResult } from '@/features/studio/schemas';
import { toast } from '@/store/toast';
import { uuid } from '@/lib/utils';
import { historyText, reasonText, STATUS_TONE, statusText, viaText } from './reason';
import { actionLine, humanize, useApprovalLabels } from './labels';
import { useTerm } from '@/hooks';
import { bumpApprovalsBadge } from './badge';
import { humanTitle, periodFromData } from './period';
import { factsBesideTitle, useFactsLine, useMasterNames, useTitleText } from './facts';
import { PlacesHidden } from '@/features/fieldwork/PlacesHidden';
import { codeText, usePlanFormat } from '@/features/planning/ui';
import { PlanLoadWarnings, loadWarningsOf } from '@/features/planning/LoadWarnings';
import { CorrectionRequestSnapshot } from '@/features/fieldwork/CorrectionSnapshot';
import { LeaveRequestSnapshot } from '@/features/fieldwork/LeaveSnapshot';

export type InboxPortal = 'ORG' | 'MANAGER';
const INBOX_VIEW = 'approval.inbox.view';
const ACT = 'approval.request.act';
const BULK = 'approval.request.bulk_act';
const when = (iso: string | null) => fmtDateTimeIn(iso);
/** HTTP status of a bulk item error code (the bulk answer carries the code only — code review L6). */
export const statusOfCode = (code: string): number => ({ VALIDATION_FAILED: 400, FORBIDDEN: 403, NOT_APPROVER: 403, NOT_FOUND: 404, CONFLICT: 409, QUOTA_EXCEEDED: 409 })[code] ?? 409;

export function ApprovalsInbox({ portal }: { portal: InboxPortal }) {
  const perms = usePerms();
  const canView = perms.has(INBOX_VIEW);
  const [params, setParams] = useSearchParams();
  const boxes: InboxBox[] = canView ? ['mine', 'delegated', 'requested', 'decided'] : ['requested'];
  const box = (boxes.includes(params.get('box') as InboxBox) ? params.get('box') : boxes[0]) as InboxBox;
  const openId = params.get('request');
  const setParam = (k: string, v: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (v === null) n.delete(k);
      else n.set(k, v);
      return n;
    }, { replace: true });
  // filters live in the URL (a shared or reloaded link keeps them)
  const entityKey = params.get('entity') ?? '';
  const status = (APPROVAL_STATUSES.includes(params.get('status') as ApprovalStatus) ? params.get('status') : '') as ApprovalStatus | '';
  const overdue = params.get('overdue') === '1';
  const setEntityKey = (v: string) => setParam('entity', v || null);
  const setStatus = (v: ApprovalStatus | '') => setParam('status', v || null);
  const setOverdue = (v: boolean) => setParam('overdue', v ? '1' : null);
  const [epoch, setEpoch] = useState(0);
  const entities = useAsync(() => recordsApi.entities(), []);
  const items: TabItem<InboxBox>[] = boxes.map((b) => ({ key: b, label: t(`ai.box.${b}` as MessageKey) }));
  return (
    <>
      <PageHeader
        icon={InboxIcon}
        title={t('ai.title')}
        description={t(portal === 'ORG' ? 'ai.subtitle.org' : 'ai.subtitle.mgr')}
        actions={perms.has('approval.delegation.manage') && portal === 'ORG' ? <Link to="/org/approvals/delegations" className="text-sm font-medium text-brand-700 hover:underline">{t('ad.title')}</Link> : undefined}
      />
      <Tabs items={items} value={box} onChange={(b) => setParam('box', b)} className="mb-3" />
      <FilterBar>
        <Select value={entityKey} onChange={setEntityKey} options={[{ value: '', label: t('ai.allEntities') }, ...(entities.data ?? []).map((e) => ({ value: e.key, label: labelOf(e.pluralLabels, e.key) }))]} aria-label={t('ai.entity')} data-testid="ai-entity" />
        {(box === 'requested' || box === 'decided') && (
          <Select value={status} onChange={(v) => setStatus(v as ApprovalStatus | '')} options={[{ value: '', label: t('ai.allStatuses') }, ...APPROVAL_STATUSES.map((s) => ({ value: s, label: statusText(s) }))]} aria-label={t('ai.status')} data-testid="ai-status" />
        )}
        <Checkbox checked={overdue} onChange={setOverdue} label={t('ai.overdueOnly')} />
      </FilterBar>
      <InboxList key={`${box}|${entityKey}|${status}|${overdue}|${epoch}`} box={box} query={{ box, entityKey: entityKey || undefined, status: status || undefined, overdue: overdue || undefined }} canBulk={perms.has(BULK) && perms.has(ACT) && (box === 'mine' || box === 'delegated')} onOpen={(id) => setParam('request', id)} />
      {openId && <RequestDrawer key={openId} id={openId} onClose={() => setParam('request', null)} onChanged={() => { setEpoch((e) => e + 1); bumpApprovalsBadge(); }} />}
    </>
  );
}

function InboxList({ box, query, canBulk, onOpen }: { box: InboxBox; query: Parameters<typeof approvalsApi.inbox>[0]; canBulk: boolean; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<ApprovalInboxItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [reload, setReload] = useState(0);
  const labels = useApprovalLabels();
  useEffect(() => {
    let live = true;
    setError(null);
    approvalsApi.inbox(query, null).then(
      (p) => {
        if (!live) return;
        setRows(p.items);
        setCursor(p.nextCursor);
        setHasMore(p.hasMore);
        setSelected([]);
      },
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parent keys this list by the query
  }, [reload]);
  const more = async () => {
    setLoadingMore(true);
    try {
      const p = await approvalsApi.inbox(query, cursor);
      setRows((r) => [...(r ?? []), ...p.items]);
      setCursor(p.nextCursor);
      setHasMore(p.hasMore);
    } catch (e) {
      toast.failed(e, errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };
  const fmt = usePlanFormat();
  const factsLine = useFactsLine(rows ?? NO_ROWS, fmt);
  const titleText = useTitleText(rows ?? NO_ROWS, fmt);
  const rowTitle = (r: ApprovalInboxItem) => titleText(humanTitle(r.title, r.entityKey, fmt), r, labels.entity(r.entityKey, r.entityLabels));
  const columns: Column<ApprovalInboxItem>[] = [
    {
      key: 'title',
      header: t('ai.col.record'),
      // §11.13: the entity name and the record's facts in words under the title (no codes, no ISO dates).
      cell: (r) => {
        const title = rowTitle(r);
        const line = factsBesideTitle(factsLine(r), title);
        return (
          <div className="min-w-0">
            <span className="font-medium text-ink-1" data-testid="ai-row-title">{title}</span>
            <div className="text-xs text-ink-3" data-testid="ai-row-facts">
              {[labels.entity(r.entityKey, r.entityLabels), line].filter(Boolean).join(' · ')}
            </div>
          </div>
        );
      },
      sortValue: (r) => r.title,
    },
    { key: 'action', header: t('ai.col.action'), cell: (r) => <span className="text-ink-2" title={`${r.action}${r.toState ? ` → ${r.toState}` : ''}`}>{actionLine(labels, r)}</span>, hideBelow: 'md' },
    {
      key: 'requester',
      header: t('ai.col.requester'),
      cell: (r) => (r.subject && r.subject.id !== r.requester.id ? t('ai.forSubject', { subject: r.subject.name, requester: r.requester.name }) : r.requester.name),
      sortValue: (r) => r.subject?.name ?? r.requester.name,
      hideBelow: 'sm',
    },
    // PHASE9 §9: the period a request covers and its amount (server-filled for plans, leave, claims, corrections).
    { key: 'period', header: t('ai.col.period'), cell: (r) => periodCell(r.period, fmt), sortValue: (r) => r.period?.start ?? '', hideBelow: 'lg' },
    { key: 'amount', header: t('ai.col.amount'), cell: (r) => (r.amount ? moneyOf(r.amount.value, r.amount.currency, fmt.numberLocale) : '—'), sortValue: (r) => r.amount?.value ?? -1, align: 'right', hideBelow: 'lg' },
    { key: 'step', header: t('ai.col.step'), cell: (r) => (r.status === 'PENDING' ? t('ai.stepOf', { i: r.step.index + 1, n: r.step.count }) : '—'), hideBelow: 'lg' },
    {
      key: 'due',
      header: t('ai.col.due'),
      cell: (r) => (r.step.overdue ? <Badge tone="red" icon={<Clock3 className="h-3 w-3" aria-hidden />}>{t('ai.overdue')}</Badge> : r.status === 'PENDING' && r.step.dueAt ? when(r.step.dueAt) : '—'),
      sortValue: (r) => r.step.dueAt ?? '',
      hideBelow: 'md',
    },
    {
      key: 'status',
      header: t('ai.col.status'),
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{statusText(r.status)}</Badge>
          {r.mine?.delegatedFrom && <Badge tone="violet">{t('ai.onBehalf', { name: r.mine.delegatedFrom.name })}</Badge>}
        </span>
      ),
    },
    { key: 'createdAt', header: t('ai.col.raised'), cell: (r) => when(r.createdAt), sortValue: (r) => r.createdAt, hideBelow: 'xl' },
  ];
  if (error && !rows) return <ErrorState error={error} onRetry={() => setReload((x) => x + 1)} />;
  if (!rows) return <LoadingState />;
  return (
    <Card padded={false}>
      {canBulk && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2" data-testid="ai-bulkbar">
          <span className="text-sm text-ink-2">{t('ai.selected', { n: selected.length })}</span>
          <Button size="sm" variant="primary" icon={CheckCheck} onClick={() => setBulk('APPROVE')} data-testid="ai-bulk-approve">{t('ai.bulkApprove')}</Button>
          <Button size="sm" variant="secondary" icon={X} onClick={() => setBulk('REJECT')} data-testid="ai-bulk-reject">{t('ai.bulkReject')}</Button>
        </div>
      )}
      <div data-testid="ai-list">
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          onRowClick={(r) => onOpen(r.id)}
          rowLabel={(r) => t('ai.open', { title: rowTitle(r) })}
          selectable={canBulk}
          selected={selected}
          onSelectedChange={setSelected}
          pageSize={50}
          emptyTitle={t(`ai.empty.${box}` as MessageKey)}
          emptyDescription={t('ai.emptyBody')}
        />
      </div>
      {hasMore && (
        <div className="border-t border-line p-3 text-center">
          <Button variant="secondary" size="sm" loading={loadingMore} onClick={more} data-testid="ai-more">{t('common.loadMore')}</Button>
        </div>
      )}
      {bulk && <BulkDialog action={bulk} items={rows.filter((r) => selected.includes(r.id))} onClose={(changed) => { setBulk(null); if (changed) { setReload((x) => x + 1); bumpApprovalsBadge(); } }} />}
    </Card>
  );
}

export function BulkDialog({ action, items: itemsNow, onClose }: { action: 'APPROVE' | 'REJECT'; items: ApprovalInboxItem[]; onClose: (changed: boolean) => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  // Code review M5: the items (with their versions) and one operation id per item are frozen when the dialog opens —
  // a re-render of the list never makes new ids, so a retry after a lost answer replays instead of failing.
  const [items] = useState(itemsNow);
  // Review of 9e7203e: a comment changed after an unclear answer is a new decision — new ids for every item.
  const op = useOperationId();
  // The items' ids per decision id: a decision sent again (A, B, back to A) sends A's item ids again.
  const ops = useRef(new Map<string, Map<string, string>>());
  const idsFor = (base: string) => {
    if (!ops.current.has(base)) ops.current.set(base, new Map(items.map((i) => [i.id, uuid()])));
    return ops.current.get(base)!;
  };
  const needComment = action === 'REJECT';
  const run = async () => {
    setBusy(true);
    setError(null);
    const payload = { action, ...(comment.trim() ? { comment: comment.trim() } : {}) };
    try {
      const ids = idsFor(op.idFor(payload));
      const r = await approvalsApi.bulk({ ...payload, items: items.map((i) => ({ requestId: i.id, version: i.version, operationId: ids.get(i.id)! })) });
      setResult(r);
      const ok = r.results.filter((x) => x.ok).length;
      if (ok) op.succeeded(t('ai.bulkDone', { ok, n: r.results.length }));
    } catch (e) {
      op.failed(e, payload);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const fmt = usePlanFormat();
  const labels = useApprovalLabels();
  const titleText = useTitleText(items, fmt);
  const titleOf = (i: ApprovalInboxItem) => titleText(humanTitle(i.title, i.entityKey, fmt), i, labels.entity(i.entityKey, i.entityLabels));
  const title = (id: string) => {
    const i = items.find((x) => x.id === id);
    return i ? titleOf(i) : id;
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose(Boolean(result))}
      title={action === 'APPROVE' ? t('ai.bulkApproveTitle', { n: items.length }) : t('ai.bulkRejectTitle', { n: items.length })}
      size="lg"
      footer={
        result ? (
          <Button variant="primary" onClick={() => onClose(true)} data-testid="ai-bulk-close">{t('common.close')}</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onClose(false)} disabled={busy}>{t('common.cancel')}</Button>
            <Button loading={busy} variant={action === 'APPROVE' ? 'primary' : 'danger'} disabled={needComment && !comment.trim()} onClick={run} data-testid="ai-bulk-confirm">{action === 'APPROVE' ? t('ai.approve') : t('ai.reject')}</Button>
          </>
        )
      }
    >
      {result ? (
        <ul className="space-y-1 text-sm" data-testid="ai-bulk-results">
          {result.results.map((r) => (
            <li key={r.requestId} className="flex flex-wrap items-center gap-2" data-ok={r.ok}>
              <Badge tone={r.ok ? 'green' : 'red'}>{r.ok ? statusText(r.status ?? 'PENDING') : t('ai.failed')}</Badge>
              <span className="font-medium text-ink-1">{title(r.requestId)}</span>
              {r.error && <span className="text-ink-3">{errorMessage(new ApiError({ code: r.error.code, message: r.error.message, status: statusOfCode(r.error.code), details: r.error.reason ? { reason: r.error.reason } : undefined }))}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-3">
          <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-sm text-ink-2">{items.map((i) => <li key={i.id}>{titleOf(i)}</li>)}</ul>
          <Field label={needComment ? t('ai.reasonRequired') : t('ai.commentOptional')} required={needComment} htmlFor="ai-bulk-comment">
            <Textarea id="ai-bulk-comment" rows={3} value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} data-testid="ai-bulk-comment" />
          </Field>
          <p className="text-xs text-ink-3">{t('ai.bulkHint')}</p>
          <ActionError error={error} />
          <OverlapNote op={op} />
        </div>
      )}
    </Dialog>
  );
}

/* ---------------- request detail ---------------- */
export function RequestDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [epoch, setEpoch] = useState(0);
  const d = useAsync(() => approvalsApi.request(id), [id, epoch]);
  const [act, setAct] = useState<ApprovalAction | null>(null);
  const r = d.data;
  const labels = useApprovalLabels();
  const fmt = usePlanFormat();
  const one = useMemo(() => (r ? [r] : NO_ROWS), [r]);
  const titleText = useTitleText(one, fmt);
  const reload = () => {
    setEpoch((x) => x + 1);
    onChanged();
  };
  return (
    <Drawer open onClose={onClose} title={r ? titleText(humanTitle(r.title, r.entityKey, fmt, r.record.data), r, labels.entity(r.entityKey, r.entityLabels)) : t('ai.request')} description={r ? <span title={`${r.action} · ${r.entityKey} · ${r.ruleKey}`}>{t('ai.requestMeta', { action: actionLine(labels, r), entity: labels.entity(r.entityKey, r.entityLabels), rule: labels.rule(r.ruleKey, r.ruleLabels), v: r.ruleVersion })}</span> : undefined} width="lg">
      {d.error && !r ? (
        <ErrorState error={d.error} onRetry={() => setEpoch((x) => x + 1)} />
      ) : !r ? (
        <LoadingState />
      ) : (
        <div className="space-y-4" data-testid="ai-detail" data-status={r.status}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{statusText(r.status)}</Badge>
            <span className="text-ink-2">{t('ai.requestedBy', { name: r.requester.name, at: when(r.createdAt) })}</span>
            {r.status === 'PENDING' && <span className="text-ink-2">{t('ai.stepOf', { i: r.step.index + 1, n: r.step.count })}</span>}
            {r.step.overdue && <Badge tone="red">{t('ai.overdue')}</Badge>}
            {r.decidedAt && <span className="text-ink-3">{t('ai.decidedAt', { at: when(r.decidedAt) })}</span>}
          </div>
          {r.mine?.delegatedFrom && <Callout tone="info">{t('ai.youDecideFor', { name: r.mine.delegatedFrom.name })}</Callout>}
          {r.comment && <p className="rounded bg-surface-2 p-2 text-sm text-ink-2"><span className="font-medium">{t('ai.requesterNote')}</span> {r.comment}</p>}
          {r.entityKey === 'plan' && r.record.dataSource !== 'HIDDEN' && <PlanLoadWarnings warnings={loadWarningsOf(r.record.data)} testId="ai-plan-warnings" />}
          <ActionsBar r={r} onAct={setAct} />
          <section aria-labelledby="ai-rec-h">
            <h3 id="ai-rec-h" className="mb-2 text-sm font-semibold text-ink-1">{t('ai.record')} <span className="font-normal text-ink-3" title={r.record.stateKey ?? undefined}>· {labels.state(r.entityKey, r.record.stateKey)}</span></h3>
            {r.record.dataSource === 'HIDDEN' ? (
              <p className="text-sm text-ink-3" data-testid="ai-record-hidden">{t('ai.recordHidden')}</p>
            ) : r.form.schema ? (
              <div data-testid="ai-record">
                {r.record.dataSource === 'SNAPSHOT' && <p className="mb-2 text-xs text-ink-3" data-testid="ai-record-snapshot">{t('ai.recordSnapshot')}</p>}
                <p className="mb-2 text-xs text-ink-3">{t('ai.reviewHint')}</p>
                <ReviewRecord r={r} />
              </div>
            ) : r.entityKey === 'leave_request' ? (
              <LeaveRequestSnapshot data={r.record.data} />
            ) : r.entityKey === 'attendance_correction' ? (
              <CorrectionRequestSnapshot data={r.record.data} />
            ) : periodFromData(r.record.data) ? (
              <PeriodSummary data={r.record.data} />
            ) : (
              <p className="text-sm text-ink-3">{t('ai.noForm')}</p>
            )}
          </section>
          {r.planStops && <PlanStops stops={r.planStops} truncated={r.planStopsTruncated} />}
          <section aria-labelledby="ai-steps-h">
            <h3 id="ai-steps-h" className="mb-2 text-sm font-semibold text-ink-1">{t('ai.steps')}</h3>
            <ol className="space-y-2" data-testid="ai-steps">
              {r.steps.map((s) => (
                <li key={s.index} className={`rounded border p-2 ${s.index === r.step.index && r.status === 'PENDING' ? 'border-brand-600' : 'border-line'}`}>
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                    <span className="font-medium text-ink-1">{t('ar.stepN', { n: s.index + 1 })}</span>
                    <Badge tone={STATUS_TONE[s.status] ?? 'neutral'}>{statusText(s.status)}</Badge>
                    <span>{t(`ar.mode.${s.mode}` as MessageKey)}</span>
                    {s.dueAt && <span>{t('ai.dueAt', { at: when(s.dueAt) })}</span>}
                    {s.escalationLevel > 0 && <Badge tone="amber">{t('ai.escalated', { n: s.escalationLevel })}</Badge>}
                  </p>
                  {s.approvers.length ? (
                    <ul className="space-y-0.5 text-sm">
                      {s.approvers.map((a, i) => (
                        <li key={`${a.userId}-${i}`} className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink-1">{a.name || a.userId}</span>
                          <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{statusText(a.status)}</Badge>
                          {a.via !== 'ROUTE' && <Badge>{viaText(a.via)}</Badge>}
                          <span className="text-xs text-ink-3">{reasonText(a.reason, (uid) => (a.delegatedFrom?.id === uid ? a.delegatedFrom.name : uid))}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-3">{t('ai.notStarted')}</p>
                  )}
                </li>
              ))}
            </ol>
          </section>
          <section aria-labelledby="ai-hist-h">
            <h3 id="ai-hist-h" className="mb-2 text-sm font-semibold text-ink-1">{t('ai.history')}</h3>
            <div data-testid="ai-history">
              <Timeline
                items={r.history.map((h) => ({
                  id: h.id,
                  title: `${historyText(h.action)}${h.actor ? ` — ${h.actor.name}` : ` — ${t('ai.system')}`}`,
                  meta: `${when(h.createdAt)}${h.onBehalfOf ? ` · ${t('ai.onBehalf', { name: h.onBehalfOf.name })}` : ''}`,
                  body: [typeof h.details.reason === 'string' && hasMessage(`ap.cancel.${h.details.reason}`) ? t(`ap.cancel.${h.details.reason}` as MessageKey) : '', h.comment ?? ''].filter(Boolean).join(' — ') || undefined,
                  tone: h.action === 'APPROVE' ? 'green' : h.action === 'REJECT' ? 'red' : undefined,
                }))}
              />
            </div>
          </section>
          {act && <ActionDialog key={act} r={r} action={act} onSwitch={setAct} onClose={(changed) => { setAct(null); if (changed) reload(); }} />}
        </div>
      )}
    </Drawer>
  );
}

/** §11.10: a plan / plan change snapshot without a form — its kind and period in words, in the org's date format. */
/**
 * Simulator run 2 N4: the stops of a plan request in order (by day, then sequence) — who, where, why and when — so the
 * approver decides on the plan itself, not only on its period.
 */
function PlanStops({ stops, truncated }: { stops: ApprovalPlanStop[]; truncated: boolean }) {
  const fmt = usePlanFormat();
  const term = useTerm();
  const purposes = useMasterNames('visit_purpose', stops.some((s) => s.purposeCode));
  const days = new Set(stops.map((s) => s.date ?? '')).size > 1;
  const time = (s: ApprovalPlanStop) => (s.timeFrom && s.timeTo ? `${fmt.time(s.timeFrom)} – ${fmt.time(s.timeTo)}` : s.timeFrom ? fmt.time(s.timeFrom) : null);
  const where = (s: ApprovalPlanStop) => [s.areaName, s.city].filter(Boolean).join(', ') || null;
  return (
    <section aria-labelledby="ai-stops-h" data-testid="ai-plan-stops">
      <h3 id="ai-stops-h" className="mb-2 text-sm font-semibold text-ink-1">
        {t('ai.stops.title', { n: fmt.num(stops.length) })}
      </h3>
      {stops.length === 0 ? (
        <p className="text-sm text-ink-3">{t('ai.stops.none')}</p>
      ) : (
        <ol className="divide-y divide-line rounded-lg border border-line">
          {stops.map((s, i) => (
            <li key={s.itemId} className="flex gap-3 px-3 py-2 text-sm" data-testid="ai-plan-stop">
              <span className="mt-0.5 w-6 shrink-0 text-right text-xs font-medium text-ink-3" aria-hidden>
                {s.sequence ?? i + 1}.
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-1">
                  {s.customerName ?? t('ai.stops.noCustomer', { customer: term.customer.toLowerCase() })}
                  {s.customerCode && <span className="ml-1.5 text-xs font-normal text-ink-3">{s.customerCode}</span>}
                </p>
                <p className="text-xs text-ink-3">
                  {[days && s.date ? fmt.date(s.date) : null, where(s), s.purposeCode ? (purposes.get(s.purposeCode) ?? humanize(s.purposeCode)) : null, time(s)].filter(Boolean).join(' · ')}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {truncated && <p className="mt-1 text-xs text-ink-3">{t('ai.stops.truncated', { n: fmt.num(stops.length) })}</p>}
    </section>
  );
}

function PeriodSummary({ data }: { data: Record<string, unknown> }) {
  const fmt = usePlanFormat();
  const p = periodFromData(data)!;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]" data-testid="ai-record-period">
      <dt className="text-ink-3">{t('ai.periodKind')}</dt>
      <dd className="text-ink-1">{codeText('p8.kind', p.kind)}</dd>
      <dt className="text-ink-3">{t('ai.period')}</dt>
      <dd className="text-ink-1">{fmt.period(p.kind, p.start, p.end)}</dd>
    </dl>
  );
}

/**
 * Code review H2: the record as the requester submitted it — the record's own `$ctx` (entity, record, state), master
 * options loaded, every stored value shown (also fields the approver's roles would hide) and stored calculated values.
 */
function ReviewRecord({ r }: { r: ApprovalRequestDetail }) {
  const context = useMemo(() => ({ data: { entityKey: r.entityKey, recordId: r.record.id, state: r.record.stateKey } }), [r.entityKey, r.record.id, r.record.stateKey]);
  if (!r.form.schema) return null;
  return (
    <>
      {r.record.positionsHidden && <PlacesHidden className="mb-3" />}
      <FormRenderer schema={r.form.schema} values={r.record.data} onChange={noop} reviewMode placesHidden={r.record.positionsHidden} loadOptions={loadOptions} context={context} idPrefix="ai-rec" />
    </>
  );
}
const noop = () => undefined;

function ActionsBar({ r, onAct }: { r: ApprovalRequestDetail; onAct: (a: ApprovalAction) => void }) {
  const c = r.can;
  if (!c.approve && !c.reject && !c.return && !c.delegate && !c.comment && !c.cancel) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="ai-actions">
      {c.approve && <Button size="sm" variant="primary" icon={CheckCheck} onClick={() => onAct('APPROVE')} data-testid="ai-approve">{t('ai.approve')}</Button>}
      {c.reject && <Button size="sm" variant="secondary" className="text-red-700 ring-red-300 hover:bg-red-50 hover:ring-red-400" icon={X} onClick={() => onAct('REJECT')} data-testid="ai-reject">{t('ai.reject')}</Button>}
      {c.return && <Button size="sm" variant="secondary" icon={Undo2} onClick={() => onAct('RETURN')} data-testid="ai-return">{t('ai.return')}</Button>}
      {c.delegate && <Button size="sm" variant="secondary" icon={UserRoundCheck} onClick={() => onAct('DELEGATE')} data-testid="ai-delegate">{t('ai.delegate')}</Button>}
      {c.comment && <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => onAct('COMMENT')} data-testid="ai-comment">{t('ai.comment')}</Button>}
      {c.cancel && <Button size="sm" variant="ghost" onClick={() => onAct('CANCEL')} data-testid="ai-cancel">{t('ai.cancelRequest')}</Button>}
    </div>
  );
}

const COMMENT_REQUIRED: ApprovalAction[] = ['REJECT', 'RETURN', 'DELEGATE', 'COMMENT'];
function ActionDialog({ r, action, onClose, onSwitch }: { r: ApprovalRequestDetail; action: ApprovalAction; onClose: (changed: boolean) => void; onSwitch?: (a: ApprovalAction) => void }) {
  const [comment, setComment] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // A retry is a replay; a changed decision after an unclear answer is a new one (review of 9e7203e).
  const op = useOperationId();
  const needComment = COMMENT_REQUIRED.includes(action);
  const stale = error instanceof ApiError && error.code === 'CONFLICT' && ['REQUEST_CHANGED', 'ALREADY_DECIDED'].includes(String((error.details as { reason?: string } | undefined)?.reason));
  // P11-C65: the person who would get the work has left or is out of range; the request stays open, nothing moved
  const receiverGone = error instanceof ApiError && error.code === 'CONFLICT' && (error.details as { reason?: string } | undefined)?.reason === 'RECEIVER_NOT_AVAILABLE';
  const run = async () => {
    setBusy(true);
    setError(null);
    const payload = { action, version: r.version, ...(comment.trim() ? { comment: comment.trim() } : {}), ...(action === 'DELEGATE' ? { delegateToUserId: to } : {}) };
    try {
      const res = await approvalsApi.act(r.id, { ...payload, operationId: op.idFor(payload) });
      op.succeeded(t(`ai.done.${action}` as MessageKey, { status: statusText(res.status) }), { replayed: res.replayed });
      onClose(true);
    } catch (e) {
      op.failed(e, payload);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose(stale)}
      title={t(`ai.dlg.${action}` as MessageKey, { title: r.title })}
      size="md"
      footer={
        stale ? (
          <Button variant="primary" onClick={() => onClose(true)} data-testid="ai-reload">{t('ai.reload')}</Button>
        ) : receiverGone && onSwitch && r.can.reject ? (
          <>
            <Button variant="ghost" onClick={() => onClose(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={() => onSwitch('REJECT')} data-testid="ai-reject-instead">{t('ai.rejectInstead')}</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onClose(false)} disabled={busy}>{t('common.cancel')}</Button>
            <Button loading={busy} variant={action === 'REJECT' ? 'danger' : 'primary'} disabled={(needComment && !comment.trim()) || (action === 'DELEGATE' && !to)} onClick={run} data-testid="ai-confirm">{t(`ai.confirm.${action}` as MessageKey)}</Button>
          </>
        )
      }
    >
      <div className="space-y-3" data-testid="ai-dialog">
        {action === 'DELEGATE' && <UserPicker label={t('ai.delegateTo')} value={to} onChange={setTo} testId="ai-delegate-to" />}
        <Field label={needComment ? t('ai.reasonRequired') : t('ai.commentOptional')} required={needComment} htmlFor="ai-comment-input">
          <Textarea id="ai-comment-input" rows={3} value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} data-testid="ai-comment-input" />
        </Field>
        {stale ? <Callout tone="warning" title={t('ai.staleTitle')}>{errorMessage(error)}</Callout> : <ActionError error={error} />}
        <OverlapNote op={op} />
      </div>
    </Dialog>
  );
}

const NO_ROWS: ApprovalInboxItem[] = [];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** §11.13: the period cell in the org's date format — the server label only when it is words, not an ISO span. */
function periodCell(p: ApprovalInboxItem['period'], fmt: ReturnType<typeof usePlanFormat>): string {
  if (!p) return '—';
  if (ISO_DAY.test(p.start) && ISO_DAY.test(p.end)) return p.start === p.end ? fmt.date(p.start) : fmt.range(p.start, p.end);
  return p.label || '—';
}

/** An amount in its own currency (a request's currency may differ from the organization's). */
function moneyOf(value: number, currency: string, locale: string | null | undefined): string {
  try {
    return new Intl.NumberFormat(locale ?? undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${currency} ${value}`;
  }
}
