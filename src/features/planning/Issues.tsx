/**
 * Issues (PHASE8_CONTRACT §5.5, §8; shapes §11.5): raised up the reporting line (or to a named person), a thread of
 * comments, workflow moves, escalations and SLA reminders (system entries have no author), escalation one level up
 * (manual; automatic when overdue), overdue flags. The list is server-paged (latest change first) with boxes
 * (with me / raised by me / all I can see), type, open-only and overdue filters.
 */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { ArrowUpCircle, MessageSquare, Plus, Send } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync, useAsyncFor } from '@/auth/hooks';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { ActionError, LoadingState, Pager, ReasonDialog, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { MasterSelect, PersonSelect, useMaster } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { issuesApi } from './api';
import { issueState, type IssueDetail, type IssueRow } from './schemas';
import { ActionDialog, codeText, StateBadge, usePlanFormat, useP8 } from './ui';
import { customersApi } from '@/features/orgcore/api';

type Box = 'mine' | 'raised' | 'all';

export function IssuesPage() {
  const paths = useP8Paths();
  const p = useP8();
  const fmt = usePlanFormat();
  const navigate = useNavigate();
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
  const box = (['mine', 'raised', 'all'] as const).find((x) => x === f('box')) ?? 'mine';
  const [creating, setCreating] = useState(false);
  const types = useMaster('issue_type');
  const openOnly = f('closed') !== '1';
  const list = usePaged(
    p.issueView || p.issueCreate
      ? (pg) =>
          issuesApi.list({
            mine: box === 'mine' ? 'owned' : box === 'raised' ? 'raised' : undefined,
            typeCode: f('type') || undefined,
            open: openOnly,
            overdue: f('overdue') === '1',
            page: pg,
            pageSize: 25,
          })
      : null,
    [box, f('type'), openOnly, f('overdue')],
    [page, setPage],
  );
  const cols: Column<IssueRow>[] = [
    {
      key: 'title',
      header: t('p8.issue.title'),
      cell: (r) => (
        <div>
          <p className="font-medium text-ink-1">{r.title}</p>
          <p className="text-xs text-ink-3">{types.label(r.typeCode)}</p>
        </div>
      ),
    },
    { key: 'status', header: t('p8.plan.status'), cell: (r) => <StateBadge state={issueState(r)} /> },
    { key: 'raisedBy', header: t('p8.issue.raisedBy'), hideBelow: 'md', cell: (r) => r.raisedBy?.name ?? t('p8.issue.system') },
    { key: 'assignee', header: t('p8.issue.assignee'), cell: (r) => r.owner?.name ?? '—' },
    {
      key: 'due',
      header: t('p8.issue.due'),
      hideBelow: 'md',
      cell: (r) => (
        <span>
          {fmt.dateTime(r.slaDueAt)}
          {r.overdue && (
            <Badge tone="red" className="ml-1">
              {t('p8.issue.overdue')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'esc',
      header: t('p8.issue.level'),
      hideBelow: 'lg',
      align: 'right',
      cell: (r) => (r.escalationLevel > 0 ? <Badge tone="amber">{t('p8.issue.levelN', { n: r.escalationLevel })}</Badge> : '—'),
    },
    {
      key: 'comments',
      header: <span className="sr-only">{t('p8.issue.comments')}</span>,
      hideBelow: 'lg',
      align: 'right',
      cell: (r) => <span className="text-xs text-ink-3">{t('p8.issue.commentCount', { n: r.commentCount })}</span>,
    },
  ];
  if (!p.issueView && !p.issueCreate) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'issue.record.view' } }} />;
  return (
    <>
      <PageHeader
        icon={MessageSquare}
        title={t('p8.issue.pageTitle')}
        description={t('p8.issue.subtitle')}
        actions={
          p.issueCreate && (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p8-issue-new">
              {t('p8.issue.new')}
            </Button>
          )
        }
      />
      <Tabs
        className="mb-3"
        value={box}
        onChange={(v) => setF('box', v === 'mine' ? '' : v)}
        items={(['mine', 'raised', 'all'] as Box[]).map((b) => ({ key: b, label: t(`p8.issue.box.${b}` as MessageKey), hidden: b === 'all' && !p.issueView }))}
      />
      <FilterBar>
        <div className="w-48">
          <MasterSelect listKey="issue_type" label={t('p8.issue.type')} value={f('type') || null} onChange={(v) => setF('type', v ?? '')} testId="p8-issue-filter-type" />
        </div>
        <Checkbox checked={openOnly} onChange={(on) => setF('closed', on ? '' : '1')} label={t('p8.issue.onlyOpen')} data-testid="p8-issue-open-only" />
        <Checkbox checked={f('overdue') === '1'} onChange={(on) => setF('overdue', on ? '1' : '')} label={t('p8.issue.onlyOverdue')} />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t('p8.issue.empty')} />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(r) => r.id}
            sortMode="none"
            pageSize={100}
            onRowClick={(r) => navigate(paths.issue(r.id))}
            rowLabel={(r) => t('p8.issue.open', { name: r.title })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <NewIssue onClose={() => setCreating(false)} onCreated={(id) => navigate(paths.issue(id))} />}
    </>
  );
}

function NewIssue({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const key = useAttemptKey();
  return (
    <ActionDialog
      title={t('p8.issue.new')}
      description={t('p8.issue.newHint')}
      confirmLabel={t('p8.issue.raise')}
      disabled={!title.trim()}
      onClose={onClose}
      onConfirm={async () => {
        const body = { title: title.trim(), description: text.trim() || undefined, typeCode: type ?? undefined, toUserId: assignee.id ?? undefined };
        const created = await issuesApi.create(body, key('issue.create', null, body));
        toast.success(t('p8.issue.raised'));
        onCreated(created.id);
      }}
    >
      <div className="space-y-3" data-testid="p8-issue-form">
        <Field label={t('p8.issue.title')} required>
          <Input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} data-testid="p8-issue-title" />
        </Field>
        <Field label={t('p8.issue.body')}>
          <Textarea rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} data-testid="p8-issue-body" />
        </Field>
        <MasterSelect listKey="issue_type" label={t('p8.issue.type')} value={type} onChange={setType} testId="p8-issue-type" />
        <PersonSelect label={t('p8.issue.sendTo')} value={assignee.id} name={assignee.name} onChange={(id, name) => setAssignee({ id, name })} noneLabel={t('p8.issue.sendUp')} />
      </div>
    </ActionDialog>
  );
}

export function IssuePage() {
  const paths = useP8Paths();
  const { issueId = '' } = useParams();
  const p = useP8();
  const res = useAsyncFor(issueId, p.issueView || p.issueCreate ? () => issuesApi.get(issueId) : null, [issueId]);
  if (!p.issueView && !p.issueCreate) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'issue.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error))
      return (
        <EmptyState
          icon={MessageSquare}
          heading="h1"
          title={t('p8.issue.notFound')}
          action={
            <Link to={paths.issues} className="text-brand-700 underline underline-offset-2">
              {t('p8.issue.back')}
            </Link>
          }
        />
      );
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  return <Thread key={`${res.data.id}:${res.data.version}`} issue={res.data} reload={res.reload} />;
}

function Thread({ issue, reload }: { issue: IssueDetail; reload: () => void }) {
  const paths = useP8Paths();
  const p = useP8();
  const fmt = usePlanFormat();
  const term = useTerm();
  const types = useMaster('issue_type');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [move, setMove] = useState<IssueDetail['actions'][number] | null>(null);
  const [escalating, setEscalating] = useState(false);
  const key = useAttemptKey();
  const send = async () => {
    if (!comment.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const body = { body: comment.trim() };
      await issuesApi.comment(issue.id, body, key('issue.comment', issue.id, body));
      setComment('');
      reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const done = issue.statusCategory === 'DONE' || issue.statusCategory === 'CANCELLED';
  const who = (a: IssueDetail['raisedBy']) => a?.name ?? t('p8.issue.system');
  const timeline = [
    { id: 'raised', at: issue.createdAt, title: t('p8.issue.raisedTimeline', { name: who(issue.raisedBy) }), body: issue.description ?? undefined },
    ...issue.comments.map((c) => ({
      id: c.id,
      at: c.createdAt,
      title: c.kind === 'COMMENT' ? who(c.author) : c.kind === 'ESCALATION' && c.metadata.auto ? t('p8.issue.autoEscalated') : `${who(c.author)} · ${codeText('p8.issue.kind', c.kind)}`,
      body: c.body,
    })),
  ];
  return (
    <>
      <PageHeader
        icon={MessageSquare}
        breadcrumbs={[{ label: t('p8.issue.pageTitle'), to: paths.issues }, { label: issue.title }]}
        title={issue.title}
        description={types.label(issue.typeCode)}
        badge={<StateBadge state={issueState(issue)} testId="p8-issue-status" />}
        actions={
          <div className="flex flex-wrap gap-2">
            {issue.actions.map((a) => (
              <Button key={a.action} size="sm" onClick={() => setMove(a)} data-testid={`p8-issue-action-${a.action}`}>
                {labelOf(a.labels, a.action)}
              </Button>
            ))}
            {!done && p.issueRespond && (
              <Button size="sm" icon={ArrowUpCircle} onClick={() => setEscalating(true)} data-testid="p8-issue-escalate">
                {t('p8.issue.escalate')}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card data-testid="p8-issue-thread">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.issue.thread')}</h2>
          <Timeline items={timeline.map((x) => ({ id: x.id, title: x.title, meta: fmt.dateTime(x.at), body: x.body }))} />
          {!done && (
            <div className="mt-4">
              <Field label={t('p8.issue.reply')}>
                <Textarea rows={3} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} data-testid="p8-issue-comment" />
              </Field>
              <div className="mt-2 flex justify-end">
                <Button variant="primary" icon={Send} disabled={!comment.trim()} loading={busy} onClick={() => void send()} data-testid="p8-issue-send">
                  {t('p8.issue.send')}
                </Button>
              </div>
              <ActionError error={error} />
            </div>
          )}
        </Card>
        <Card>
          <KeyValue
            cols={1}
            items={[
              { label: t('p8.issue.type'), value: types.label(issue.typeCode) },
              { label: t('p8.issue.raisedBy'), value: who(issue.raisedBy) },
              { label: t('p8.issue.assignee'), value: issue.owner?.name ?? '—' },
              ...(issue.customerId ? [{ label: term.customer, value: <CustomerName id={issue.customerId} /> }] : []),
              ...(issue.exceptionId
                ? [
                    {
                      label: t('p8.issue.linkedException'),
                      value: (
                        <Link to={paths.exceptions} className="text-brand-700 underline underline-offset-2">
                          {t('p8.exc.title')}
                        </Link>
                      ),
                    },
                  ]
                : []),
              {
                label: t('p8.issue.due'),
                value: (
                  <span>
                    {fmt.dateTime(issue.slaDueAt)}
                    {issue.overdue && (
                      <Badge tone="red" className="ml-1">
                        {t('p8.issue.overdue')}
                      </Badge>
                    )}
                  </span>
                ),
              },
              { label: t('p8.issue.level'), value: issue.escalationLevel > 0 ? t('p8.issue.levelN', { n: issue.escalationLevel }) : '—' },
              ...(issue.resolvedAt ? [{ label: t('p8.issue.resolvedAt'), value: fmt.dateTime(issue.resolvedAt) }] : []),
            ]}
          />
        </Card>
      </div>
      {move && (
        <ReasonDialog
          open
          title={labelOf(move.labels, move.action)}
          confirmLabel={labelOf(move.labels, move.action)}
          reasonLabel={t('p8.builder.comment')}
          minReason={move.reasonRequired ? 1 : 0}
          onClose={() => setMove(null)}
          onConfirm={async (c) => {
            await issuesApi.transition(issue.id, { action: move.action, comment: c || undefined, version: issue.version });
            toast.success(t('p8.issue.moved'));
            setMove(null);
            reload();
          }}
        />
      )}
      {escalating && (
        <ReasonDialog
          open
          title={t('p8.issue.escalate')}
          description={t('p8.issue.escalateHint')}
          confirmLabel={t('p8.issue.escalate')}
          reasonLabel={t('p8.builder.comment')}
          minReason={0}
          onClose={() => setEscalating(false)}
          onConfirm={async (comment) => {
            await issuesApi.escalate(issue.id, { version: issue.version, comment: comment || undefined });
            toast.success(t('p8.issue.escalated'));
            setEscalating(false);
            reload();
          }}
        />
      )}
    </>
  );
}

/** A customer's name from the customers list (the issue carries the id only). */
function CustomerName({ id }: { id: string }) {
  const res = useAsync(() => customersApi.get(id).then((c) => c.name), [id]);
  return <>{res.data ?? '—'}</>;
}
