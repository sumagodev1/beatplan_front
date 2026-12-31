/**
 * Phase 9 attendance on the web (PHASE9_CONTRACT §3.4–§3.5, A2.7 OA-17 / MG-04 / EW): today's team picture (who is
 * in, on a break, out, on leave, late), the monthly register (one row per person, one cell per day — every cell is a
 * button that opens the day with its events, geofence results and selfie), the attendance export, and the correction
 * queue (decided here when no approval rule routes it; otherwise through the approvals inbox). People mark attendance
 * on the phone only (`att.record.mark` is MOBILE): the web never shows a punch button. My attendance (employee
 * portal) is read-only with a correction request.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarCheck, CalendarClock, ClipboardList, Clock3, Download, FilePlus2, LayoutDashboard } from 'lucide-react';
import { placeOf } from '@/api/codes';
import { t, tn, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { addDays, orgDayOf, orgHHmm, orgLocalToInstant } from '@/lib/time';
import {
  Badge,
  Button,
  Callout,
  Card,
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
import { ActionError, LoadingState, Pager, useAttemptKey, useDebounced, usePaged } from '@/features/platform/ui';
import { useMaster } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { toast } from '@/store/toast';
import { correctionDates, shiftOfDay } from './nightShift';
import { attendanceApi, filesApi, type CorrectionCreate } from './api';
import { useFileViewer } from './FileViewer';
import { CORRECTION_KINDS, PERSON_STATES, type AttendanceToday, type CorrectionKind, type CorrectionRow, type ExportJob, type MyAttendanceDay, type RegisterDay } from './schemas';
import { PlacesHidden } from './PlacesHidden';
import { ATTENDANCE_FLAGS, codeWord, FlagBadges, requestTone, Tile, useData, useFieldFormat, useP9, useMyUserId } from './ui';
import { visitsDoneText } from './visitsText';
import { attendanceTotalsView, otherStatusCodes } from './attendanceTotals';

const monthBounds = (month: string) => {
  const from = `${month}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { from, to: d.toISOString().slice(0, 10) };
};
/** A complete time input value (H4: a cut instant like '2026-' is not a time). */
const HHMM = /^\d\d:\d\d$/;
const shiftMonth = (month: string, n: number) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
/** Grapheme clusters of a label's letters and digits (keeps Devanagari vowel signs with their letter — review L4). */
function graphemes(label: string): string[] {
  const clean = label.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  return Seg ? [...new Seg(undefined, { granularity: 'grapheme' }).segment(clean)].map((x) => x.segment) : Array.from(clean);
}
/**
 * Short cell text per status (statuses are tenant data): the master's `shortLabel` metadata when set, else the
 * label's first two characters; a clash with an earlier status takes the first and a later character (review L4).
 */
export function shortLabels(values: { code: string; label: string; short?: unknown }[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const v of values) {
    const g = graphemes(v.label).map((x) => x.toUpperCase());
    const tries = typeof v.short === 'string' && v.short ? [v.short] : [g.slice(0, 2).join(''), ...g.slice(2).map((x) => `${g[0] ?? ''}${x}`)];
    const pick = tries.find((x) => x && !used.has(x)) ?? `${g[0] ?? v.code[0]}${used.size + 1}`;
    used.add(pick);
    out.set(v.code, pick);
  }
  return out;
}
/** Register cell colours by the status kind (master metadata `kind`, the server's fixed set — review M2). */
const KIND_TONE: Record<string, string> = {
  PRESENT: 'bg-emerald-50 text-emerald-800',
  ON_DUTY: 'bg-emerald-50 text-emerald-800',
  LATE: 'bg-amber-50 text-amber-900',
  HALF_DAY: 'bg-amber-50 text-amber-900',
  EARLY_EXIT: 'bg-amber-50 text-amber-900',
  ABSENT: 'bg-red-50 text-red-800',
  LEAVE: 'bg-sky-50 text-sky-900',
  WEEKLY_OFF: 'bg-slate-100 text-ink-3',
  HOLIDAY: 'bg-slate-100 text-ink-3',
};

/* ---------------- page (org / manager) ---------------- */
type Tab = 'today' | 'register' | 'corrections';
export function AttendancePage() {
  const p = useP9();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tabs: Tab[] = [...(p.attView ? (['today', 'register'] as const) : []), ...(p.corrList ? (['corrections'] as const) : [])];
  const raw = params.get('tab') as Tab | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0];
  return (
    <>
      <PageHeader icon={CalendarCheck} title={t('p9.att.title')} description={t('p9.att.subtitle', { employees: term.employees.toLowerCase() })} />
      {!tab ? (
        <DeniedState />
      ) : (
        <>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(k) => setParams({ tab: k }, { replace: true })}
            items={[
              { key: 'today', label: t('p9.att.today'), icon: LayoutDashboard, hidden: !tabs.includes('today') },
              { key: 'register', label: t('p9.att.register'), icon: ClipboardList, hidden: !tabs.includes('register') },
              { key: 'corrections', label: t('p9.att.corrections'), icon: Clock3, hidden: !tabs.includes('corrections') },
            ]}
          />
          {tab === 'today' && <TodayPanel />}
          {tab === 'register' && <RegisterPanel />}
          {tab === 'corrections' && <CorrectionsPanel canDecide={p.corrApprove} />}
        </>
      )}
    </>
  );
}

/* ---------------- today (MG-04) ---------------- */
const TODAY_PAGE_SIZE = 100;
export function TodayPanel() {
  const fmt = useFieldFormat();
  const workTypes = useMaster('work_type');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  // Review H4: the server pages the people and filters by state; the tiles count everybody.
  const res = useData(() => attendanceApi.today({ state: state || undefined, page, pageSize: TODAY_PAGE_SIZE }), [state, page]);
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const d: AttendanceToday = res.data;
  const people = d.people;
  const tiles: [string, number, string][] = [
    ['CHECKED_IN', d.counts.checkedIn, 'p9.att.checkedIn'],
    ['NOT_STARTED', d.counts.notCheckedIn, 'p9.att.notCheckedIn'],
    ['ON_BREAK', d.counts.onBreak, 'p9.att.onBreak'],
    ['CHECKED_OUT', d.counts.checkedOut, 'p9.att.checkedOut'],
    ['ON_LEAVE', d.counts.onLeave, 'p9.att.onLeave'],
    ['ABSENT', d.counts.absent, 'p9.att.absent'],
  ];
  return (
    <div data-testid="p9-att-today">
      <p className="mb-2 text-sm text-ink-2">{t('p9.att.todayOf', { date: fmt.date(d.date), late: d.counts.late })}</p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([key, n, label]) => (
          <Tile
            key={key}
            label={t(label as MessageKey)}
            value={n}
            active={state === key}
            onClick={() => {
              setState(state === key ? '' : key);
              setPage(1);
            }}
            testId={`p9-att-tile-${key}`}
            tone={key === 'ABSENT' && n ? 'red' : undefined}
          />
        ))}
      </div>
      {people.length === 0 ? (
        <EmptyState icon={CalendarClock} title={t('p9.att.nobody')} description={t('p9.att.nobodyHint')} />
      ) : (
        <>
          <DataTable
            rows={people}
            rowKey={(r) => r.userId}
            pageSize={TODAY_PAGE_SIZE}
            columns={[
              { key: 'name', header: t('p9.person'), cell: (r) => <span className="font-medium text-ink-1">{r.userName}</span>, sortValue: (r) => r.userName },
              {
                key: 'state',
                header: t('p9.att.state'),
                cell: (r) => (
                  <Badge tone={r.state === 'CHECKED_IN' ? 'green' : r.state === 'ABSENT' ? 'red' : r.state === 'NOT_STARTED' ? 'amber' : 'neutral'}>{codeWord('personState', r.state)}</Badge>
                ),
                sortValue: (r) => placeOf(PERSON_STATES, r.state),
              },
              { key: 'in', header: t('p9.att.checkIn'), cell: (r) => fmt.time(r.checkInAt), sortValue: (r) => r.checkInAt ?? '' },
              { key: 'late', header: t('p9.att.late'), cell: (r) => (r.lateMinutes ? fmt.minutes(r.lateMinutes) : '—'), hideBelow: 'sm' },
              { key: 'work', header: t('p9.att.workType'), cell: (r) => workTypes.label(r.workTypeCode), hideBelow: 'md' },
              { key: 'flags', header: t('p9.flags'), cell: (r) => <FlagBadges flags={r.flags} />, hideBelow: 'lg' },
            ]}
          />
          <Pager page={d.page} pageSize={d.pageSize} total={d.total} hasMore={d.page * d.pageSize < d.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

/* ---------------- register (OA-17) ---------------- */
type TotalKey = 'worked' | 'absent' | 'leave' | 'off' | 'days' | 'late' | 'halfDayLeave' | 'workedOnOffDay' | 'hours';
/** Review H1 #2: the register's total columns — the first five add up, the next three are details, then hours. */
const TOTAL_COLS: { key: TotalKey; short: MessageKey; long: MessageKey; divider?: boolean }[] = [
  { key: 'worked', short: 'p10.att.col.worked', long: 'p10.att.colLong.worked' },
  { key: 'absent', short: 'p9.att.absentShort', long: 'p10.att.colLong.absent' },
  { key: 'leave', short: 'p9.att.leaveShort', long: 'p10.att.colLong.leave' },
  { key: 'off', short: 'p10.att.col.off', long: 'p10.att.colLong.off' },
  { key: 'days', short: 'p10.att.col.days', long: 'p10.att.colLong.days' },
  { key: 'late', short: 'p10.att.col.late', long: 'p10.att.colLong.late', divider: true },
  { key: 'halfDayLeave', short: 'p10.att.col.halfDayLeave', long: 'p10.att.colLong.halfDayLeave' },
  { key: 'workedOnOffDay', short: 'p10.att.col.workedOnOffDay', long: 'p10.att.colLong.workedOnOffDay' },
  { key: 'hours', short: 'p9.att.hours', long: 'p10.att.colLong.hours', divider: true },
];

/** My attendance totals (review H1 #2): the sum first, in words, then the details that explain it. */
function MyTotals({ totals }: { totals: Parameters<typeof attendanceTotalsView>[0] }) {
  const fmt = useFieldFormat();
  const v = attendanceTotalsView(totals);
  return (
    <div className="mb-3" data-testid="p9-my-att-totals">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
        <Tile label={t('p10.att.tAttended')} value={fmt.num(v.worked)} tone="green" testId="p9-my-att-attended" />
        <Tile
          label={t('p9.att.tAbsent')}
          value={
            <>
              {fmt.num(v.absentDays)}
              {v.absentDays !== v.absent && (
                <span className="mt-0.5 block text-xs font-normal text-ink-2" data-testid="p9-my-att-absent-half">
                  {t('p11.att.halfCountsHalf')}
                </span>
              )}
            </>
          }
          tone="red"
          testId="p9-my-att-absent"
        />
        <Tile
          label={t('p9.att.tLeave')}
          value={
            <>
              {fmt.num(v.leaveDays)}
              {v.halfDayLeaveNotWorked > 0 && (
                <span className="mt-0.5 block text-xs font-normal text-ink-2" data-testid="p9-my-att-leave-half">
                  {tn('p11.att.inclHalfDays', v.halfDayLeaveNotWorked, { n: fmt.num(v.halfDayLeaveNotWorked) })}
                </span>
              )}
            </>
          }
          testId="p9-my-att-leave"
        />
        <Tile label={t('p9.att.tOff')} value={fmt.num(v.off)} testId="p9-my-att-off" />
        <Tile label={t('p9.att.worked')} value={fmt.minutes(v.workedMinutes)} />
      </div>
      {v.days === null ? (
        <p className="mt-1.5 text-xs text-ink-3" data-testid="p9-my-att-legacy">
          {t('p10.att.totalsLegacy')}
        </p>
      ) : (
        <p className="mt-1.5 text-xs text-ink-2" data-testid="p9-my-att-sum">
          {t('p10.att.sumLine', { worked: fmt.num(v.worked), absent: fmt.num(v.absent), leave: fmt.num(v.leave), off: fmt.num(v.off), days: fmt.num(v.days) })}
        </p>
      )}
      <p className="mt-0.5 text-xs text-ink-2" data-testid="p9-my-att-details">
        {[
          t('p10.att.detailLate', { count: fmt.num(v.late) }),
          v.halfDayLeave !== null ? t('p10.att.detailHalfDayLeave', { count: fmt.num(v.halfDayLeave) }) : null,
          v.workedOnOffDay !== null ? t('p10.att.detailWorkedOff', { count: fmt.num(v.workedOnOffDay) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  );
}

/** Review UI M1: the legend is the `attendance_status` master itself — cell text → name, in the cell's colours. */
function RegisterLegend({ shorts, toneOf, options, example }: { shorts: Map<string, string>; toneOf: (code: string) => string; options: { value: string; label: string }[]; example: [string, string] | null }) {
  if (!options.length) return null;
  return (
    <div className="mt-2" data-testid="p9-att-legend">
      <h3 className="sr-only">{t('p9.att.legendTitle')}</h3>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
        {options.map((o) => (
          <li key={o.value} className="inline-flex items-center gap-1.5">
            <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 font-semibold ${toneOf(o.value)}`} aria-hidden>
              {shorts.get(o.value) ?? '·'}
            </span>
            {o.label}
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5">
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md text-ink-4" aria-hidden>
            ·
          </span>
          {t('p9.att.noRecord')}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
          {t('p9.att.legendFlag')}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className={`inline-flex min-h-7 min-w-6 flex-col items-center justify-center rounded-md px-1 leading-none font-semibold ${example ? toneOf(example[0]) : 'bg-slate-50 text-ink-2'}`} aria-hidden>
            <span>{example ? (shorts.get(example[0]) ?? '·') : '·'}</span>
            <span className="mt-0.5 text-[0.625rem] text-ink-1">{example ? (shorts.get(example[1]) ?? '·') : '·'}</span>
          </span>
          {t('p10.att.legendAlso')}
        </li>
        {/* UI review L2: days on which field work was started (time in the cell's label and the day drawer). */}
        <li className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-brand-600" aria-hidden />
          {t('p10.att.legendFieldWork')}
        </li>
      </ul>
      <p className="mt-1 text-xs text-ink-3" data-testid="p10-att-sum-rule">
        {t('p10.att.sumRule')}
      </p>
      <p className="mt-1 text-xs text-ink-3">{t('p9.att.gridKeys')}</p>
    </div>
  );
}

export function RegisterPanel({ userId }: { userId?: string }) {
  const fmt = useFieldFormat();
  const term = useTerm();
  const statuses = useMaster('attendance_status');
  // UI review M3: a notification link names the day (`?date=`, `?user=`, `?day=<day id>`): its month opens with that day.
  const [params] = useSearchParams();
  const linkDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : null;
  const [month, setMonth] = useState((linkDate ?? orgDayOf()).slice(0, 7));
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState('');
  const [open, setOpen] = useState<string | null>(() => params.get('day'));
  const [linkUser, setLinkUser] = useState<string | null>(() => (params.get('day') ? null : params.get('user')));
  const [exporting, setExporting] = useState(false);
  const { from, to } = monthBounds(month);
  const list = usePaged(
    (pg) => attendanceApi.register({ from, to, userId, q: dq || undefined, statusCode: status || undefined, flag: flag || undefined, page: pg, pageSize: 50 }),
    [from, to, userId, dq, status, flag],
  );
  const days = useMemo(() => {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }, [from, to]);
  // A link with the person and date but no day id: open that person's day once the register is loaded.
  useEffect(() => {
    if (!linkUser || !linkDate || !list.data) return;
    const dayId = list.data.rows.find((r) => r.userId === linkUser)?.days.find((d) => d.date === linkDate)?.dayId;
    if (dayId) setOpen(dayId);
    setLinkUser(null);
  }, [linkUser, linkDate, list.data]);
  const cellLabel = (d: RegisterDay) => (d.statusCode ? statuses.label(d.statusCode) : t('p9.att.noRecord'));
  const shorts = useMemo(() => shortLabels(statuses.options.map((o) => ({ code: o.value, label: o.label, short: statuses.metaOf(o.value)?.shortLabel }))), [statuses]);
  const toneOf = (code: string) => KIND_TONE[String(statuses.metaOf(code)?.kind ?? '')] ?? 'bg-slate-50 text-ink-2';
  // The legend's two-code example: a worked day on a leave day, by the master's kinds (organizations rename codes).
  const codeOfKind = (kind: string) => statuses.options.find((o) => statuses.metaOf(o.value)?.kind === kind)?.value ?? null;
  const legendExample: [string, string] | null = (() => {
    const a = codeOfKind('PRESENT');
    const b = codeOfKind('LEAVE');
    return a && b ? [a, b] : null;
  })();
  const shortOf = (code: string) => shorts.get(code) ?? graphemes(statuses.label(code)).slice(0, 2).join('').toUpperCase();
  // Review UI M1: the grid is one Tab stop — arrow keys / Home / End move between cells, Enter or Space opens a day.
  const gridRef = useRef<HTMLTableElement>(null);
  const [cur, setCur] = useState({ r: 0, c: 0 });
  const rowCount = list.data?.rows.length ?? 0;
  const at = { r: Math.min(cur.r, Math.max(0, rowCount - 1)), c: Math.min(cur.c, days.length - 1) };
  const onGridKey = (e: KeyboardEvent<HTMLButtonElement>, r: number, c: number) => {
    const moves: Record<string, [number, number]> = { ArrowRight: [r, c + 1], ArrowLeft: [r, c - 1], ArrowDown: [r + 1, c], ArrowUp: [r - 1, c], Home: [r, 0], End: [r, days.length - 1] };
    const to = moves[e.key];
    if (!to) return;
    e.preventDefault();
    const next = { r: Math.max(0, Math.min(rowCount - 1, to[0])), c: Math.max(0, Math.min(days.length - 1, to[1])) };
    setCur(next);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-cell="${next.r}:${next.c}"]`)?.focus();
  };
  return (
    <div data-testid="p9-att-register">
      <FilterBar
        right={
          !userId ? (
            <Button variant="secondary" size="sm" icon={Download} onClick={() => setExporting(true)} data-testid="p9-att-export">
              {t('p9.att.export')}
            </Button>
          ) : undefined
        }
      >
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('p9.prevMonth')}>
            ‹
          </Button>
          <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t('p9.month')} inputSize="sm" className="w-40" data-testid="p9-att-month" />
          <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t('p9.nextMonth')}>
            ›
          </Button>
        </div>
        {!userId && <SearchInput value={q} onChange={setQ} placeholder={t('p9.searchPerson', { employee: term.employee.toLowerCase() })} className="w-56" />}
        <Select value={status} onChange={setStatus} options={[{ value: '', label: t('p9.allStatuses') }, ...statuses.options]} aria-label={t('p9.att.status')} />
        <Select
          value={flag}
          onChange={setFlag}
          options={[
            { value: '', label: t('p9.allFlags') },
            ...ATTENDANCE_FLAGS.map((f) => ({ value: f, label: codeWord('flag', f) })),
          ]}
          aria-label={t('p9.flags')}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={ClipboardList} title={t('p9.att.registerEmpty')} description={t('p9.att.registerEmptyHint')} />
      ) : (
        <>
          <Card padded={false}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p9.att.registerRegion')}>
              <table role="grid" aria-rowcount={list.data.rows.length + 1} className="w-full border-collapse text-xs" data-testid="p9-att-grid" ref={gridRef}>
                <caption className="sr-only">{t('p9.att.gridCaption', { from: fmt.date(from), to: fmt.date(to) })}</caption>
                <thead>
                  <tr className="border-b border-line text-ink-3">
                    <th scope="col" className="sticky left-0 z-[1] bg-surface px-2 py-2 text-left font-medium">
                      {t('p9.person')}
                    </th>
                    {days.map((d) => (
                      <th key={d} scope="col" className="px-0.5 py-2 text-center font-medium" title={fmt.date(d)}>
                        {Number(d.slice(8))}
                      </th>
                    ))}
                    {/* Review H1 #2: worked + absent + leave + off = days (each day with a status once); the
                        three detail columns after the divider explain days, they are not added. */}
                    {TOTAL_COLS.map((c) => (
                      <th key={c.key} scope="col" className={`px-2 py-2 text-right font-medium whitespace-nowrap ${c.divider ? 'border-l border-line' : ''}`} title={t(c.long)}>
                        <span aria-hidden>{t(c.short)}</span>
                        <span className="sr-only">{t(c.long)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.rows.map((r, ri) => (
                    <tr key={r.userId} className="border-b border-line last:border-0">
                      <th scope="row" className="sticky left-0 z-[1] bg-surface px-2 py-1.5 text-left font-normal whitespace-nowrap">
                        <span className="font-medium text-ink-1">{r.userName}</span>
                        {r.employeeCode && <span className="ml-1 text-ink-3">{r.employeeCode}</span>}
                      </th>
                      {(() => {
                        // Review UI H1: the server's `days` is sparse (only recorded days) — one cell per header day,
                        // looked up by date, so a missing record never shifts later days or the totals.
                        const byDate = new Map(r.days.map((x) => [x.date, x]));
                        return days.map((date, ci) => {
                          const d = byDate.get(date) ?? null;
                          const label = d ? cellLabel(d) : t('p9.att.noRecord');
                          const cls = d?.statusCode ? toneOf(d.statusCode) : 'text-ink-4';
                          const text = d?.statusCode ? shortOf(d.statusCode) : '·';
                          // Review H1 #2: a day with two statuses (e.g. worked on a leave day) says so in text, not only colour.
                          const also = d ? otherStatusCodes(d.statusCode, d.statusCodes) : [];
                          const name = t('p9.att.cellLabel', { name: r.userName, date: fmt.date(date), status: label }) + (also.length ? ` · ${t('p10.att.alsoStatus', { statuses: also.map((c) => statuses.label(c)).join(', ') })}` : '') + (d?.leavePart ? ` · ${t(`p11.att.leavePart.${d.leavePart}`)}` : '') + (d?.fieldWorkStartedAt ? ` · ${t('p10.att.fieldWorkAt', { time: fmt.time(d.fieldWorkStartedAt) })}` : '') + (d?.correctionPending ? ` · ${t('p9.att.corrPending')}` : '');
                          const here = at.r === ri && at.c === ci;
                          return (
                            <td key={date} role="gridcell" className="px-0.5 py-1 text-center">
                              <button
                                type="button"
                                tabIndex={here ? 0 : -1}
                                data-cell={`${ri}:${ci}`}
                                aria-disabled={d?.dayId ? undefined : true}
                                className={`relative flex min-h-7 w-7 flex-col items-center justify-center rounded-md py-0.5 leading-none font-semibold ${cls} ${d?.dayId ? 'hover:ring-2 hover:ring-brand-600' : 'cursor-default font-normal'} focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none`}
                                onClick={() => {
                                  setCur({ r: ri, c: ci });
                                  if (d?.dayId) setOpen(d.dayId);
                                }}
                                onKeyDown={(e) => onGridKey(e, ri, ci)}
                                aria-label={name}
                                title={name}
                                data-testid={d?.dayId ? 'p9-att-cell' : 'p9-att-cell-empty'}
                              >
                                <span aria-hidden>{text}</span>
                                {/* The second status under the first, inside the cell; the markers sit in the top corners, inside
                                    too — nothing reaches into a neighbouring cell or covers a code, at any zoom. */}
                                {also.length > 0 && (
                                  <span className="mt-0.5 text-[0.625rem] font-semibold text-ink-1" aria-hidden data-testid="p10-att-also">
                                    {shortOf(also[0])}
                                    {also.length > 1 ? '+' : ''}
                                  </span>
                                )}
                                {d && (d.flags.length > 0 || d.correctionPending) && <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />}
                                {d?.fieldWorkStartedAt && <span className="absolute top-0.5 left-0.5 h-1.5 w-1.5 rounded-full bg-brand-600" aria-hidden data-testid="p10-att-fw-dot" />}
                              </button>
                            </td>
                          );
                        });
                      })()}
                      {(() => {
                        const v = attendanceTotalsView(r.totals);
                        const val = (x: number | null) => (x === null ? '—' : fmt.num(x));
                        const cells: Record<TotalKey, ReactNode> = {
                          worked: val(v.worked),
                          // B4b: absence in days (a half day ½), as Attendance % counts it
                          absent: (
                            <>
                              {fmt.num(v.absentDays)}
                              {v.absentDays !== v.absent && (
                                <span className="block text-[0.6875rem] font-normal whitespace-nowrap text-ink-2" data-testid="p9-reg-absent-half">
                                  {t('p11.att.halfCountsHalf')}
                                </span>
                              )}
                            </>
                          ),
                          // §13.B0: the leave total in days (a half-day leave without work is ½), the halves named below it.
                          leave: (
                            <>
                              {fmt.num(v.leaveDays)}
                              {v.halfDayLeaveNotWorked > 0 && (
                                <span className="block text-[0.6875rem] font-normal whitespace-nowrap text-ink-2" data-testid="p9-reg-leave-half">
                                  {tn('p11.att.inclHalfDays', v.halfDayLeaveNotWorked, { n: fmt.num(v.halfDayLeaveNotWorked) })}
                                </span>
                              )}
                            </>
                          ),
                          off: val(v.off),
                          days: val(v.days),
                          late: val(v.late),
                          halfDayLeave: val(v.halfDayLeave),
                          workedOnOffDay: val(v.workedOnOffDay),
                          hours: fmt.num(Math.round(v.workedMinutes / 6) / 10),
                        };
                        return TOTAL_COLS.map((c) => (
                          <td key={c.key} className={`px-2 text-right tabular-nums ${c.key === 'days' ? 'font-semibold' : ''} ${c.divider ? 'border-l border-line' : ''}`} data-testid={`p9-reg-${c.key}`}>
                            {cells[c.key]}
                          </td>
                        ));
                      })()}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
          <RegisterLegend shorts={shorts} toneOf={toneOf} options={statuses.options} example={legendExample} />
        </>
      )}
      {open && <DayDrawer id={open} onClose={() => setOpen(null)} />}
      {exporting && <ExportDialog from={from} to={to} people={list.data?.total ?? null} onClose={() => setExporting(false)} />}
    </div>
  );
}

export function DayDrawer({ id, onClose, mine = false, onChanged }: { id: string; onClose: () => void; mine?: boolean; onChanged?: () => void }) {
  const workTypes = useMaster('work_type');
  const fmt = useFieldFormat();
  const statuses = useMaster('attendance_status');
  const p = useP9();
  const me = useMyUserId();
  const res = useData(() => (mine ? attendanceApi.myDay(id) : attendanceApi.day(id)), [id, mine]);
  const d = res.data;
  const [viewFile, viewer] = useFileViewer();
  const [correcting, setCorrecting] = useState(false);
  // §11.12 (UI H5): my own day needs the request key; someone else's needs approve (the server checks the scope).
  const own = Boolean(d && d.userId === me);
  const canCorrect = Boolean(d && (own ? p.corrRequest : p.corrApprove && !mine));
  const pending = Boolean(d?.corrections.some((c) => c.status === 'PENDING'));
  return (
    <Drawer open onClose={onClose} title={d ? t('p9.att.dayTitle', { name: d.userName, date: fmt.date(d.day.date) }) : t('common.loading')} width="lg">
      {res.error && !d ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !d ? (
        <LoadingState />
      ) : (
        <div className="space-y-4" data-testid="p9-att-day">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="blue">{labelOf(d.day.statusLabels, statuses.label(d.day.statusCode))}</Badge>
            {/* Review UI L1: the primary status once; no dash when there are no flags. */}
            {d.day.statusCodes
              .filter((c) => c !== d.day.statusCode)
              .map((c) => (
                <Badge key={c} tone="amber">
                  {statuses.label(c)}
                </Badge>
              ))}
            {d.day.flags.length > 0 && <FlagBadges flags={d.day.flags} max={8} />}
          </div>
          <KeyValue
            items={[
              { label: t('p9.att.checkIn'), value: fmt.time(d.day.checkInAt) },
              // Phase 10 §11.4: shown only when the person tapped Start field work (policy attendance.startFieldWorkStep).
              ...(d.day.fieldWorkStartedAt ? [{ label: t('p10.att.fieldWorkStarted'), value: <span data-testid="p10-att-field-work">{fmt.time(d.day.fieldWorkStartedAt)}</span> }] : []),
              { label: t('p9.att.checkOut'), value: d.day.checkOutAt ? fmt.time(d.day.checkOutAt) : d.day.autoCheckedOut ? t('p9.att.auto') : '—' },
              { label: t('p9.att.shift'), value: d.day.expectedStart ? `${orgHHmm(d.day.expectedStart) || '—'} – ${orgHHmm(d.day.expectedEnd) || '—'}` : '—' },
              { label: t('p9.att.worked'), value: fmt.minutes(d.day.workedMinutes) },
              { label: t('p9.att.late'), value: d.day.lateMinutes ? fmt.minutes(d.day.lateMinutes) : '—' },
              { label: t('p9.att.earlyExit'), value: d.day.earlyExitMinutes ? fmt.minutes(d.day.earlyExitMinutes) : '—' },
              { label: t('p9.att.workType'), value: workTypes.label(d.day.workTypeCode) },
              { label: t('p9.att.source'), value: codeWord('source', d.day.source) },
              {
                label: t('p9.att.geofence'),
                value: d.day.checkInGeofence
                  ? `${codeWord('geofence', d.day.checkInGeofence.result)}${d.day.checkInGeofence.distanceM !== null ? ` · ${fmt.meters(d.day.checkInGeofence.distanceM)}` : ''}`
                  : '—',
              },
              { label: t('p9.att.visitsDay'), value: visitsDoneText(d.visits, d.visits.completed) },
            ]}
          />
          {d.positionsHidden && <PlacesHidden />}
          {d.selfie && (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-ink-2">{t('p9.att.selfie')}</span>
              <Badge tone={d.selfie.status === 'READY' ? 'green' : 'amber'}>{codeWord('file', d.selfie.status)}</Badge>
              {d.selfie.status === 'READY' && (
                <Button size="xs" variant="secondary" onClick={() => void viewFile(d.selfie!.id, t('p9.att.selfieOf', { name: d.userName }))}>
                  {t('p9.att.viewSelfie')}
                </Button>
              )}
            </div>
          )}
          <section>
            <h3 className="mb-2 text-sm font-semibold">{t('p9.att.events')}</h3>
            {d.events.length ? (
              <Timeline
                items={d.events.map((e) => ({
                  id: e.id,
                  title: codeWord('attEvent', e.kind),
                  meta: [
                    fmt.dateTime(e.at),
                    e.clientAt && e.clientAt !== e.at ? t('p9.att.phoneTime', { time: fmt.time(e.clientAt) }) : null,
                    e.geofence?.result ? codeWord('geofence', e.geofence.result) : null,
                    e.accuracyM !== null ? t('p9.accuracy', { m: e.accuracyM }) : null,
                    e.source ? codeWord('source', e.source) : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                }))}
              />
            ) : (
              <p className="text-sm text-ink-3">{t('p9.att.noEvents')}</p>
            )}
          </section>
          {canCorrect && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" icon={FilePlus2} onClick={() => setCorrecting(true)} disabled={pending} data-testid="p9-att-correct-day">
                {t('p9.att.correctDay')}
              </Button>
              {pending && <span className="text-xs text-ink-3">{t('p9.att.corrPendingHint')}</span>}
            </div>
          )}
          {correcting && (
            <CorrectionRequestDialog
              subject={own ? undefined : { userId: d.userId, name: d.userName }}
              fixedDate={d.day.date}
              shift={{ start: d.day.expectedStart, end: d.day.expectedEnd }}
              ownCheckInAt={d.day.checkInAt}
              onClose={() => setCorrecting(false)}
              onDone={() => {
                setCorrecting(false);
                res.reload();
                onChanged?.();
              }}
            />
          )}
          {viewer}
          {d.corrections.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t('p9.att.corrections')}</h3>
              <ul className="space-y-1 text-sm">
                {d.corrections.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2">
                    <Badge tone={requestTone(c.status)}>{labelOf(c.statusLabels, c.status)}</Badge>
                    {codeWord('corrKind', c.kind)} · {fmt.dateTime(c.createdAt)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

/**
 * Review UI M6: the export says roughly how big it is before running, and the result stays in the dialog — a finished
 * file is downloaded from here; a queued one arrives as a notification (there is no attendance export list yet).
 */
function ExportDialog({ from: f0, to: t0, people, onClose }: { from: string; to: string; people: number | null; onClose: () => void }) {
  const fmt = useFieldFormat();
  const [from, setFrom] = useState(f0);
  const [to, setTo] = useState(t0);
  const [format, setFormat] = useState<'CSV'>('CSV');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [job, setJob] = useState<ExportJob | null>(null);
  const key = useAttemptKey();
  const dayCount = from && to && to >= from ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1 : 0;
  const download = async (fileId: string) => {
    try {
      const ticket = await filesApi.download(fileId);
      window.location.assign(ticket.url);
    } catch (e) {
      setError(e);
    }
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { from, to, format };
      const done = await attendanceApi.export(body, key('attendance.export', null, body));
      setJob(done);
      toast.success(done.status === 'DONE' ? tn('p9.att.exportDone', done.rowCount ?? 0) : t('p9.att.exportQueued'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.att.exportTitle')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {job ? t('common.close') : t('common.cancel')}
          </Button>
          {job?.status === 'DONE' && job.fileId ? (
            <Button icon={Download} onClick={() => void download(job.fileId!)} data-testid="p9-att-export-download">
              {t('p9.att.exportDownload')}
            </Button>
          ) : (
            !job && (
              <Button loading={busy} disabled={!from || !to || to < from} onClick={() => void run()} data-testid="p9-att-export-run">
                {t('p9.att.export')}
              </Button>
            )
          )}
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('p9.from')} htmlFor="p9-exp-from" hint={from ? fmt.date(from) : undefined}>
          <Input id="p9-exp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('p9.to')} htmlFor="p9-exp-to" hint={to ? fmt.date(to) : undefined}>
          <Input id="p9-exp-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('p9.format')}>
          <Select value={format} onChange={(v) => setFormat(v as 'CSV')} options={[{ value: 'CSV', label: 'CSV' }]} aria-label={t('p9.format')} />
        </Field>
      </div>
      {people !== null && dayCount > 0 && (
        <p className="mt-2 text-sm text-ink-1" data-testid="p9-att-export-size">
          {t('p9.att.exportSize', { people: fmt.num(people), days: fmt.num(dayCount) })}
        </p>
      )}
      {job && (
        <Callout tone={job.status === 'DONE' ? 'success' : 'info'} className="mt-2" data-testid="p9-att-export-result">
          {job.status === 'DONE' ? tn('p9.att.exportDone', job.rowCount ?? 0) : t('p9.att.exportQueuedHint')}
        </Callout>
      )}
      <p className="mt-2 text-xs text-ink-3">{t('p9.att.exportHint')}</p>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- corrections ---------------- */
export function CorrectionsPanel({ canDecide, mine = false }: { canDecide: boolean; mine?: boolean }) {
  const fmt = useFieldFormat();
  const me = useMyUserId();
  const [status, setStatus] = useState('PENDING');
  const [deciding, setDeciding] = useState<{ row: CorrectionRow; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const list = usePaged((pg) => attendanceApi.corrections({ status: status || undefined, userId: mine ? (me ?? undefined) : undefined, page: pg, pageSize: 25 }), [status, mine, me]);
  const cols: Column<CorrectionRow>[] = [
    {
      key: 'who',
      header: t('p9.person'),
      cell: (r) => (
        <span>
          <span className="font-medium text-ink-1">{r.userName}</span>
          {/* §11.12: a correction filed on the person's behalf names its filer (who can never decide it). */}
          {r.requestedBy !== r.userId && (
            <span className="block text-xs text-ink-3" data-testid="p9-corr-filed-by">
              {t('p9.att.filedBy', { name: r.requestedByName ?? '—' })}
            </span>
          )}
        </span>
      ),
    },
    { key: 'date', header: t('p9.date'), cell: (r) => fmt.date(r.date) },
    { key: 'kind', header: t('p9.att.corrKind'), cell: (r) => codeWord('corrKind', r.kind) },
    {
      key: 'change',
      header: t('p9.att.change'),
      cell: (r) => (
        <span className="text-[13px]">
          {fmt.time(r.original.checkInAt)}–{fmt.time(r.original.checkOutAt)} →{' '}
          <strong>
            {fmt.time(r.requested.checkInAt ?? r.original.checkInAt)}–{fmt.time(r.requested.checkOutAt ?? r.original.checkOutAt)}
          </strong>
        </span>
      ),
    },
    { key: 'reason', header: t('p9.reason'), cell: (r) => [labelOf(r.reasonLabels, r.reasonCode), r.remark].filter(Boolean).join(' — '), hideBelow: 'md' },
    { key: 'status', header: t('p9.status'), cell: (r) => <Badge tone={requestTone(r.status)}>{labelOf(r.statusLabels, r.status)}</Badge> },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) =>
        canDecide && r.status === 'PENDING' && r.userId !== me && r.requestedBy !== me ? (
          <span className="flex justify-end gap-1">
            <Button size="xs" onClick={() => setDeciding({ row: r, decision: 'APPROVE' })} aria-label={t('p9.approveFor', { name: r.userName ?? '—' })} data-testid="p9-corr-approve">
              {t('p9.approve')}
            </Button>
            <Button size="xs" variant="secondary" onClick={() => setDeciding({ row: r, decision: 'REJECT' })} aria-label={t('p9.rejectFor', { name: r.userName ?? '—' })} data-testid="p9-corr-reject">
              {t('p9.reject')}
            </Button>
          </span>
        ) : null,
    },
  ];
  return (
    <div data-testid="p9-corrections">
      {canDecide && (
        <Callout tone="info" className="mb-3">
          {t('p9.att.corrHint')}
        </Callout>
      )}
      <FilterBar>
        <Select
          value={status}
          onChange={setStatus}
          options={[{ value: '', label: t('p9.allStatuses') }, ...['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((s) => ({ value: s, label: codeWord('req', s) }))]}
          aria-label={t('p9.status')}
          data-testid="p9-corr-status"
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Clock3} title={t('p9.att.corrEmpty')} description={t('p9.att.corrEmptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {deciding && (
        <DecideDialog
          title={
            deciding.decision === 'APPROVE'
              ? t('p9.att.approveTitle', { name: deciding.row.userName ?? '—', date: fmt.date(deciding.row.date) })
              : t('p9.att.rejectTitle', { name: deciding.row.userName ?? '—', date: fmt.date(deciding.row.date) })
          }
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onConfirm={async (comment) => {
            await attendanceApi.decideCorrection(deciding.row.id, { decision: deciding.decision, version: deciding.row.version, ...(comment ? { comment } : {}) });
            toast.success(t(deciding.decision === 'APPROVE' ? 'p9.approved' : 'p9.rejected'));
            setDeciding(null);
            list.reload();
          }}
        >
          <CorrectionImpact row={deciding.row} />
        </DecideDialog>
      )}
    </div>
  );
}

const spanMinutes = (a: string | null, b: string | null) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000)) : null);
/**
 * Review UI H4: what approving changes — the kind, original → requested times (org time zone), worked time before →
 * after, the reason and remark, and the day's flags (from the day record when there is one).
 */
export function CorrectionImpact({ row }: { row: CorrectionRow }) {
  const fmt = useFieldFormat();
  const workTypes = useMaster('work_type');
  const day = useData(row.dayId ? () => attendanceApi.day(row.dayId!) : null, [row.dayId]);
  const inAfter = row.requested.checkInAt ?? row.original.checkInAt;
  const outAfter = row.requested.checkOutAt ?? row.original.checkOutAt;
  const before = day.data?.day.workedMinutes ?? spanMinutes(row.original.checkInAt, row.original.checkOutAt);
  const after = spanMinutes(inAfter, outAfter);
  const arrow = (a: string, b: string) => (a === b ? a : `${a} → ${b}`);
  const flags = day.data?.day.flags ?? [];
  return (
    <div className="mb-3 space-y-2" data-testid="p9-corr-impact">
      <KeyValue
        items={[
          { label: t('p9.att.corrKind'), value: codeWord('corrKind', row.kind) },
          { label: t('p9.att.checkIn'), value: arrow(fmt.time(row.original.checkInAt), fmt.time(inAfter)) },
          { label: t('p9.att.checkOut'), value: arrow(fmt.time(row.original.checkOutAt), fmt.time(outAfter)) },
          { label: t('p9.att.worked'), value: arrow(fmt.minutes(before), fmt.minutes(after)) },
          ...(row.kind === 'WORK_TYPE' ? [{ label: t('p9.att.workType'), value: arrow(workTypes.label(day.data?.day.workTypeCode), workTypes.label(row.requested.workTypeCode)) }] : []),
          { label: t('p9.reason'), value: [labelOf(row.reasonLabels, row.reasonCode), row.remark].filter(Boolean).join(' — ') },
        ]}
      />
      {flags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-ink-2">{t('p9.flags')}:</span>
          <FlagBadges flags={flags} max={8} />
        </div>
      )}
    </div>
  );
}

/** Approve / reject with a comment (required to reject). */
export function DecideDialog({
  title,
  decision,
  onClose,
  onConfirm,
  children,
  reasonRequired,
}: {
  title: string;
  decision: 'APPROVE' | 'REJECT';
  onClose: () => void;
  onConfirm: (comment: string) => Promise<void>;
  children?: ReactNode;
  /** §11.12: the server says whether this action needs a comment (else: a rejection does). */
  reasonRequired?: boolean;
}) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const danger = decision === 'REJECT';
  const need = reasonRequired ?? danger;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(comment.trim());
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={title}
      tone={danger ? 'danger' : 'default'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={need && !comment.trim()} onClick={() => void go()} data-testid="p9-decide-confirm">
            {danger ? t('p9.reject') : t('p9.approve')}
          </Button>
        </>
      }
    >
      {children}
      <Field label={need ? t('p9.commentRequired') : t('p9.commentOptional')} required={need} htmlFor="p9-decide-comment">
        <Textarea id="p9-decide-comment" rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} data-testid="p9-decide-comment" />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- correction request ---------------- */
/**
 * Review M3: reasons are the `attendance_correction_reason` master (a remark is required when its metadata says
 * `remarkRequired`); WORK_TYPE corrections pick a `work_type` value; times start empty (the employee knows them —
 * the web has no own-shift read).
 */
export function CorrectionRequestDialog({
  onClose,
  onDone,
  subject,
  fixedDate,
  shift,
  ownCheckInAt,
  days,
}: {
  onClose: () => void;
  onDone: (row: CorrectionRow) => void;
  /** §11.12 (UI H5): a correction on behalf of this person (in my approve scope); I can never decide it. */
  subject?: { userId: string; name: string };
  /** The day being corrected (the date is then fixed). */
  fixedDate?: string;
  /** The day's shift — the requested times start from it. */
  shift?: { start: string | null; end: string | null };
  /** The check-in the day already has: a missing check-out follows it (a night shift ends on the next day). */
  ownCheckInAt?: string | null;
  /** My days on screen: where the date is chosen here, its shift and check-in are looked up in them. */
  days?: readonly MyAttendanceDay[];
}) {
  const reasons = useMaster('attendance_correction_reason');
  const workTypes = useMaster('work_type');
  const fmt = useFieldFormat();
  const today = orgDayOf();
  const [date, setDate] = useState(fixedDate ?? addDays(today, -1));
  const [kind, setKind] = useState<CorrectionKind>('MISSED_CHECK_OUT');
  // Shift times arrive as HH:mm (the shift) or as instants (expectedStart / End): both become HH:mm here (H4).
  const [inAt, setInAt] = useState(orgHHmm(shift?.start));
  const [outAt, setOutAt] = useState(orgHHmm(shift?.end));
  const [workTypeCode, setWorkType] = useState('');
  const [reasonCode, setReason] = useState('');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const needIn = kind === 'MISSED_CHECK_IN' || kind === 'WRONG_TIME' || kind === 'MARK_PRESENT';
  const needOut = kind === 'MISSED_CHECK_OUT' || kind === 'WRONG_TIME' || kind === 'MARK_PRESENT';
  const needWork = kind === 'WORK_TYPE';
  const remarkNeeded = reasons.metaOf(reasonCode)?.remarkRequired === true;
  const ready = Boolean(reasonCode && date && (!needIn || HHMM.test(inAt)) && (!needOut || HHMM.test(outAt)) && (!needWork || workTypeCode) && (!remarkNeeded || remark.trim()));
  // P11-B182: a night shift belongs to the day it began; its times after midnight lie on the next day
  const day = fixedDate ? undefined : days?.find((d) => d.date === date);
  const on = correctionDates({ date, shift: day ? shiftOfDay(day) : shift, ownCheckInAt: day ? day.checkInAt : ownCheckInAt, inAt: needIn ? inAt : '', outAt: needOut ? outAt : '' });
  const nextDay = (d: string) => (date && d !== date ? t('p11.att.nextDay', { date: fmt.date(d) }) : undefined);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: CorrectionCreate = {
        date,
        kind,
        reasonCode,
        ...(needIn ? { requestedCheckInAt: orgLocalToInstant(on.in, inAt) } : {}),
        ...(needOut ? { requestedCheckOutAt: orgLocalToInstant(on.out, outAt) } : {}),
        ...(needWork ? { workTypeCode } : {}),
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(subject ? { userId: subject.userId } : {}),
      };
      const row = await attendanceApi.requestCorrection(body, key('attendance.correction', null, body));
      toast.success(subject ? t('p9.att.corrSentFor', { name: subject.name }) : t('p9.att.corrSent'));
      onDone(row);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={subject ? t('p9.att.corrFor', { name: subject.name, date: fmt.date(date) }) : t('p9.att.corrRequest')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!ready || reasons.options.length === 0} onClick={() => void run()} data-testid="p9-corr-send">
            {t('p9.att.corrSend')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p9.date')} htmlFor="p9-corr-date" required hint={date ? fmt.date(date) : undefined}>
          <Input id="p9-corr-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} disabled={Boolean(fixedDate)} />
        </Field>
        <Field label={t('p9.att.corrKind')} required>
          <Select
            value={kind}
            onChange={(v) => setKind(v as CorrectionKind)}
            options={CORRECTION_KINDS.map((k) => ({ value: k, label: codeWord('corrKind', k) }))}
            aria-label={t('p9.att.corrKind')}
            data-testid="p9-corr-kind"
          />
        </Field>
        {needIn && (
          <Field label={t('p9.att.checkIn')} htmlFor="p9-corr-in" required hint={nextDay(on.in)}>
            <Input id="p9-corr-in" type="time" value={inAt} onChange={(e) => setInAt(e.target.value)} />
          </Field>
        )}
        {needOut && (
          <Field label={t('p9.att.checkOut')} htmlFor="p9-corr-out" required hint={nextDay(on.out)}>
            <Input id="p9-corr-out" type="time" value={outAt} onChange={(e) => setOutAt(e.target.value)} />
          </Field>
        )}
        {needWork && (
          <Field label={t('p9.att.workType')} required>
            <Select value={workTypeCode} onChange={setWorkType} options={workTypes.options} placeholder={t('p7.choose')} aria-label={t('p9.att.workType')} data-testid="p9-corr-worktype" />
          </Field>
        )}
        <Field label={t('p9.reason')} required>
          <Select
            value={reasonCode}
            onChange={setReason}
            options={reasons.options}
            placeholder={reasons.loading ? t('common.loading') : t('p7.choose')}
            aria-label={t('p9.reason')}
            data-testid="p9-corr-reason"
          />
        </Field>
      </div>
      {!reasons.loading && reasons.options.length === 0 && (
        <Callout tone="warning" className="mt-3">
          {t('p9.att.corrNoReasons')}
        </Callout>
      )}
      <Field label={remarkNeeded ? t('p9.remarkRequired') : t('p9.remarkOptional')} required={remarkNeeded} htmlFor="p9-corr-remark" className="mt-3">
        <Textarea id="p9-corr-remark" rows={2} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
      </Field>
      {subject && (
        <div data-testid="p9-corr-onbehalf" className="mt-3">
          <Callout tone="info">{t('p9.att.corrOnBehalfHint', { name: subject.name })}</Callout>
        </div>
      )}
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- my attendance (employee portal, EW) ---------------- */
/** §11.12: my own days from GET /me/attendance (one month, every date) and my day via /me/attendance/days/:id. */
export function MyAttendancePage() {
  const p = useP9();
  const fmt = useFieldFormat();
  const statuses = useMaster('attendance_status');
  const [month, setMonth] = useState(orgDayOf().slice(0, 7));
  const [asking, setAsking] = useState<MyAttendanceDay | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const { from, to } = monthBounds(month);
  const today = orgDayOf();
  const res = useData(p.myAttendance ? () => attendanceApi.mine({ from, to: to > today ? today : to }) : null, [from, to, today, p.myAttendance, epoch]);
  const done = () => {
    setAsking(null);
    setOpen(null);
    setEpoch((x) => x + 1);
  };
  const statusText = (d: MyAttendanceDay) =>
    d.statusCode
      ? [
          statuses.label(d.statusCode),
          ...otherStatusCodes(d.statusCode, d.statusCodes).map((c) => t('p10.att.alsoStatus', { statuses: statuses.label(c) })),
          ...(d.leavePart ? [t(`p11.att.leavePart.${d.leavePart}`)] : []),
        ].join(' · ')
      : d.nonWorking ? d.nonWorking.label || codeWord('nonWorking', d.nonWorking.kind) : d.date > today ? '—' : t('p9.att.noRecord');
  const cols: Column<MyAttendanceDay>[] = [
    {
      key: 'date',
      header: t('p9.date'),
      cell: (d) =>
        d.dayId ? (
          <button type="button" className="text-left font-medium text-brand-700 hover:underline" onClick={() => setOpen(d.dayId)} data-testid="p9-my-day-open">
            {fmt.date(d.date)}
          </button>
        ) : (
          <span className="font-medium text-ink-1">{fmt.date(d.date)}</span>
        ),
    },
    { key: 'status', header: t('p9.att.status'), cell: (d) => <span className={d.nonWorking && !d.statusCode ? 'text-ink-3' : undefined}>{statusText(d)}</span> },
    { key: 'in', header: t('p9.att.checkIn'), cell: (d) => fmt.time(d.checkInAt) },
    { key: 'out', header: t('p9.att.checkOut'), cell: (d) => fmt.time(d.checkOutAt) },
    { key: 'worked', header: t('p9.att.worked'), cell: (d) => fmt.minutes(d.workedMinutes), align: 'right', hideBelow: 'md' },
    { key: 'shift', header: t('p9.att.shift'), cell: (d) => (d.shift ? `${d.shift.start} – ${d.shift.end}` : '—'), hideBelow: 'lg' },
    {
      key: 'flags',
      header: t('p9.flags'),
      hideBelow: 'md',
      cell: (d) => (
        <span className="flex flex-wrap gap-1">
          {d.flags.length > 0 && <FlagBadges flags={d.flags} />}
          {d.correctionPending && <Badge tone="amber">{t('p9.att.corrPending')}</Badge>}
        </span>
      ),
    },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (d) =>
        p.corrRequest && !d.correctionPending && d.date <= today && !(d.nonWorking && !d.dayId) ? (
          <Button size="xs" variant="ghost" onClick={() => setAsking(d)} aria-label={t('p9.att.correctDayOf', { date: fmt.date(d.date) })} data-testid="p9-my-day-correct">
            {t('p9.att.correctDay')}
          </Button>
        ) : null,
    },
  ];
  return (
    <>
      <PageHeader
        icon={CalendarCheck}
        title={t('p9.att.myTitle')}
        description={t('p9.att.mySubtitle')}
        actions={
          p.corrRequest ? (
            <Button icon={FilePlus2} onClick={() => setAsking('new')} data-testid="p9-my-corr">
              {t('p9.att.corrRequest')}
            </Button>
          ) : undefined
        }
      />
      <Callout tone="info" className="mb-3">
        {t('p9.att.phoneOnly')}
      </Callout>
      {!p.myAttendance ? (
        <DeniedState />
      ) : (
        <div data-testid="p9-my-att">
          <FilterBar>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('p9.prevMonth')}>
                ‹
              </Button>
              <Input
                type="month"
                value={month}
                max={today.slice(0, 7)}
                onChange={(e) => e.target.value && setMonth(e.target.value)}
                aria-label={t('p9.month')}
                inputSize="sm"
                className="w-40"
                data-testid="p9-my-att-month"
              />
              <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= today.slice(0, 7)} aria-label={t('p9.nextMonth')}>
                ›
              </Button>
            </div>
          </FilterBar>
          {res.error && !res.data ? (
            <ErrorState error={res.error} onRetry={res.reload} />
          ) : !res.data ? (
            <LoadingState />
          ) : res.data.days.length === 0 ? (
            <EmptyState icon={CalendarCheck} title={t('p9.att.myEmpty')} description={t('p9.att.myEmptyHint')} />
          ) : (
            <>
              <MyTotals totals={res.data.totals} />
              <DataTable rows={[...res.data.days].reverse()} columns={cols} rowKey={(d) => d.date} pageSize={31} sortMode="none" />
            </>
          )}
        </div>
      )}
      {p.corrRequest && (
        <section className="mt-6">
          <h2 className="mb-2 text-base font-semibold">{t('p9.att.myCorrections')}</h2>
          <CorrectionsPanel key={epoch} canDecide={false} mine />
        </section>
      )}
      {open && <DayDrawer id={open} mine onClose={() => setOpen(null)} onChanged={done} />}
      {asking && (
        <CorrectionRequestDialog
          fixedDate={asking === 'new' ? undefined : asking.date}
          shift={asking === 'new' ? undefined : (shiftOfDay(asking) ?? undefined)}
          ownCheckInAt={asking === 'new' ? undefined : asking.checkInAt}
          days={res.data?.days}
          onClose={() => setAsking(null)}
          onDone={done}
        />
      )}
      <p className="mt-4 text-xs text-ink-3">
        <Link to="/me/leave" className="font-medium text-brand-700 hover:underline">
          {t('p9.leave.myTitle')}
        </Link>
      </p>
    </>
  );
}
