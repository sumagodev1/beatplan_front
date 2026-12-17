/**
 * Daily plan publish (PHASE8_CONTRACT §2 daily plans, §8): for one day, every person in scope with the day's slice of
 * their approved weekly plan (visits, carried-in work), whether it is ready, blocked (and why) or published. Publishing
 * creates the day's visits — one call for the selection, the server reports what it skipped. The organization's lock
 * time and same-day change rule are shown.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { CalendarCheck, Lock, Send } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Callout, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Select, Button, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { dailyApi } from './api';
import type { DailyRow, PublishResult } from './schemas';
import { codeText, StateBadge, usePlanFormat, useP8, weekdayOf, nameOf } from './ui';

export default function DailyPublishPage() {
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
  const date = /^\d{4}-\d{2}-\d{2}$/.test(f('date')) ? f('date') : orgDayOf();
  const status = (['READY', 'PUBLISHED', 'BLOCKED'] as const).find((x) => x === f('status'));
  const [q, setQ] = useState(f('q'));
  const dq = useDebounced(q.trim(), 300);
  const [nodeName, setNodeName] = useState<string | null>(null);
  const lock = useAsync(p.planView ? () => dailyApi.lock(date) : null, [date, p.planView]);
  const list = usePaged(
    p.planView ? (pg) => dailyApi.list({ date, nodeId: f('node') || undefined, q: dq || undefined, status, page: pg, pageSize: 50 }) : null,
    [date, f('node'), dq, status],
    [page, setPage],
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState<PublishResult | null>(null);
  const key = useAttemptKey();
  const rows = list.data?.rows ?? [];
  const ready = rows.filter((r) => !r.published && !r.blocker);
  const chosen = selected.filter((id) => ready.some((r) => r.userId === id));
  const cols: Column<DailyRow>[] = useMemo(
    () => [
      { key: 'user', header: term.employee, cell: (r) => <span className="font-medium text-ink-1">{r.userName}</span> },
      {
        key: 'weekly',
        header: t('p8.daily.weekly'),
        cell: (r) =>
          r.weeklyPlanId ? (
            <Link to={paths.plan(r.weeklyPlanId)} className="inline-flex underline-offset-2 hover:underline" aria-label={t('p8.daily.openWeekly', { name: r.userName })}>
              <StateBadge state={r.weeklyStatus} />
            </Link>
          ) : (
            <span className="text-ink-3">—</span>
          ),
      },
      { key: 'items', header: t('p8.daily.visits'), align: 'right', cell: (r) => r.itemCount },
      { key: 'carried', header: t('p8.daily.carried'), align: 'right', hideBelow: 'md', cell: (r) => (r.carriedIn ? <Badge tone="amber">{r.carriedIn}</Badge> : '0') },
      {
        key: 'state',
        header: t('p8.plan.status'),
        cell: (r) =>
          r.published ? (
            <span>
              <Badge tone="green">{t('p8.daily.published')}</Badge>
              <span className="ml-1 text-xs text-ink-3">{fmt.time(r.publishedAt)}</span>
            </span>
          ) : r.blocker ? (
            <Badge tone="neutral">{codeText('p8.daily.blocker', r.blocker)}</Badge>
          ) : (
            <Badge tone="blue">{t('p8.daily.ready')}</Badge>
          ),
      },
      { key: 'by', header: t('p8.daily.by'), hideBelow: 'lg', cell: (r) => (r.published ? nameOf(r.publishedBy) : '—') },
    ],
    [fmt, term, paths],
  );
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  return (
    <>
      <PageHeader
        icon={CalendarCheck}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: t('p8.daily.title') }]}
        title={t('p8.daily.title')}
        description={t('p8.daily.subtitle')}
        actions={
          p.planPublish && (
            <Button variant="primary" icon={Send} disabled={chosen.length === 0} onClick={() => setPublishing(true)} data-testid="p8-daily-publish">
              {t('p8.daily.publishN', { n: chosen.length })}
            </Button>
          )
        }
      />
      <FilterBar>
        <Field label={t('p8.daily.date')} className="w-44">
          <Input type="date" inputSize="sm" value={date} onChange={(e) => setF('date', e.target.value)} data-testid="p8-daily-date" />
        </Field>
        <Select
          selectSize="sm"
          className="w-40"
          aria-label={t('p8.plan.status')}
          value={status ?? ''}
          onChange={(v) => setF('status', v)}
          placeholder={t('p8.allStatuses')}
          options={(['READY', 'PUBLISHED', 'BLOCKED'] as const).map((k) => ({ value: k, label: t(`p8.daily.status.${k}` as MessageKey) }))}
        />
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setF('q', v);
          }}
          placeholder={t('p8.daily.search')}
          className="w-full sm:w-56"
        />
      </FilterBar>
      <div className="mb-3 max-w-xl">
        <TerritorySelect
          label={t('p8.plan.node')}
          treeKey={REPORTING_TREE}
          value={f('node') || null}
          name={nodeName}
          onChange={(id, n) => {
            setNodeName(n);
            setF('node', id ?? '');
          }}
          testId="p8-daily-node"
        />
      </div>
      {lock.data && (
        <Callout tone={lock.data.locked ? 'warning' : 'info'} icon={Lock} className="mb-3">
          <span data-testid="p8-daily-lock">
            {weekdayOf(date)} {fmt.date(date)} · {lock.data.locked ? t('p8.daily.locked', { time: fmt.time(lock.data.lockTime) }) : t('p8.daily.locksAt', { time: fmt.time(lock.data.lockTime) })}{' '}
            {codeText('p8.daily.sameDay', lock.data.sameDayChange)}
          </span>
        </Callout>
      )}
      {result && (
        <Callout tone={result.skipped.length ? 'warning' : 'success'} className="mb-3" onDismiss={() => setResult(null)}>
          <span data-testid="p8-daily-result">
            {t('p8.daily.result', { n: result.published, count: result.visitsCreated })}
            {result.skipped.length > 0 && ` ${t('p8.daily.skipped', { n: result.skipped.length, why: [...new Set(result.skipped.map((s) => codeText('p8.daily.blocker', s.reason)))].join(', ') })}`}
          </span>
        </Callout>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarCheck} title={t('p8.daily.empty')} />
      ) : (
        <>
          <DataTable rows={rows} columns={cols} rowKey={(r) => r.userId} sortMode="none" pageSize={100} selectable={p.planPublish} selected={selected} onSelectedChange={setSelected} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
          {p.planPublish && selected.length > chosen.length && <p className="mt-1 text-xs text-ink-3">{t('p8.daily.notReady', { n: selected.length - chosen.length })}</p>}
        </>
      )}
      {publishing && (
        <ReasonDialog
          open
          title={t('p8.daily.publishN', { n: chosen.length })}
          description={t('p8.daily.publishHint', { n: chosen.length, count: ready.filter((r) => chosen.includes(r.userId)).reduce((s, r) => s + r.itemCount, 0), date: fmt.date(date) })}
          confirmLabel={t('p8.daily.publish')}
          onClose={() => setPublishing(false)}
          onConfirm={async (reason) => {
            const body = { date, userIds: chosen, reason };
            const r = await dailyApi.publish(body, key(body));
            setResult(r);
            toast.success(t('p8.daily.result', { n: r.published, count: r.visitsCreated }));
            setPublishing(false);
            setSelected([]);
            list.reload();
          }}
        />
      )}
    </>
  );
}
