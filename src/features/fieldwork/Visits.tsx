/**
 * Phase 9 visit monitoring on the web (PHASE9_CONTRACT §6, A2.7 OA-19 / MG-06 / EW): the day's monitor (summary
 * tiles that also filter, the visit list with radius / evidence / unplanned flags) and the visit detail — the full
 * event trail (check-in, outcome, form, evidence, joins, check-out with server and phone times), outcomes, the
 * submitted form, evidence files, participants, follow-ups and the carry-forward history of its plan item (where the
 * work started, every move since). Visits are executed on the phone; the web watches, it never checks in.
 */
import { reasonText } from '@/features/handover/systemReason';
import { usableDate } from '@/lib/dateEntry';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, Footprints, History, Image as ImageIcon, MapPin, Users } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Button, Card, DataTable, EmptyState, FilterBar, KeyValue, PageHeader, SearchInput, Select, Timeline, type Column, UrlDateFilter } from '@/components/ui';
import { MapLegend, MAP_COLORS, SimulatedMap, type MapCircle, type MapMarker } from '@/components/domain/SimulatedMap';
import { LoadingState, Pager, useDebounced, usePaged } from '@/features/platform/ui';
import { useMaster } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { visitsApi } from './api';
import { FormAnswers } from '@/features/studio/FormAnswers';
import { useFileViewer } from './FileViewer';
import { VISIT_SOURCES, type VisitDetail, type VisitRow } from './schemas';
import { PlacesHidden } from './PlacesHidden';
import { distanceText } from './visitsText';
import { codeWord, FlagBadges, StateLabel, Tile, useData, useFieldFormat, useP9, useP9Paths, useStateLabel, useWorkflowStateOptions, VISIT_FLAGS } from './ui';

const FLAG_FILTERS = VISIT_FLAGS;
/** Flags a reviewer must see first in the narrow flag cell (a check-in without a position, §11.8 H8). */
const FIRST_FLAGS = ['NO_FIX', 'MOCK_LOCATION'];
const reviewOrder = (flags: readonly string[]) => [...flags].sort((a, b) => Number(FIRST_FLAGS.includes(b)) - Number(FIRST_FLAGS.includes(a)));
/** "No location at check-in · Location permission off" — the reason is null when an older app build did not send one. */
export function noFixText(reason: string | null | undefined) {
  return reason ? `${codeWord('flag', 'NO_FIX')} · ${codeWord('noFix', reason)}` : `${codeWord('flag', 'NO_FIX')} · ${t('p10.vis.noFixUnknown')}`;
}

/**
 * Choices of the status filter, each code once. The published workflow's states come first, then those that visits under
 * an older version still have (P11-C78): where such a one has the same name as an earlier choice, it says that it is older.
 */
export function visitStatusOptions(states: { value: string; label: string }[]): { value: string; label: string }[] {
  const codes = new Set<string>();
  const names = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const s of states) {
    if (codes.has(s.value)) continue;
    codes.add(s.value);
    out.push(names.has(s.label) ? { value: s.value, label: t('p11.vis.olderState', { state: s.label }) } : s);
    names.add(s.label);
  }
  return out;
}

/* ---------------- monitor (OA-19 / MG-06 / my visits) ---------------- */
export function VisitMonitorPage({ mine = false }: { mine?: boolean }) {
  const p = useP9();
  const term = useTerm();
  const fmt = useFieldFormat();
  const paths = useP9Paths();
  const [params, setParams] = useSearchParams();
  const date = usableDate(params.get('date')) || orgDayOf();
  const setDate = (d: string) => setParams((x) => (x.set('date', d), x), { replace: true });
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState('');
  // the flag filter is kept in the address (?flag=NO_FIX) so monitoring links and reloads keep it
  const flag = params.get('flag') ?? '';
  const setFlag = (v: string) => setParams((x) => (v ? x.set('flag', v) : x.delete('flag'), x), { replace: true });
  const [productive, setProductive] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const summary = useData(!mine && p.visitView ? () => visitsApi.summary({ date }) : null, [date, mine, p.visitView]);
  const states = useWorkflowStateOptions(() => (p.visitView ? visitsApi.states() : Promise.resolve([])));
  const statusOptions = useMemo(
    () => visitStatusOptions(states.length ? states : (summary.data?.byStatus ?? []).map((s) => ({ value: s.status, label: labelOf(s.labels, s.status) }))),
    [states, summary.data],
  );
  const list = usePaged(
    p.visitView
      ? (pg) =>
          visitsApi.list({
            date,
            status: status || undefined,
            category: category || undefined,
            source: source || undefined,
            flag: flag || undefined,
            productive: productive === '' ? undefined : productive === 'yes',
            mine: mine || undefined,
            q: dq || undefined,
            page: pg,
            pageSize: 50,
          })
      : null,
    [date, status, category, source, flag, productive, mine, dq, p.visitView],
  );
  const purposes = useMaster('visit_purpose');
  const tileFilter = (kind: 'category' | 'flag' | 'source' | 'productive', value: string) => {
    if (kind === 'category') setCategory(category === value ? '' : value);
    if (kind === 'flag') setFlag(flag === value ? '' : value);
    if (kind === 'source') setSource(source === value ? '' : value);
    if (kind === 'productive') setProductive(productive === value ? '' : value);
  };
  const cols: Column<VisitRow>[] = [
    { key: 'seq', header: '#', cell: (r) => r.sequence ?? '—', hideBelow: 'md' },
    ...(mine ? [] : [{ key: 'who', header: t('p9.person'), cell: (r: VisitRow) => <span className="font-medium text-ink-1">{r.userName}</span>, sortValue: (r: VisitRow) => r.userName }]),
    {
      key: 'customer',
      header: term.customer,
      cell: (r) => (
        <Link to={paths.visit(r.id)} className="font-medium text-brand-700 hover:underline" data-testid="p9-visit-link">
          {r.customerName ?? '—'}
          {r.customerCode && <span className="ml-1 text-xs font-normal text-ink-3">{r.customerCode}</span>}
        </Link>
      ),
      sortValue: (r) => r.customerName ?? '',
    },
    { key: 'purpose', header: t('p9.vis.purpose'), cell: (r) => purposes.label(r.purposeCode), hideBelow: 'lg' },
    { key: 'status', header: t('p9.status'), cell: (r) => <StateLabel code={r.status} labels={r.statusLabels} category={r.statusCategory} />, sortValue: (r) => r.status },
    {
      key: 'time',
      header: t('p9.vis.time'),
      cell: (r) =>
        r.checkInAt ? (
          <span className="flex flex-wrap items-center gap-1">
            {`${fmt.time(r.checkInAt)}–${r.checkOutAt ? fmt.time(r.checkOutAt) : '…'}`}
            {r.radiusResult === 'NO_FIX' && (
              <span title={noFixText(r.noFixReason)} data-testid="p10-visit-nofix">
                <Badge tone="amber">{t('p10.vis.noFixShort')}</Badge>
                <span className="sr-only">{noFixText(r.noFixReason)}</span>
              </span>
            )}
          </span>
        ) : (
          '—'
        ),
      sortValue: (r) => r.checkInAt ?? '',
      hideBelow: 'sm',
    },
    { key: 'dur', header: t('p9.vis.duration'), cell: (r) => fmt.minutes(r.durationMin), hideBelow: 'xl' },
    {
      key: 'src',
      header: t('p9.vis.source'),
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={r.source === 'UNPLANNED' ? 'violet' : 'neutral'}>{codeWord('visitSource', r.source)}</Badge>
          {r.carryForwardCount > 0 && <Badge tone="amber">{t('p9.vis.carriedN', { n: r.carryForwardCount })}</Badge>}
          {/* P11-K75: moved to another day — still listed here, not counted for this day */}
          {r.moved && (
            <span data-testid="p11-visit-moved">
              <Badge tone="neutral">{t('p11.vis.moved')}</Badge>
            </span>
          )}
        </span>
      ),
      hideBelow: 'md',
    },
    { key: 'flags', header: t('p9.flags'), cell: (r) => <FlagBadges flags={reviewOrder(r.flags)} max={2} />, hideBelow: 'lg' },
  ];
  return (
    <>
      <PageHeader
        icon={Footprints}
        title={mine ? t('p9.vis.myTitle') : t('p9.vis.title')}
        description={mine ? t('p9.vis.mySubtitle') : t('p9.vis.subtitle', { customers: term.customers.toLowerCase() })}
      />
      {!p.visitView ? (
        <DeniedState />
      ) : (
        <div data-testid="p9-visits">
          <FilterBar>
            <div className="w-40 shrink-0">
              <UrlDateFilter value={date} onChange={(v) => v && setDate(v)} aria-label={t('p9.date')} inputSize="sm" className="w-40" data-testid="p9-visit-date" />
            </div>
            <SearchInput value={q} onChange={setQ} placeholder={t('p9.vis.search', { customer: term.customer.toLowerCase() })} className="w-56" />
            <Select
              value={status}
              onChange={setStatus}
              options={[{ value: '', label: t('p9.allStatuses') }, ...statusOptions]}
              aria-label={t('p9.status')}
            />
            <Select
              value={source}
              onChange={setSource}
              options={[{ value: '', label: t('p9.vis.allSources') }, ...VISIT_SOURCES.map((s) => ({ value: s, label: codeWord('visitSource', s) }))]}
              aria-label={t('p9.vis.source')}
            />
            <Select
              value={flag}
              onChange={setFlag}
              options={[{ value: '', label: t('p9.allFlags') }, ...FLAG_FILTERS.map((f) => ({ value: f, label: codeWord('flag', f) }))]}
              aria-label={t('p9.flags')}
            />
          </FilterBar>
          {summary.data && (
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8" data-testid="p9-visit-summary">
              <Tile label={t('p9.vis.planned')} value={summary.data.planned} active={source === 'PLANNED'} onClick={() => tileFilter('source', 'PLANNED')} />
              <Tile label={t('p9.vis.completed')} value={summary.data.completed} tone="green" active={category === 'DONE'} onClick={() => tileFilter('category', 'DONE')} testId="p9-visit-tile-done" />
              <Tile label={t('p9.vis.inProgress')} value={summary.data.inProgress} active={category === 'IN_PROGRESS'} onClick={() => tileFilter('category', 'IN_PROGRESS')} />
              <Tile label={t('p9.vis.pending')} value={summary.data.pending} active={category === 'OPEN'} onClick={() => tileFilter('category', 'OPEN')} />
              <Tile
                label={t('p9.vis.missed')}
                value={summary.data.missed}
                tone={summary.data.missed ? 'red' : undefined}
                active={category === 'CANCELLED'}
                onClick={() => tileFilter('category', 'CANCELLED')}
              />
              <Tile
                label={t('p9.vis.unplanned')}
                value={
                  <>
                    {summary.data.unplanned}
                    {/* P11-K75: rejected unplanned visits are in no count; named so the numbers add up */}
                    {!!summary.data.rejected && (
                      <span className="block text-xs font-normal text-ink-3" data-testid="p11-visit-rejected">
                        {tn('p11.vis.rejected', summary.data.rejected, { n: summary.data.rejected })}
                      </span>
                    )}
                  </>
                }
                active={source === 'UNPLANNED'}
                onClick={() => tileFilter('source', 'UNPLANNED')}
              />
              <Tile label={t('p9.vis.productive')} value={summary.data.productive} active={productive === 'yes'} onClick={() => tileFilter('productive', 'yes')} />
              <Tile
                label={t('p9.vis.outOfRadius')}
                value={summary.data.outOfRadius}
                tone={summary.data.outOfRadius ? 'amber' : undefined}
                active={flag === 'OUT_OF_RADIUS'}
                onClick={() => tileFilter('flag', 'OUT_OF_RADIUS')}
              />
            </div>
          )}
          {list.error && !list.data ? (
            <ErrorState error={list.error} onRetry={list.reload} />
          ) : !list.data ? (
            <LoadingState />
          ) : list.data.rows.length === 0 ? (
            <EmptyState icon={Footprints} title={t('p9.vis.empty')} description={t('p9.vis.emptyHint', { date: fmt.date(date) })} />
          ) : (
            <>
              <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} />
              <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
            </>
          )}
        </div>
      )}
    </>
  );
}

/* ---------------- detail ---------------- */
export function VisitDetailPage() {
  const { id = '' } = useParams();
  const p = useP9();
  const paths = useP9Paths();
  const res = useData(p.visitView ? () => visitsApi.get(id) : null, [id, p.visitView]);
  return (
    <>
      <Link to={paths.visits} className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft size={14} aria-hidden /> {t('p9.vis.back')}
      </Link>
      {res.data && p.visitView ? (
        <VisitDetailBody v={res.data} />
      ) : (
        <>
          <PageHeader icon={Footprints} title={t('p9.vis.visit')} />
          {!p.visitView ? <DeniedState /> : res.error ? <ErrorState error={res.error} onRetry={res.reload} /> : <LoadingState />}
        </>
      )}
    </>
  );
}

function VisitDetailBody({ v }: { v: VisitDetail }) {
  const fmt = useFieldFormat();
  const term = useTerm();
  const purposes = useMaster('visit_purpose');
  const missed = useMaster('missed_reason');
  const paths = useP9Paths();
  const checkIn = v.events.find((e) => e.kind === 'CHECK_IN' && e.lat !== null);
  const map = useMemo(() => {
    const markers: MapMarker[] = [];
    const circles: MapCircle[] = [];
    if (v.customer?.lat != null && v.customer.lng != null) {
      markers.push({ id: 'cust', pos: { lat: v.customer.lat, lng: v.customer.lng }, kind: 'customer', color: MAP_COLORS.customer, label: v.customer.name });
      const radius = typeof v.customData.radiusM === 'number' ? v.customData.radiusM : null;
      if (radius) circles.push({ id: 'radius', center: { lat: v.customer.lat, lng: v.customer.lng }, radiusM: radius, color: MAP_COLORS.fence, dashed: true });
    }
    v.events
      .filter((e) => e.lat !== null && e.lng !== null && (e.kind === 'CHECK_IN' || e.kind === 'CHECK_OUT'))
      .forEach((e) =>
        markers.push({
          id: e.id,
          pos: { lat: e.lat!, lng: e.lng! },
          kind: 'pin',
          color: e.kind === 'CHECK_IN' ? MAP_COLORS.route : MAP_COLORS.draft,
          title: `${codeWord('visitEvent', e.kind)} · ${fmt.time(e.at)}`,
          accuracyM: e.accuracyM ?? undefined,
        }),
      );
    return { markers, circles };
  }, [v, fmt]);
  const [viewFile, viewer] = useFileViewer();
  // §11.12: the trail names states with the published visit workflow's labels (GET /admin/visits/states).
  const canStates = useP9().visitView;
  const stateLabel = useStateLabel(() => (canStates ? visitsApi.states() : Promise.resolve([])));
  const stateWord = (code: string) => (code === v.status ? labelOf(v.statusLabels, stateLabel(code)) : stateLabel(code) !== code ? stateLabel(code) : codeWord('visitState', code));
  const origin = v.planItem?.origin ?? null;
  return (
    <div data-testid="p9-visit-detail">
      {viewer}
      <PageHeader
        icon={Footprints}
        title={v.customerName ?? t('p9.vis.visit')}
        description={`${v.userName} · ${fmt.date(v.date)}${v.purposeCode ? ` · ${purposes.label(v.purposeCode)}` : ''}`}
        actions={
          <span className="flex flex-wrap items-center gap-1.5">
            <StateLabel code={v.status} labels={v.statusLabels} category={v.statusCategory} testId="p9-visit-state" />
            <Badge tone={v.source === 'UNPLANNED' ? 'violet' : 'neutral'}>{codeWord('visitSource', v.source)}</Badge>
            {/* P11-K75: as in the list — it stays on this day's list, but isn't counted for this day */}
            {v.moved && (
              <span data-testid="p11-visit-moved">
                <Badge tone="neutral">{t('p11.vis.moved')}</Badge>
              </span>
            )}
          </span>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <Card>
            <KeyValue
              items={[
                { label: t('p9.att.checkIn'), value: fmt.dateTime(v.checkInAt) },
                { label: t('p9.att.checkOut'), value: fmt.dateTime(v.checkOutAt) },
                { label: t('p9.vis.duration'), value: fmt.minutes(v.durationMin) },
                {
                  label: t('p9.vis.radius'),
                  value:
                    v.radiusResult === 'NO_FIX' ? (
                      <span data-testid="p10-visit-nofix-detail">{noFixText(v.noFixReason)}</span>
                    ) : v.radiusResult ? (
                      `${codeWord('radius', v.radiusResult)}${v.checkInDistanceM !== null ? ` · ${distanceText(v, fmt.meters)}` : ''}`
                    ) : (
                      '—'
                    ),
                },
                { label: t('p9.vis.productiveLabel'), value: v.productive === null ? '—' : v.productive ? t('p9.yes') : t('p9.no') },
                { label: t('p9.flags'), value: <FlagBadges flags={reviewOrder(v.flags)} max={8} /> },
                ...(v.unplannedApproval ? [{ label: t('p9.vis.unplannedApproval'), value: codeWord('req', v.unplannedApproval.status) }] : []),
                ...(v.missedReason ? [{ label: t('p9.vis.missedReason'), value: missed.label(v.missedReason) }] : []),
                ...(v.notes ? [{ label: t('p9.vis.notes'), value: v.notes }] : []),
              ]}
            />
          </Card>
          {v.positionsHidden && <PlacesHidden />}
          {(map.markers.length > 0 || checkIn) && (
            <div>
              <SimulatedMap
                markers={map.markers}
                circles={map.circles}
                height={280}
                seed={`visit-${v.id}`}
                compact
                legend={
                  <MapLegend
                    items={[
                      { key: 'cust', label: term.customer, color: MAP_COLORS.customer, shape: 'dot' },
                      { key: 'in', label: codeWord('visitEvent', 'CHECK_IN'), color: MAP_COLORS.route, shape: 'dot' },
                      { key: 'out', label: codeWord('visitEvent', 'CHECK_OUT'), color: MAP_COLORS.draft, shape: 'dot' },
                      ...(map.circles.length ? [{ key: 'radius', label: t('p9.vis.radius'), color: MAP_COLORS.fence, shape: 'dashed' as const }] : []),
                    ]}
                  />
                }
              />
              <p className="mt-1 text-xs text-ink-3">{t('p9.vis.mapA11y')}</p>
            </div>
          )}
          <Card>
            <h2 className="mb-2 text-sm font-semibold">{t('p9.vis.outcomes')}</h2>
            {v.outcomes.length ? (
              <ul className="space-y-1 text-sm">
                {v.outcomes.map((o) => (
                  <li key={o.code}>
                    <strong>{labelOf(o.labels, o.code)}</strong>
                    {o.value !== null && ` · ${fmt.num(o.value)}`}
                    {o.note && <span className="text-ink-2"> — {o.note}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">{t('p9.vis.noOutcomes')}</p>
            )}
          </Card>
          {v.form && (
            <Card data-testid="p9-visit-form">
              {/* Review UI L4: the form's own title; key and version stay in the tooltip. */}
              <h2 className="mb-2 text-sm font-semibold" title={t('p9.vis.form', { key: v.form.formKey, version: v.form.formVersion })}>
                {formTitle(v.form.schema)}
              </h2>
              <FormAnswers schema={v.form.schema} values={v.form.values} testId="p9-visit-answer" empty={t('p9.vis.formEmpty')} />
            </Card>
          )}
          <Card>
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <ImageIcon size={15} aria-hidden /> {t('p9.vis.evidence')}
            </h2>
            {v.evidence.length ? (
              <ul className="flex flex-wrap gap-2">
                {v.evidence.map((f) => (
                  <li key={f.id}>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={f.status !== 'READY'}
                      onClick={() => void viewFile(f.id, f.fileName ?? codeWord('purpose', f.purpose))}
                      aria-label={t('p9.vis.openFile', { name: f.fileName ?? f.purpose })}
                    >
                      {f.fileName ?? codeWord('purpose', f.purpose)}
                      {f.status !== 'READY' && ` · ${codeWord('file', f.status)}`}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">{t('p9.vis.noEvidence')}</p>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card data-testid="p9-visit-trail">
            <h2 className="mb-2 text-sm font-semibold">{t('p9.vis.trail')}</h2>
            {v.events.length ? (
              <Timeline
                items={v.events.map((e) => ({
                  id: e.id,
                  // Review UI M11: the state in words (the visit's own labels for its current state; no visit states read yet).
                  title: codeWord('visitEvent', e.kind) + (e.toState ? ` → ${stateWord(e.toState)}` : ''),
                  meta: [
                    fmt.dateTime(e.at),
                    e.clientAt && e.clientAt !== e.at ? t('p9.att.phoneTime', { time: fmt.time(e.clientAt) }) : null,
                    e.accuracyM !== null ? t('p9.accuracy', { m: e.accuracyM }) : null,
                    e.actorName ?? null,
                    codeWord('eventSource', e.source),
                  ]
                    .filter(Boolean)
                    .join(' · '),
                }))}
              />
            ) : (
              <p className="text-sm text-ink-3">{t('p9.vis.noEvents')}</p>
            )}
          </Card>
          <Card data-testid="p9-visit-history">
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <History size={15} aria-hidden /> {t('p9.vis.carryHistory')}
            </h2>
            {origin ? (
              <Timeline
                items={[
                  {
                    id: 'origin',
                    title: t('p9.vis.originally', { date: fmt.date(origin.date), name: origin.userName ?? '—' }),
                    meta: origin.reasonCode ? missed.label(origin.reasonCode) : undefined,
                    tone: 'neutral' as const,
                  },
                  ...origin.moves.map((m, i) => ({
                    id: `m${i}`,
                    title: `${codeWord('move', m.action)}${m.toDate ? ` → ${fmt.date(m.toDate)}` : ''}`,
                    meta: [fmt.dateTime(m.at), m.reasonCode ? missed.label(m.reasonCode) : null, reasonText(m.remark, m.systemReason)].filter(Boolean).join(' · '),
                    tone: 'amber' as const,
                  })),
                ]}
              />
            ) : (
              <p className="text-sm text-ink-3">{v.planItem ? t('p9.vis.noCarry') : t('p9.vis.notPlanned')}</p>
            )}
            {v.exception && paths.portal !== 'EMPLOYEE' && (
              <p className="mt-2 text-sm">
                <Link to={`${paths.exceptions}?id=${v.exception.id}`} className="font-medium text-brand-700 hover:underline">
                  {t('p9.vis.openException', { kind: codeWord('exception', v.exception.kind) })}
                </Link>
              </p>
            )}
          </Card>
          <Card>
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <Users size={15} aria-hidden /> {t('p9.vis.participants')}
            </h2>
            {v.participants.length ? (
              <ul className="space-y-1 text-sm">
                {v.participants.map((x) => (
                  <li key={x.userId}>
                    <strong>{x.name}</strong> · {codeWord('participant', x.role)}
                    {x.joinedAt && (
                      <span className="text-ink-3">
                        {' '}
                        · {fmt.time(x.joinedAt)}–{x.leftAt ? fmt.time(x.leftAt) : '…'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">{t('p9.vis.noParticipants')}</p>
            )}
          </Card>
          {v.followUps.length > 0 && (
            <Card>
              <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <MapPin size={15} aria-hidden /> {t('p9.vis.followUps')}
              </h2>
              <ul className="space-y-1 text-sm">
                {v.followUps.map((f, i) => (
                  <li key={f.id ?? `${f.kind}-${f.date}-${i}`}>
                    {f.kind === 'TASK' && f.id ? (
                      <Link to={`${paths.tasks}?task=${f.id}`} className="text-brand-700 hover:underline">
                        {codeWord('followUp', f.kind)}
                      </Link>
                    ) : (
                      codeWord('followUp', f.kind)
                    )}{' '}
                    · {fmt.date(f.date)}
                    {f.status ? ` · ${f.status}` : ''}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** The form's title when the schema carries one, else a neutral word (key and version stay in the tooltip). */
function formTitle(schema: unknown): string {
  const sc = schema && typeof schema === 'object' ? (schema as Record<string, unknown>) : {};
  const title = sc.title ?? sc.labels ?? sc.name;
  if (typeof title === 'string' && title) return title;
  if (title && typeof title === 'object') return labelOf(title as never, t('p9.vis.formFallback'));
  return t('p9.vis.formFallback');
}
