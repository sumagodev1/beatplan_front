/**
 * Exceptions centre (PHASE8_CONTRACT §5, §8; shapes §11.4): queues by kind (missed, pending, absence, present without
 * visits), status, person and owner, server-paged (open first, newest day first). Each open exception — or a selection —
 * is rescheduled, reassigned, carried forward, cancelled, closed or escalated after a preview built from the target
 * person's weekly plan (§11.2 impact: day capacity and working day; duplicates; the open visit cancelled; the
 * carry-forward count). The detail shows the full carry-forward chain: pending work never disappears and every step
 * stays on record. A carry-forward waiting for approval blocks other actions (409 APPROVAL_PENDING).
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { AlertTriangle, CalendarClock, ListChecks, UserMinus } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Select, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { MasterSelect, PersonSelect, useMaster } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { orgDayOf } from '@/lib/time';
import { exceptionsApi, plansApi, type ExceptionActionInput } from './api';
import { EXCEPTION_KINDS, type ExceptionAction, type ExceptionDetail, type ExceptionKind, type ExceptionRow } from './schemas';
import { codeText, usePlanFormat, useP8 } from './ui';

const KIND_TONE = { MISSED: 'red', PENDING: 'amber', ABSENCE: 'violet', PRESENT_NO_VISIT: 'sky' } as const;
/** Open exceptions per kind, and those I own: page totals of the list (no counts endpoint in §11.4). */
async function openCounts() {
  const total = (q: Parameters<typeof exceptionsApi.list>[0]) => exceptionsApi.list({ ...q, status: 'OPEN', page: 1, pageSize: 1 }).then((r) => r.total ?? r.rows.length);
  const [kinds, mine] = await Promise.all([Promise.all(EXCEPTION_KINDS.map((k) => total({ kind: k }))), total({ mine: true })]);
  return { byKind: Object.fromEntries(EXCEPTION_KINDS.map((k, i) => [k, kinds[i]])) as Record<ExceptionKind, number>, mine };
}

export default function ExceptionsPage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const kind = (EXCEPTION_KINDS as readonly string[]).includes(f('kind')) ? (f('kind') as ExceptionKind) : '';
  const status = f('status') || 'OPEN';
  const mine = f('mine') === '1';
  const [userName, setUserName] = useState<string | null>(null);
  const counts = useAsync(p.exceptionView ? openCounts : null, [p.exceptionView]);
  const list = usePaged(
    p.exceptionView ? (pg) => exceptionsApi.list({ kind: kind || undefined, status: status === 'ALL' ? undefined : status, mine, userId: f('user') || undefined, page: pg, pageSize: 25 }) : null,
    [kind, status, mine, f('user')],
    [page, setPage],
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<ExceptionAction | null>(null);
  const reloadAll = () => {
    list.reload();
    counts.reload();
    setSelected([]);
  };
  const cols: Column<ExceptionRow>[] = useMemo(
    () => [
      { key: 'date', header: t('p8.exc.date'), cell: (r) => fmt.date(r.date) },
      { key: 'kind', header: t('p8.exc.kind'), cell: (r) => <Badge tone={KIND_TONE[r.kind]}>{t(`p8.exc.kind.${r.kind}` as MessageKey)}</Badge> },
      { key: 'user', header: term.employee, cell: (r) => r.userName ?? '—' },
      { key: 'customer', header: term.customer, cell: (r) => r.customerName ?? '—' },
      { key: 'reason', header: t('p8.exc.reason'), hideBelow: 'md', cell: (r) => <ReasonText code={r.reasonCode} remark={r.remark} /> },
      {
        key: 'carryCount',
        header: t('p8.exc.carried'),
        align: 'right',
        cell: (r) => (r.carryForwardCount > 0 ? <Badge tone={r.carryForwardCount >= 2 ? 'red' : 'amber'}>{r.carryForwardCount}</Badge> : '0'),
      },
      {
        key: 'status',
        header: t('p8.exc.status'),
        cell: (r) => (
          <span className="inline-flex flex-wrap gap-1">
            <Badge tone={r.status === 'OPEN' ? 'amber' : r.status === 'ACTIONED' ? 'blue' : 'neutral'}>{t(`p8.exc.status.${r.status}` as MessageKey)}</Badge>
            {r.pendingAction && <Badge tone="violet">{t('p8.exc.awaitingApproval')}</Badge>}
            {r.escalationLevel > 0 && <Badge tone="red">{t('p8.exc.escalatedN', { n: r.escalationLevel })}</Badge>}
          </span>
        ),
      },
      { key: 'owner', header: t('p8.exc.owner'), hideBelow: 'lg', cell: (r) => r.ownerName ?? '—' },
    ],
    [fmt, term],
  );
  if (!p.exceptionView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'exception.record.view' } }} />;
  const byKind: Partial<Record<ExceptionKind, number>> = counts.data?.byKind ?? {};
  return (
    <>
      <PageHeader
        icon={AlertTriangle}
        title={t('p8.exc.title')}
        description={t('p8.exc.subtitle')}
        actions={
          p.replanManage && (
            <Link
              to={paths.replanning}
              className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium text-brand-700 ring-1 ring-line-strong ring-inset hover:bg-mint"
              data-testid="p8-exc-replan-link"
            >
              <UserMinus size={16} aria-hidden /> {t('p8.replan.title')}
            </Link>
          )
        }
      />
      <Tabs
        className="mb-3"
        value={kind || 'ALL'}
        onChange={(v) => setF('kind', v === 'ALL' ? '' : v)}
        items={[{ key: 'ALL', label: t('p8.exc.all') }, ...EXCEPTION_KINDS.map((k) => ({ key: k, label: t(`p8.exc.kind.${k}` as MessageKey), count: byKind[k] ?? undefined }))]}
      />
      <FilterBar>
        <Select
          selectSize="sm"
          className="w-36"
          aria-label={t('p8.exc.status')}
          value={status}
          onChange={(v) => setF('status', v === 'OPEN' ? '' : v)}
          options={[
            { value: 'OPEN', label: t('p8.exc.status.OPEN') },
            { value: 'ACTIONED', label: t('p8.exc.status.ACTIONED') },
            { value: 'CLOSED', label: t('p8.exc.status.CLOSED') },
            { value: 'ALL', label: t('p8.allStatuses') },
          ]}
          data-testid="p8-exc-status"
        />
        <Checkbox checked={mine} onChange={(on) => setF('mine', on ? '1' : '')} label={t('p8.exc.mine', { n: counts.data?.mine ?? 0 })} data-testid="p8-exc-mine" />
      </FilterBar>
      <div className="mb-3 max-w-xl">
        <PersonSelect
          label={term.employee}
          value={f('user') || null}
          name={userName}
          onChange={(id, n) => {
            setUserName(n);
            setF('user', id ?? '');
          }}
          noneLabel={t('p8.everyone')}
          testId="p8-exc-user"
        />
      </div>
      {p.exceptionAction && selected.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-mint px-3 py-2" role="region" aria-label={t('p8.exc.bulkLabel')} data-testid="p8-exc-bulk">
          <span className="mr-auto text-[13px] font-medium">{t('p8.exc.selected', { n: selected.length })}</span>
          {(['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL', 'CLOSE'] as const).map((a) => (
            <Button key={a} size="xs" onClick={() => setBulk(a)} data-testid={`p8-exc-bulk-${a}`}>
              {t(`p8.exc.action.${a}` as MessageKey)}
            </Button>
          ))}
        </div>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={ListChecks} title={t('p8.exc.empty')} description={t('p8.exc.emptyHint')} />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(r) => r.id}
            pageSize={100}
            selectable={p.exceptionAction}
            selected={selected}
            onSelectedChange={setSelected}
            sortMode="none"
            onRowClick={(r) => setOpenId(r.id)}
            rowLabel={(r) => t('p8.exc.open', { name: r.customerName ?? '—', date: fmt.date(r.date) })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {openId && <ExceptionDrawer id={openId} onClose={() => setOpenId(null)} onChanged={reloadAll} />}
      {bulk && <ActionDialog rows={(list.data?.rows ?? []).filter((r) => selected.includes(r.id))} action={bulk} onClose={() => setBulk(null)} onDone={reloadAll} />}
    </>
  );
}

function ReasonText({ code, remark }: { code: string | null; remark: string | null }) {
  const m = useMaster('missed_reason');
  if (!code && !remark) return <span className="text-ink-3">—</span>;
  return (
    <span>
      {code ? m.label(code) : null}
      {remark ? <span className="block text-xs text-ink-3">{remark}</span> : null}
    </span>
  );
}

function ExceptionDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const res = useAsync(() => exceptionsApi.get(id), [id]);
  const reasons = useMaster('missed_reason');
  const [action, setAction] = useState<ExceptionAction | null>(null);
  const e = res.data;
  return (
    <Drawer open onClose={onClose} title={t('p8.exc.detail')} description={e ? `${e.customerName ?? '—'} · ${fmt.date(e.date)}` : undefined} width="lg">
      <div data-testid="p8-exc-detail">
        {res.error && !e ? (
          <ErrorState error={res.error} onRetry={res.reload} compact />
        ) : !e ? (
          <LoadingState />
        ) : (
          <div className="space-y-4">
            <KeyValue
              items={[
                { label: t('p8.exc.kind'), value: t(`p8.exc.kind.${e.kind}` as MessageKey) },
                { label: t('p8.exc.status'), value: t(`p8.exc.status.${e.status}` as MessageKey) },
                { label: term.employee, value: e.userName ?? '—' },
                { label: term.customer, value: e.customerName ?? '—' },
                { label: t('p8.exc.reason'), value: <ReasonText code={e.reasonCode} remark={e.remark} /> },
                { label: t('p8.exc.owner'), value: e.escalationLevel > 0 ? `${e.ownerName ?? '—'} · ${t('p8.exc.escalatedN', { n: e.escalationLevel })}` : (e.ownerName ?? '—') },
                { label: t('p8.exc.source'), value: codeText('p8.exc.sourceOf', e.source) },
              ]}
            />
            {e.pendingAction && (
              <Callout tone="info" data-testid="p8-exc-pending">
                {t('p8.exc.pendingApproval', { action: codeText('p8.exc.action', String((e.pendingAction as { action?: unknown }).action ?? '')) })}
              </Callout>
            )}
            {p.exceptionAction && e.status === 'OPEN' && !e.pendingAction && (
              <div className="flex flex-wrap gap-2" data-testid="p8-exc-actions">
                {(e.planItemId ? (['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL', 'CLOSE', 'ESCALATE'] as const) : (['CLOSE', 'ESCALATE'] as const)).map((a) => (
                  <Button key={a} size="sm" variant={a === 'CANCEL' || a === 'CLOSE' ? 'ghost' : 'secondary'} onClick={() => setAction(a)} data-testid={`p8-exc-act-${a}`}>
                    {t(`p8.exc.action.${a}` as MessageKey)}
                  </Button>
                ))}
              </div>
            )}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.exc.chain')}</h3>
              {e.chain.length === 0 ? (
                <p className="text-[13px] text-ink-3">{t('p8.exc.noChain')}</p>
              ) : (
                <ol className="space-y-2" data-testid="p8-exc-chain">
                  {e.chain.map((c) => (
                    <li key={c.id} className="rounded-lg border border-line p-2 text-[13px]">
                      <p className="font-medium text-ink-1">
                        {t('p8.exc.chainStep', { n: c.chainCount })} · {codeText('p8.exc.action', c.decision)}
                        {!c.toItemId && (
                          <Badge tone="amber" className="ml-1">
                            {t('p8.exc.waitingWeek')}
                          </Badge>
                        )}
                      </p>
                      <p className="text-ink-2">
                        {t('p8.exc.chainMove', { from: fmt.date(c.originalDate), fromUser: c.originalUserName ?? '—', to: fmt.date(c.newDate), toUser: c.newUserName ?? '—' })}
                      </p>
                      <p className="text-xs text-ink-3">
                        {fmt.dateTime(c.at)}
                        {c.reasonCode ? ` · ${reasons.label(c.reasonCode)}` : ''}
                        {c.remark ? ` · ${c.remark}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.exc.actions')}</h3>
              {e.actions.length === 0 ? (
                <p className="text-[13px] text-ink-3">{t('p8.exc.noActions')}</p>
              ) : (
                <Timeline
                  items={e.actions.map((a) => ({
                    id: a.id,
                    title: codeText('p8.exc.action', a.action),
                    meta: `${fmt.dateTime(a.at)} · ${a.actorName ?? (a.params && (a.params as { auto?: unknown }).auto ? t('p8.exc.automatic') : '—')}`,
                    body: [a.newDate ? fmt.date(a.newDate) : null, a.reason ? reasons.label(a.reason) : null, a.remark].filter(Boolean).join(' · ') || undefined,
                  }))}
                />
              )}
            </section>
          </div>
        )}
      </div>
      {action && e && (
        <ActionDialog
          rows={[e]}
          detail={e}
          action={action}
          onClose={() => setAction(null)}
          onDone={() => {
            res.reload();
            onChanged();
          }}
        />
      )}
    </Drawer>
  );
}

/** What an action would do, read from the target person's weekly plan (§11.2 impact) — the server re-checks it. */
interface ActionPreview {
  creates: { name: string; date: string; user: string } | null;
  cancelsVisit: boolean;
  capacity: { planned: number; max: number } | null;
  nonWorking: string | null;
  duplicate: boolean;
  noWeekPlan: boolean;
  carryNumber: number | null;
  escalates: boolean;
}
async function previewOf(e: ExceptionDetail, input: ExceptionActionInput, userName: string | null): Promise<ActionPreview> {
  const moves = input.action === 'RESCHEDULE' || input.action === 'REASSIGN' || input.action === 'CARRY_FORWARD';
  const out: ActionPreview = {
    creates: null,
    cancelsVisit: Boolean(e.visitId) && (moves || input.action === 'CANCEL'),
    capacity: null,
    nonWorking: null,
    duplicate: false,
    noWeekPlan: false,
    carryNumber: input.action === 'CARRY_FORWARD' ? e.carryForwardCount + 1 : null,
    escalates: input.action === 'ESCALATE',
  };
  if (!moves) return out;
  const user = input.userId ?? e.userId;
  const date = input.date ?? (input.action === 'REASSIGN' ? (e.date >= orgDayOf() ? e.date : orgDayOf()) : orgDayOf());
  out.creates = { name: e.customerName ?? '—', date, user: input.userId ? (userName ?? '—') : (e.userName ?? '—') };
  const week = (await plansApi.list({ kind: 'WEEK', ownerUserId: user, from: date, to: date, pageSize: 5 })).rows.find((r) => r.statusCategory !== 'CANCELLED');
  if (!week) {
    out.noWeekPlan = true;
    return out;
  }
  const [impact, detail] = await Promise.all([plansApi.impact(week.id), plansApi.get(week.id)]);
  const day = impact.days.find((d) => d.date === date);
  if (day) {
    if (day.capacity !== null) out.capacity = { planned: day.planned + 1, max: day.capacity };
    if (!day.working) out.nonWorking = day.reason ?? 'NOT_WORKING_DAY';
  }
  out.duplicate = Boolean(e.customerId) && detail.items.some((i) => i.date === date && i.customerId === e.customerId && i.state === 'PLANNED');
  return out;
}

/** One action for one exception (preview first) or for a selection (bulk; results per row). */
function ActionDialog({ rows, detail, action, onClose, onDone }: { rows: ExceptionRow[]; detail?: ExceptionDetail; action: ExceptionAction; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const tomorrow = useMemo(() => {
    const d = new Date(`${orgDayOf()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, []);
  const [date, setDate] = useState(action === 'REASSIGN' ? '' : tomorrow);
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [preview, setPreview] = useState<ActionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [results, setResults] = useState<{ id: string; ok: boolean; message: string | null }[] | null>(null);
  const key = useAttemptKey();
  const needsDate = action === 'RESCHEDULE' || action === 'CARRY_FORWARD';
  const needsUser = action === 'REASSIGN';
  const needsReason = action === 'CANCEL' || action === 'CLOSE';
  const reason = reasonCode ?? (needsReason ? remark.trim() || null : null);
  const input: ExceptionActionInput = { action, date: date || undefined, userId: user.id ?? undefined, reason: reason ?? undefined, remark: remark.trim() || undefined };
  const missing = (needsDate && !date) || (needsUser && !user.id) || (needsReason && !reason);
  const single = rows.length === 1 && detail;
  const reset = () => setPreview(null);
  const doPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewOf(detail!, input, user.name));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (single) {
        await exceptionsApi.act(detail.id, { ...input, version: detail.version }, key({ id: detail.id, ...input }));
        toast.success(t('p8.exc.done'));
        onDone();
        onClose();
      } else {
        const body = { ...input, items: rows.map((r) => ({ id: r.id, version: r.version })) };
        const r = await exceptionsApi.bulk(body, key(body));
        setResults(r.map((x) => ({ id: x.id, ok: x.ok, message: x.error?.message ?? null })));
        onDone();
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const title = t(`p8.exc.action.${action}` as MessageKey);
  const okCount = results?.filter((r) => r.ok).length ?? 0;
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={rows.length > 1 ? t('p8.exc.bulkTitle', { action: title, n: rows.length }) : title}
      description={t(`p8.exc.actionHint.${action}` as MessageKey)}
      tone={action === 'CANCEL' ? 'danger' : 'default'}
      size="md"
      footer={
        results ? (
          <Button variant="primary" onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            {single && !preview ? (
              <Button variant="primary" disabled={missing} loading={busy} onClick={() => void doPreview()} data-testid="p8-exc-preview">
                {t('p8.exc.preview')}
              </Button>
            ) : (
              <Button variant={action === 'CANCEL' ? 'danger' : 'primary'} disabled={missing || Boolean(preview?.duplicate)} loading={busy} onClick={() => void run()} data-testid="p8-exc-confirm">
                {title}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-3" data-testid="p8-exc-action">
        {results ? (
          <div data-testid="p8-exc-results">
            <Callout tone={okCount === results.length ? 'success' : 'warning'}>{t('p8.exc.bulkDone', { ok: okCount, n: results.length })}</Callout>
            <ul className="mt-2 space-y-1 text-[13px]">
              {results
                .filter((r) => !r.ok)
                .map((r) => (
                  <li key={r.id} className="text-red-700">
                    {r.message}
                  </li>
                ))}
            </ul>
          </div>
        ) : (
          <>
            {needsDate || needsUser ? (
              <Field label={needsUser ? t('p8.exc.newDateOptional') : t('p8.exc.newDate')} required={needsDate}>
                <Input
                  type="date"
                  min={orgDayOf()}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    reset();
                  }}
                  data-testid="p8-exc-date"
                />
              </Field>
            ) : null}
            {(needsUser || action === 'CARRY_FORWARD') && (
              <PersonSelect
                label={needsUser ? t('p8.exc.newUser', { employee: term.employee }) : t('p8.exc.carryTo', { employee: term.employee })}
                value={user.id}
                name={user.name}
                onChange={(id, name) => {
                  setUser({ id, name });
                  reset();
                }}
                allowNone={!needsUser}
                noneLabel={t('p8.exc.samePerson')}
                testId="p8-exc-user-pick"
              />
            )}
            {action !== 'ESCALATE' && (
              <MasterSelect
                listKey="missed_reason"
                label={t('p8.exc.reasonCode')}
                required={needsReason && !remark.trim()}
                value={reasonCode}
                onChange={(v) => {
                  setReasonCode(v);
                  reset();
                }}
              />
            )}
            <Field label={t('p8.exc.remark')} hint={needsReason ? t('p8.exc.reasonOrRemark') : undefined}>
              <Textarea
                rows={2}
                maxLength={500}
                value={remark}
                onChange={(e) => {
                  setRemark(e.target.value);
                  reset();
                }}
                data-testid="p8-exc-remark"
              />
            </Field>
            {preview && <PreviewView preview={preview} />}
            {!single && <p className="text-xs text-ink-3">{t('p8.exc.bulkHint')}</p>}
            <ActionError error={error} />
          </>
        )}
      </div>
    </Dialog>
  );
}

function PreviewView({ preview }: { preview: ActionPreview }) {
  const fmt = usePlanFormat();
  const over = preview.capacity && preview.capacity.planned > preview.capacity.max;
  return (
    <div className="rounded-lg border border-line p-3 text-[13px]" data-testid="p8-exc-impact">
      <h3 className="mb-1 font-semibold text-ink-1">
        <CalendarClock size={14} className="mr-1 inline" aria-hidden />
        {t('p8.exc.impactTitle')}
      </h3>
      <ul className="space-y-1 text-ink-2">
        {preview.creates && <li>{t('p8.exc.impactCreates', { name: preview.creates.name, date: fmt.date(preview.creates.date), user: preview.creates.user })}</li>}
        {preview.cancelsVisit && <li>{t('p8.exc.impactCancelsVisit')}</li>}
        {preview.capacity && (
          <li className={over ? 'text-red-700' : ''} data-testid="p8-exc-impact-capacity">
            {t('p8.exc.impactCapacity', { date: fmt.date(preview.creates?.date ?? ''), n: preview.capacity.planned, max: preview.capacity.max })}
          </li>
        )}
        {preview.nonWorking && <li className="text-amber-800">{t('p8.exc.impactNonWorking', { what: codeText('p8.blocked', preview.nonWorking) })}</li>}
        {preview.duplicate && (
          <li className="text-red-700" data-testid="p8-exc-impact-duplicate">
            {t('err.CONFLICT.DUPLICATE_VISIT')}
          </li>
        )}
        {preview.noWeekPlan && <li className="text-amber-800">{t('p8.exc.impactNoWeek')}</li>}
        {preview.carryNumber !== null && (
          <li className={preview.carryNumber >= 2 ? 'font-medium text-amber-800' : ''} data-testid="p8-exc-impact-carry">
            {t('p8.exc.impactCarryN', { n: preview.carryNumber })}
          </li>
        )}
        {preview.escalates && <li>{t('p8.exc.impactEscalatesUp')}</li>}
      </ul>
    </div>
  );
}
