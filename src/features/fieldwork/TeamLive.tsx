/**
 * Phase 9 team live view (PHASE9_CONTRACT §10.1, A2.7 MG-02): my reporting tree, down to the chosen depth, with each
 * person's attendance, tracking, visit progress, overdue tasks and open exceptions right now. Each block appears only
 * when the caller holds its permission (the server leaves it out otherwise). Drilling into a person re-roots the tree.
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, Network, Users } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, DataTable, EmptyState, FilterBar, PageHeader, Select, type Column } from '@/components/ui';
import { LoadingState, Pager } from '@/features/platform/ui';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { teamApi } from './api';
import type { TeamPerson } from './schemas';
import { TrackBadge } from './Tracking';
import { TRACK_STATUSES, type TrackStatus } from './schemas';
import { codeWord, FlagBadges, useData, useFieldFormat, useP9, useP9Paths } from './ui';

const TEAM_PAGE_SIZE = 200;
export function TeamLivePage() {
  const p = useP9();
  const term = useTerm();
  const fmt = useFieldFormat();
  const paths = useP9Paths();
  const [depth, setDepth] = useState(3);
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]);
  const root = trail.at(-1)?.id;
  // A new root or depth starts at page 1.
  const viewKey = `${root ?? ''}|${depth}`;
  const [pageOf, setPageOf] = useState({ key: viewKey, page: 1 });
  const page = pageOf.key === viewKey ? pageOf.page : 1;
  const setPage = (n: number) => setPageOf({ key: viewKey, page: n });
  // Review M5: the server pages the tree (≤ 200 a page); the pager walks it, nothing is cut silently.
  const res = useData(p.teamLive ? () => teamApi.live({ rootUserId: root, depth, page, pageSize: TEAM_PAGE_SIZE }) : null, [root, depth, page, p.teamLive]);
  const d = res.data;
  const cols: Column<TeamPerson>[] = [
    {
      key: 'name',
      header: t('p9.person'),
      cell: (r) => (
        <span className="flex items-center gap-1" style={{ paddingLeft: `${(r.depth - 1) * 16}px` }}>
          {r.directReports > 0 ? (
            <Button size="xs" variant="ghost" onClick={() => setTrail((x) => [...x, { id: r.userId, name: r.name }])} aria-label={tn('p9.team.openTeam', r.directReports, { name: r.name })}>
              <ChevronRight size={14} aria-hidden />
            </Button>
          ) : (
            <span className="inline-block w-7" aria-hidden />
          )}
          <span>
            <span className="font-medium text-ink-1">{r.name}</span>
            <span className="block text-xs text-ink-3">{[r.levelName, r.employeeCode, r.directReports ? tn('p9.team.reports', r.directReports) : null].filter(Boolean).join(' · ')}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'att',
      header: t('p9.trk.attendance'),
      cell: (r) =>
        r.attendance ? (
          <span>
            <Badge tone={r.attendance.state === 'CHECKED_IN' ? 'green' : r.attendance.state === 'NOT_CHECKED_IN' ? 'amber' : 'neutral'}>{codeWord('attState', r.attendance.state)}</Badge>
            {r.attendance.checkInAt && <span className="ml-1 text-xs text-ink-3">{fmt.time(r.attendance.checkInAt)}</span>}
            {r.attendance.lateMinutes ? <span className="ml-1 text-xs text-amber-800">{t('p9.team.late', { m: fmt.minutes(r.attendance.lateMinutes) })}</span> : null}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'trk',
      header: t('p9.team.tracking'),
      cell: (r) => (r.tracking && (TRACK_STATUSES as readonly string[]).includes(r.tracking.status) ? <TrackBadge status={r.tracking.status as TrackStatus} /> : '—'),
      hideBelow: 'md',
    },
    {
      key: 'vis',
      // Review UI M16 (display): say what the figures are — done of planned for today.
      header: <span title={t('p9.team.visitsHint')}>{t('p9.team.visitsToday')}</span>,
      cell: (r) =>
        r.visits ? (
          <span title={t('p9.team.visitsCell', { done: r.visits.done, planned: r.visits.planned })}>
            {t('p9.team.visitsCell', { done: r.visits.done, planned: r.visits.planned })}
            {r.visits.missed ? ` · ${t('p9.team.missed', { n: r.visits.missed })}` : ''}
          </span>
        ) : (
          '—'
        ),
      hideBelow: 'sm',
    },
    { key: 'tasks', header: t('p9.team.overdueTasks'), cell: (r) => (r.tasks ? r.tasks.overdue ? <Badge tone="red">{r.tasks.overdue}</Badge> : '0' : '—'), align: 'right', hideBelow: 'lg' },
    { key: 'exc', header: t('p9.team.exceptions'), cell: (r) => (r.exceptions ? r.exceptions.open ? <Badge tone="amber">{r.exceptions.open}</Badge> : '0' : '—'), align: 'right', hideBelow: 'lg' },
    { key: 'flags', header: t('p9.flags'), cell: (r) => <FlagBadges flags={r.flags} max={2} />, hideBelow: 'xl' },
  ];
  return (
    <>
      <PageHeader icon={Network} title={t('p9.team.title')} description={t('p9.team.subtitle', { employees: term.employees.toLowerCase() })} />
      {!p.teamLive ? (
        <DeniedState />
      ) : (
        <div data-testid="p9-team-live">
          <FilterBar right={d ? <span className="text-xs text-ink-3">{t('p9.team.asOf', { time: fmt.time(d.generatedAt) })}</span> : undefined}>
            <nav aria-label={t('p9.team.path')} className="flex flex-wrap items-center gap-1 text-sm">
              <Button size="xs" variant={trail.length ? 'ghost' : 'secondary'} onClick={() => setTrail([])}>
                {t('p9.team.myTeam')}
              </Button>
              {trail.map((x, i) => (
                <span key={x.id} className="flex items-center gap-1">
                  <ChevronRight size={12} aria-hidden />
                  <Button size="xs" variant={i === trail.length - 1 ? 'secondary' : 'ghost'} onClick={() => setTrail(trail.slice(0, i + 1))}>
                    {x.name}
                  </Button>
                </span>
              ))}
            </nav>
            <Select
              value={String(depth)}
              onChange={(v) => setDepth(Number(v))}
              options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: tn('p9.team.depth', n) }))}
              aria-label={t('p9.team.depthLabel')}
            />
            <Button size="sm" variant="ghost" onClick={res.reload}>
              {t('p9.refresh')}
            </Button>
          </FilterBar>
          {res.error && !d ? (
            <ErrorState error={res.error} onRetry={res.reload} />
          ) : !d ? (
            <LoadingState />
          ) : d.people.length === 0 ? (
            <EmptyState icon={Users} title={t('p9.team.empty')} description={t('p9.team.emptyHint')} />
          ) : (
            <>
              <DataTable rows={d.people} columns={cols} rowKey={(r) => r.userId} pageSize={TEAM_PAGE_SIZE} sortMode="none" />
              <Pager page={d.page} pageSize={d.pageSize} total={d.total} hasMore={d.page * d.pageSize < d.total} onPage={setPage} />
              <p className="mt-2 text-xs text-ink-3">
                {t('p9.team.links')}{' '}
                <Link to={paths.tracking} className="text-brand-700 hover:underline">
                  {t('p9.trk.title')}
                </Link>{' '}
                ·{' '}
                <Link to={paths.visits} className="text-brand-700 hover:underline">
                  {t('p9.vis.title')}
                </Link>
              </p>
            </>
          )}
        </div>
      )}
    </>
  );
}
