/**
 * Exceptions centre (PHASE8_CONTRACT §5, §8): queues by kind (missed, pending, absence, present without visits),
 * status and owner, server-paged and sorted. Each exception — or a selection — is rescheduled, reassigned, carried
 * forward, cancelled or escalated after an impact preview (the new visit, capacity, duplicates, blocked days, whether
 * this carry-forward reaches the escalation count). The detail shows the full carry-forward chain: pending work never
 * disappears and every step stays on record.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { AlertTriangle, CalendarClock, ListChecks, UserMinus } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterBar,
  Input,
  KeyValue,
  PageHeader,
  SearchInput,
  Select,
  Tabs,
  Textarea,
  Timeline,
  type Column,
} from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { MasterSelect, PersonSelect, useMaster } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { orgDayOf } from '@/lib/time';
import { EXCEPTION_SORTS, exceptionsApi, type ExceptionActionInput, type ExceptionSort } from './api';
import { EXCEPTION_KINDS, type ActionImpact, type ExceptionAction, type ExceptionDetail, type ExceptionKind, type ExceptionRow } from './schemas';
import { codeText, usePlanFormat, useP8, nameOf } from './ui';

const KIND_TONE = { MISSED: 'red', PENDING: 'amber', ABSENCE: 'violet', PRESENT_NO_VISIT: 'sky' } as const;
const isSort = (v: string): v is ExceptionSort => (EXCEPTION_SORTS as readonly string[]).includes(v);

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
  const [q, setQ] = useState(f('q'));
  const dq = useDebounced(q.trim(), 300);
  const [userName, setUserName] = useState<string | null>(null);
  const sort: ExceptionSort = isSort(f('sort')) ? (f('sort') as ExceptionSort) : '-date';
  const counts = useAsync(p.exceptionView ? () => exceptionsApi.counts() : null, [p.exceptionView]);
  const list = usePaged(
    p.exceptionView
      ? (pg) => exceptionsApi.list({ kind: kind || undefined, status: status === 'ALL' ? undefined : status, mine, userId: f('user') || undefined, q: dq || undefined, sort, page: pg, pageSize: 25 })
      : null,
    [kind, status, mine, f('user'), dq, sort],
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
      { key: 'date', header: t('p8.exc.date'), sortable: true, cell: (r) => fmt.date(r.date) },
      { key: 'kind', header: t('p8.exc.kind'), cell: (r) => <Badge tone={KIND_TONE[r.kind]}>{t(`p8.exc.kind.${r.kind}` as MessageKey)}</Badge> },
      { key: 'user', header: term.employee, sortable: true, cell: (r) => r.user.name },
      { key: 'customer', header: term.customer, cell: (r) => nameOf(r.customer) },
      { key: 'reason', header: t('p8.exc.reason'), hideBelow: 'md', cell: (r) => <ReasonText code={r.reasonCode} remark={r.remark} /> },
      {
        key: 'carryCount',
        header: t('p8.exc.carried'),
        sortable: true,
        align: 'right',
        cell: (r) => (r.carryCount > 0 ? <Badge tone={r.carryCount >= 2 ? 'red' : 'amber'}>{r.carryCount}</Badge> : '0'),
      },
      {
        key: 'status',
        header: t('p8.exc.status'),
        cell: (r) => <Badge tone={r.status === 'OPEN' ? 'amber' : r.status === 'ACTIONED' ? 'blue' : 'neutral'}>{t(`p8.exc.status.${r.status}` as MessageKey)}</Badge>,
      },
      { key: 'owner', header: t('p8.exc.owner'), hideBelow: 'lg', cell: (r) => nameOf(r.owner) },
    ],
    [fmt, term],
  );
  if (!p.exceptionView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'exception.record.view' } }} />;
  const byKind = counts.data?.byKind ?? {};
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
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setF('q', v);
          }}
          placeholder={t('p8.exc.search')}
          className="w-full sm:w-56"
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
          {(['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL'] as const).map((a) => (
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
            sortMode="server"
            sort={sort.startsWith('-') ? { key: sort.slice(1), dir: 'desc' } : { key: sort, dir: 'asc' }}
            onSortChange={(s) => setF('sort', !s ? '' : s.key === 'date' ? (s.dir === 'desc' ? '' : 'date') : isSort(s.key) ? s.key : '')}
            onRowClick={(r) => setOpenId(r.id)}
            rowLabel={(r) => t('p8.exc.open', { name: nameOf(r.customer), date: fmt.date(r.date) })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {openId && <ExceptionDrawer id={openId} onClose={() => setOpenId(null)} onChanged={reloadAll} />}
      {bulk && <ActionDialog ids={selected} action={bulk} onClose={() => setBulk(null)} onDone={reloadAll} />}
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
  const [action, setAction] = useState<ExceptionAction | null>(null);
  const e = res.data;
  return (
    <Drawer open onClose={onClose} title={t('p8.exc.detail')} description={e ? `${nameOf(e.customer)} · ${fmt.date(e.date)}` : undefined} width="lg">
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
                { label: term.employee, value: e.user.name },
                { label: term.customer, value: nameOf(e.customer) },
                { label: t('p8.exc.reason'), value: <ReasonText code={e.reasonCode} remark={e.remark} /> },
                { label: t('p8.exc.owner'), value: nameOf(e.owner) },
              ]}
            />
            {p.exceptionAction && e.status !== 'CLOSED' && (
              <div className="flex flex-wrap gap-2" data-testid="p8-exc-actions">
                {(['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL', 'ESCALATE'] as const).map((a) => (
                  <Button key={a} size="sm" variant={a === 'CANCEL' ? 'ghost' : 'secondary'} onClick={() => setAction(a)} data-testid={`p8-exc-act-${a}`}>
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
                        {t('p8.exc.chainStep', { n: c.seq })} · {codeText('p8.exc.action', c.decision)}
                      </p>
                      <p className="text-ink-2">
                        {t('p8.exc.chainMove', { from: fmt.date(c.originalDate), fromUser: nameOf(c.originalUser), to: c.newDate ? fmt.date(c.newDate) : '—', toUser: nameOf(c.newUser) })}
                      </p>
                      <p className="text-xs text-ink-3">
                        {fmt.dateTime(c.at)} · {nameOf(c.actor)}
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
                    meta: `${fmt.dateTime(a.at)} · ${nameOf(a.actor)}`,
                    body: [a.newDate ? fmt.date(a.newDate) : null, a.newUser?.name, a.remark].filter(Boolean).join(' · ') || undefined,
                  }))}
                />
              )}
            </section>
          </div>
        )}
      </div>
      {action && e && (
        <ActionDialog
          ids={[e.id]}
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

/** One action for one exception (impact preview first) or for a selection (bulk; results per row). */
function ActionDialog({ ids, detail, action, onClose, onDone }: { ids: string[]; detail?: ExceptionDetail; action: ExceptionAction; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const tomorrow = useMemo(() => {
    const d = new Date(`${orgDayOf()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, []);
  const [newDate, setNewDate] = useState(action === 'REASSIGN' ? '' : tomorrow);
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [impact, setImpact] = useState<ActionImpact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [results, setResults] = useState<{ id: string; ok: boolean; message: string | null }[] | null>(null);
  const key = useAttemptKey();
  const needsDate = action === 'RESCHEDULE' || action === 'CARRY_FORWARD';
  const needsUser = action === 'REASSIGN';
  const needsRemark = action === 'CANCEL';
  const input: ExceptionActionInput = { action, newDate: newDate || null, newUserId: user.id, reasonCode, remark: remark.trim() || null };
  const missing = (needsDate && !newDate) || (needsUser && !user.id) || (needsRemark && !remark.trim());
  const single = ids.length === 1 && detail;
  const preview = async () => {
    setBusy(true);
    setError(null);
    try {
      setImpact(await exceptionsApi.impact(ids[0], input));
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
        await exceptionsApi.act(ids[0], { ...input, version: detail.version }, key({ id: ids[0], ...input }));
        toast.success(t('p8.exc.done'));
        onDone();
        onClose();
      } else {
        const r = await exceptionsApi.bulk({ ...input, ids }, key({ ids, ...input }));
        setResults(r.results.map((x) => ({ id: x.id, ok: x.ok, message: x.error?.message ?? null })));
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
      title={ids.length > 1 ? t('p8.exc.bulkTitle', { action: title, n: ids.length }) : title}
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
            {single && !impact ? (
              <Button variant="primary" disabled={missing} loading={busy} onClick={() => void preview()} data-testid="p8-exc-preview">
                {t('p8.exc.preview')}
              </Button>
            ) : (
              <Button variant={action === 'CANCEL' ? 'danger' : 'primary'} disabled={missing || Boolean(impact?.duplicate)} loading={busy} onClick={() => void run()} data-testid="p8-exc-confirm">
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
                  value={newDate}
                  onChange={(e) => {
                    setNewDate(e.target.value);
                    setImpact(null);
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
                  setImpact(null);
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
                value={reasonCode}
                onChange={(v) => {
                  setReasonCode(v);
                  setImpact(null);
                }}
              />
            )}
            <Field label={needsRemark ? t('p8.exc.cancelReason') : t('p8.exc.remark')} required={needsRemark}>
              <Textarea
                rows={2}
                maxLength={500}
                value={remark}
                onChange={(e) => {
                  setRemark(e.target.value);
                  setImpact(null);
                }}
                data-testid="p8-exc-remark"
              />
            </Field>
            {impact && <ActionImpactView impact={impact} />}
            {!single && <p className="text-xs text-ink-3">{t('p8.exc.bulkHint')}</p>}
            <ActionError error={error} />
          </>
        )}
      </div>
    </Dialog>
  );
}

function ActionImpactView({ impact }: { impact: ActionImpact }) {
  const fmt = usePlanFormat();
  return (
    <div className="rounded-lg border border-line p-3 text-[13px]" data-testid="p8-exc-impact">
      <h3 className="mb-1 font-semibold text-ink-1">
        <CalendarClock size={14} className="mr-1 inline" aria-hidden />
        {t('p8.exc.impactTitle')}
      </h3>
      <ul className="space-y-1 text-ink-2">
        {impact.creates.map((c, i) => (
          <li key={i}>{t('p8.exc.impactCreates', { name: c.customerName ?? '—', date: fmt.date(c.date), user: nameOf(c.user) })}</li>
        ))}
        {impact.cancels > 0 && <li>{t('p8.exc.impactCancels', { n: impact.cancels })}</li>}
        {impact.capacity && (
          <li className={impact.capacity.planned > impact.capacity.max ? 'text-red-700' : ''}>
            {t('p8.exc.impactCapacity', { date: fmt.date(impact.capacity.date), n: impact.capacity.planned, max: impact.capacity.max })}
          </li>
        )}
        {impact.duplicate && (
          <li className="text-red-700" data-testid="p8-exc-impact-duplicate">
            {t('err.CONFLICT.DUPLICATE_VISIT')}
          </li>
        )}
        {impact.escalatesTo && <li>{t('p8.exc.impactEscalates', { name: impact.escalatesTo.name })}</li>}
        {impact.willAutoEscalate && (
          <li className="font-medium text-amber-800" data-testid="p8-exc-impact-auto">
            {t('p8.exc.impactAutoEscalate')}
          </li>
        )}
        {impact.warnings.map((w) => (
          <li key={w} className="text-amber-800">
            {codeText('p8.exc.warn', w)}
          </li>
        ))}
      </ul>
    </div>
  );
}
