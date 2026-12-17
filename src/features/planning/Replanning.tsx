/**
 * Absence replanning (PHASE8_CONTRACT §5.4, §8): the list of absence events and a wizard per event — (1) mark the
 * absence (person, days, reason), (2) the affected visits, (3) team availability per day (planned / capacity, absent),
 * (4) suggestions (same {beat} first, then the teammate with the most room, else carry forward) applied one by one or
 * in bulk, each line editable before it is applied. Applied lines are history, never deleted.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useP8Paths } from './paths';
import { CheckCheck, Plus, UserMinus } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Button, Callout, Card, Checkbox, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, Select, StepperBar, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, ReasonDialog, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { PersonSelect, useMaster } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { replanApi, type ReplanActionInput } from './api';
import type { ReplanDetail, ReplanEvent, ReplanItem } from './schemas';
import { codeText, usePlanFormat, useP8, weekdayOf, nameOf } from './ui';

export function ReplanningListPage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const navigate = useNavigate();
  const [page, setPage] = useUrlPage();
  const [status, setStatus] = useState<'OPEN' | 'RESOLVED' | ''>('OPEN');
  const [creating, setCreating] = useState(false);
  const list = usePaged(p.replanManage ? (pg) => replanApi.list({ status: status || undefined, page: pg, pageSize: 25 }) : null, [status, p.replanManage], [page, setPage]);
  const cols: Column<ReplanEvent>[] = [
    { key: 'user', header: term.employee, cell: (r) => <span className="font-medium text-ink-1">{r.user.name}</span> },
    { key: 'days', header: t('p8.replan.days'), cell: (r) => fmt.range(r.fromDate, r.toDate) },
    { key: 'reason', header: t('p8.replan.reason'), hideBelow: 'md', cell: (r) => r.reason },
    { key: 'trigger', header: t('p8.replan.trigger'), hideBelow: 'lg', cell: (r) => codeText('p8.replan.trigger', r.trigger) },
    { key: 'open', header: t('p8.replan.open'), align: 'right', cell: (r) => t('p8.replan.openOf', { open: r.openCount, n: r.affectedCount }) },
    { key: 'status', header: t('p8.plan.status'), cell: (r) => <Badge tone={r.status === 'OPEN' ? 'amber' : 'green'}>{t(`p8.replan.status.${r.status}` as MessageKey)}</Badge> },
  ];
  if (!p.replanManage) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'replan.record.manage' } }} />;
  return (
    <>
      <PageHeader
        icon={UserMinus}
        breadcrumbs={[{ label: t('p8.exc.title'), to: paths.exceptions }, { label: t('p8.replan.title') }]}
        title={t('p8.replan.title')}
        description={t('p8.replan.subtitle')}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p8-replan-new">
            {t('p8.replan.new')}
          </Button>
        }
      />
      <FilterBar>
        <Select
          selectSize="sm"
          className="w-40"
          aria-label={t('p8.plan.status')}
          value={status}
          onChange={(v) => setStatus(v as 'OPEN' | 'RESOLVED' | '')}
          placeholder={t('p8.allStatuses')}
          options={[
            { value: 'OPEN', label: t('p8.replan.status.OPEN') },
            { value: 'RESOLVED', label: t('p8.replan.status.RESOLVED') },
          ]}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={UserMinus} title={t('p8.replan.empty')} description={t('p8.replan.emptyHint')} />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(r) => r.id}
            sortMode="none"
            pageSize={100}
            onRowClick={(r) => navigate(paths.replanEvent(r.id))}
            rowLabel={(r) => t('p8.replan.openEvent', { name: r.user.name })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <MarkAbsence onClose={() => setCreating(false)} onCreated={(id) => navigate(paths.replanEvent(id))} />}
    </>
  );
}

function MarkAbsence({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const term = useTerm();
  const today = orgDayOf();
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const key = useAttemptKey();
  const missing = [!user.id && term.employee, (!from || !to || to < from) && t('p8.replan.days')].filter((x): x is string => Boolean(x));
  return (
    <ReasonDialog
      open
      title={t('p8.replan.new')}
      description={t('p8.replan.newHint')}
      confirmLabel={t('p8.replan.findAffected')}
      reasonLabel={t('p8.replan.reason')}
      canConfirm={missing.length === 0}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const body = { userId: user.id!, fromDate: from, toDate: to, reason };
        const ev = await replanApi.create(body, key(body));
        onCreated(ev.id);
      }}
    >
      <div className="space-y-3" data-testid="p8-replan-create">
        <PersonSelect label={term.employee} value={user.id} name={user.name} onChange={(id, name) => setUser({ id, name })} allowNone={false} testId="p8-replan-user" />
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('p8.replan.from')} required>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="p8-replan-from" />
          </Field>
          <Field label={t('p8.replan.to')} required error={to && from && to < from ? t('p8.replan.toBeforeFrom') : null}>
            <Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} data-testid="p8-replan-to" />
          </Field>
        </div>
      </div>
    </ReasonDialog>
  );
}

export function ReplanningEventPage() {
  const paths = useP8Paths();
  const { eventId = '' } = useParams();
  const p = useP8();
  const res = useAsync(p.replanManage ? () => replanApi.get(eventId) : null, [eventId, p.replanManage]);
  if (!p.replanManage) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'replan.record.manage' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error))
      return (
        <EmptyState
          icon={UserMinus}
          heading="h1"
          title={t('p8.replan.notFound')}
          action={
            <Link to={paths.replanning} className="text-brand-700 underline underline-offset-2">
              {t('p8.replan.back')}
            </Link>
          }
        />
      );
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  return <Wizard key={`${res.data.id}:${res.data.openCount}`} ev={res.data} reload={res.reload} />;
}

type Plan = { pick: boolean; action: ReplanActionInput['action']; userId: string | null; userName: string | null; date: string | null };

function Wizard({ ev, reload }: { ev: ReplanDetail; reload: () => void }) {
  const paths = useP8Paths();
  const term = useTerm();
  const fmt = usePlanFormat();
  const priority = useMaster('priority');
  const [step, setStep] = useState(ev.openCount === 0 ? 2 : 0);
  const open = ev.items.filter((i) => i.status === 'OPEN');
  const initial = useMemo(
    () =>
      Object.fromEntries(
        open.map((i) => {
          const s = ev.suggestions.find((x) => x.itemId === i.itemId);
          return [
            i.itemId,
            { pick: true, action: s?.action ?? 'CARRY_FORWARD', userId: s?.action === 'REASSIGN' ? (s.user?.id ?? null) : null, userName: s?.user?.name ?? null, date: s?.date ?? null } as Plan,
          ];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ev],
  );
  const [plan, setPlan] = useState<Record<string, Plan>>(initial);
  const [applying, setApplying] = useState(false);
  const picked = open.filter((i) => plan[i.itemId]?.pick);
  const incomplete = picked.filter((i) => {
    const x = plan[i.itemId];
    return (x.action === 'REASSIGN' && !x.userId) || ((x.action === 'RESCHEDULE' || x.action === 'CARRY_FORWARD') && !x.date);
  });
  const mates = ev.availability.map((a) => a.user);
  const set = (id: string, patch: Partial<Plan>) => setPlan((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  const steps = [t('p8.replan.step.affected'), t('p8.replan.step.team'), t('p8.replan.step.plan')];
  return (
    <>
      <PageHeader
        icon={UserMinus}
        breadcrumbs={[{ label: t('p8.exc.title'), to: paths.exceptions }, { label: t('p8.replan.title'), to: paths.replanning }, { label: ev.user.name }]}
        title={t('p8.replan.eventTitle', { name: ev.user.name })}
        description={`${fmt.range(ev.fromDate, ev.toDate)} · ${ev.reason}`}
        badge={<Badge tone={ev.status === 'OPEN' ? 'amber' : 'green'}>{t(`p8.replan.status.${ev.status}` as MessageKey)}</Badge>}
      />
      <div className="mb-4">
        <StepperBar steps={steps} current={step} onStepClick={setStep} reachable={2} label={t('p8.replan.stepsLabel')} />
      </div>
      {ev.notified.length > 0 && <p className="mb-3 text-xs text-ink-3">{t('p8.replan.notified', { names: ev.notified.map((u) => u.name).join(', ') })}</p>}
      {step === 0 && (
        <Card data-testid="p8-replan-affected">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.replan.affected', { n: ev.items.length })}</h2>
          {ev.items.length === 0 ? (
            <EmptyState compact title={t('p8.replan.noneAffected')} />
          ) : (
            <DataTable
              rows={ev.items}
              rowKey={(i) => i.itemId}
              sortMode="none"
              pageSize={200}
              columns={[
                { key: 'date', header: t('p8.exc.date'), cell: (i: ReplanItem) => `${weekdayOf(i.date)} ${fmt.date(i.date)}` },
                { key: 'customer', header: term.customer, cell: (i: ReplanItem) => nameOf(i.customer) },
                { key: 'beat', header: term.beat, hideBelow: 'md', cell: (i: ReplanItem) => i.beatName ?? '—' },
                { key: 'priority', header: t('p8.item.priority'), hideBelow: 'md', cell: (i: ReplanItem) => priority.label(i.priorityCode) },
                { key: 'status', header: t('p8.plan.status'), cell: (i: ReplanItem) => <ItemStatus item={i} /> },
              ]}
            />
          )}
          <div className="mt-3 flex justify-end">
            <Button variant="primary" onClick={() => setStep(1)} disabled={open.length === 0} data-testid="p8-replan-next">
              {t('p8.replan.next')}
            </Button>
          </div>
        </Card>
      )}
      {step === 1 && (
        <Card data-testid="p8-replan-team">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.replan.team')}</h2>
          {ev.availability.length === 0 ? (
            <EmptyState compact title={t('p8.replan.noTeam')} />
          ) : (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p8.replan.team')}>
              <table className="w-full text-[13px]">
                <caption className="sr-only">{t('p8.replan.team')}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs text-ink-3">
                    <th scope="col" className="py-1.5 pr-2 font-medium">
                      {term.employee}
                    </th>
                    {ev.availability[0].days.map((d) => (
                      <th key={d.date} scope="col" className="py-1.5 pr-2 font-medium">
                        {weekdayOf(d.date)} {fmt.date(d.date)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ev.availability.map((a) => (
                    <tr key={a.user.id} className="border-b border-line last:border-0">
                      <th scope="row" className="py-1.5 pr-2 text-left font-medium text-ink-1">
                        {a.user.name}
                      </th>
                      {a.days.map((d) => (
                        <td key={d.date} className="py-1.5 pr-2">
                          {!d.available ? (
                            <Badge tone="neutral">{t('p8.replan.unavailable')}</Badge>
                          ) : (
                            <span className={d.planned >= d.capacity ? 'font-semibold text-red-700' : 'text-ink-2'}>{t('p8.builder.capacity', { n: d.planned, max: d.capacity })}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(0)}>
              {t('p8.replan.back1')}
            </Button>
            <Button variant="primary" onClick={() => setStep(2)} data-testid="p8-replan-next">
              {t('p8.replan.next')}
            </Button>
          </div>
        </Card>
      )}
      {step === 2 && (
        <Card data-testid="p8-replan-plan">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p8.replan.suggestions')}</h2>
            {open.length > 0 && (
              <>
                <Button size="sm" variant="ghost" onClick={() => setPlan((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { ...v, pick: true }])))}>
                  {t('p8.replan.pickAll')}
                </Button>
                <Button size="sm" variant="primary" icon={CheckCheck} disabled={picked.length === 0} onClick={() => setApplying(true)} data-testid="p8-replan-apply">
                  {t('p8.replan.apply', { n: picked.length })}
                </Button>
              </>
            )}
          </div>
          {open.length === 0 ? (
            <Callout tone="success">{t('p8.replan.allDone')}</Callout>
          ) : (
            <ul className="divide-y divide-line" data-testid="p8-replan-lines">
              {open.map((i) => {
                const x = plan[i.itemId];
                const s = ev.suggestions.find((y) => y.itemId === i.itemId);
                const name = nameOf(i.customer);
                return (
                  <li key={i.itemId} className="grid gap-2 py-2 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)]" data-testid="p8-replan-line">
                    <Checkbox checked={x.pick} onChange={(v) => set(i.itemId, { pick: v })} aria-label={t('p8.replan.pick', { name })} />
                    <div className="text-[13px]">
                      <p className="font-medium text-ink-1">{name}</p>
                      <p className="text-ink-3">
                        {weekdayOf(i.date)} {fmt.date(i.date)}
                        {i.beatName ? ` · ${i.beatName}` : ''}
                      </p>
                      {s && <p className="text-xs text-ink-3">{codeText('p8.replan.why', s.why)}</p>}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Select
                        selectSize="sm"
                        aria-label={t('p8.replan.actionOf', { name })}
                        value={x.action}
                        onChange={(v) => set(i.itemId, { action: v as Plan['action'] })}
                        options={(['REASSIGN', 'RESCHEDULE', 'CARRY_FORWARD', 'CANCEL'] as const).map((a) => ({ value: a, label: t(`p8.exc.action.${a}` as MessageKey) }))}
                      />
                      {x.action === 'REASSIGN' && (
                        <Select
                          selectSize="sm"
                          aria-label={t('p8.replan.toUserOf', { name })}
                          value={x.userId ?? ''}
                          onChange={(v) => set(i.itemId, { userId: v || null, userName: mates.find((m) => m.id === v)?.name ?? null })}
                          placeholder={t('p7.choose')}
                          options={mates.map((m) => ({ value: m.id, label: m.name }))}
                        />
                      )}
                      {x.action !== 'CANCEL' && (
                        <Input
                          inputSize="sm"
                          type="date"
                          min={orgDayOf()}
                          aria-label={t('p8.replan.dateOf', { name })}
                          value={x.date ?? ''}
                          onChange={(e) => set(i.itemId, { date: e.target.value || null })}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {incomplete.length > 0 && <p className="mt-2 text-xs text-amber-800">{t('p8.replan.incomplete', { n: incomplete.length })}</p>}
          {ev.items.some((i) => i.status !== 'OPEN') && (
            <details className="mt-3 text-[13px]">
              <summary className="cursor-pointer text-ink-2">{t('p8.replan.done', { n: ev.items.filter((i) => i.status !== 'OPEN').length })}</summary>
              <ul className="mt-1 space-y-1" data-testid="p8-replan-history">
                {ev.items
                  .filter((i) => i.status !== 'OPEN')
                  .map((i) => (
                    <li key={i.itemId}>
                      {nameOf(i.customer)} · <ItemStatus item={i} />
                    </li>
                  ))}
              </ul>
            </details>
          )}
          <div className="mt-3">
            <Button variant="ghost" onClick={() => setStep(1)}>
              {t('p8.replan.back2')}
            </Button>
          </div>
        </Card>
      )}
      {applying && (
        <ReasonDialog
          open
          title={t('p8.replan.apply', { n: picked.length })}
          description={t('p8.replan.applyHint')}
          confirmLabel={t('p8.replan.applyNow')}
          canConfirm={incomplete.length === 0}
          missing={incomplete.length ? [t('p8.replan.incomplete', { n: incomplete.length })] : undefined}
          onClose={() => setApplying(false)}
          onConfirm={async (reason) => {
            const items: ReplanActionInput[] = picked.map((i) => {
              const x = plan[i.itemId];
              return { itemId: i.itemId, action: x.action, userId: x.action === 'REASSIGN' ? x.userId : null, date: x.action === 'CANCEL' ? null : x.date };
            });
            await replanApi.act(ev.id, { items, reason });
            toast.success(t('p8.replan.applied', { n: items.length }));
            setApplying(false);
            reload();
          }}
        >
          <ul className="max-h-60 overflow-y-auto text-[13px]" data-testid="p8-replan-preview">
            {picked.map((i) => {
              const x = plan[i.itemId];
              return (
                <li key={i.itemId}>
                  {nameOf(i.customer)} — {t(`p8.exc.action.${x.action}` as MessageKey)}
                  {x.action === 'REASSIGN' && x.userName ? ` → ${x.userName}` : ''}
                  {x.date && x.action !== 'CANCEL' ? ` · ${fmt.date(x.date)}` : ''}
                </li>
              );
            })}
          </ul>
        </ReasonDialog>
      )}
    </>
  );
}

function ItemStatus({ item }: { item: ReplanItem }) {
  const fmt = usePlanFormat();
  if (item.status === 'OPEN') return <Badge tone="amber">{t('p8.replan.item.OPEN')}</Badge>;
  return (
    <span>
      <Badge tone={item.status === 'CANCELLED' ? 'neutral' : 'green'}>{t(`p8.replan.item.${item.status}` as MessageKey)}</Badge>
      <span className="ml-1 text-xs text-ink-3">{[item.newUser?.name, item.newDate ? fmt.date(item.newDate) : null].filter(Boolean).join(' · ')}</span>
    </span>
  );
}
