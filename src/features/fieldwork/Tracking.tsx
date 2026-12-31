/**
 * Phase 9 GPS tracking on the web (PHASE9_CONTRACT §5, A2.7 OA-16 / MG-03): the live map (simulated map adapter —
 * no map SDK key in this build) with the people list as its keyboard and screen-reader alternative, a person's day
 * timeline (filtered path, stops, visits, geofence events, gaps — the server filters; the web draws), compliance
 * (consent, permission, coverage, mock-location count), alerts and the location access audit. Every live / timeline
 * view is itself audited by the server. Tracking happens only inside working hours after consent (§5.1); people who
 * are not tracking show why.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Activity, AlertTriangle, BatteryLow, Map as MapIcon, MapPin, Route, ShieldCheck, ScrollText } from 'lucide-react';
import { formatList, t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { orgDayOf } from '@/lib/time';
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  EmptyState,
  FilterBar,
  Input,
  KeyValue,
  PageHeader,
  SearchInput,
  Select,
  SimulatedBadge,
  Tabs,
  Timeline as TimelineList,
  type Column,
} from '@/components/ui';
import { MapLegend, MAP_COLORS, SimulatedMap, type MapMarker, type MapPath } from '@/components/domain/SimulatedMap';
import { LoadingState, Pager, usePaged } from '@/features/platform/ui';
import { PersonSelect } from '@/features/orgcore/ui';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { apiConfig } from '@/api';
import { tenantAuth } from '@/auth';
import { byCode, placeOf } from '@/api/codes';
import type { Tone } from '@/types';
import { useGoogleMapsStatus, useMapSimulated } from '@/lib/googleMaps';
import { mapsApi } from '@/features/maps/api';
import { openLiveSocket } from '@/lib/liveSocket';
import { teamsApi } from '@/features/orgcore/api';
import { trackingApi } from './api';
import { ALERT_KINDS, TRACK_STATUSES, type ComplianceRow, type LivePosition, type Timeline, type TrackStatus, type TrackingAlert } from './schemas';
import { codeWord, Tile, useData, useFieldFormat, useP9 } from './ui';
import { visitsDoneText } from './visitsText';

export const TRACK_COLOR: Record<TrackStatus, string> = {
  LIVE: 'var(--color-emerald-600, #059669)',
  STALE: 'var(--color-amber-600, #d97706)',
  OFFLINE: 'var(--color-red-600, #dc2626)',
  // Review UI M8: GPS off has its own colour (not the offline red), so the legend never shows two red dots.
  GPS_OFF: 'var(--color-violet-600, #7c3aed)',
  NOT_TRACKING: 'var(--color-slate-400, #94a3b8)',
};
/** A person whose status this web does not know is drawn like somebody who is not tracked. */
const trackColor = (status: string) => byCode(TRACK_COLOR, status, TRACK_COLOR.NOT_TRACKING);
const TRACK_TONE = { LIVE: 'green', STALE: 'amber', OFFLINE: 'red', GPS_OFF: 'violet', NOT_TRACKING: 'neutral' } as const;
export function TrackBadge({ status }: { status: string }) {
  return (
    <Badge tone={byCode<Tone>(TRACK_TONE, status, 'neutral')} dot>
      {codeWord('track', status)}
    </Badge>
  );
}

/** §11.12 (UI M8): why someone shows no live position — the server's `notTrackingReason` in words (null = tracking). */
function whyOf(r: LivePosition): string | null {
  return r.notTrackingReason ? codeWord('trk.why', r.notTrackingReason) : null;
}

type Tab = 'live' | 'timeline' | 'compliance' | 'alerts' | 'audit';
export function TrackingPage({ compliance = false }: { compliance?: boolean }) {
  const p = useP9();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const all: [Tab, boolean][] = compliance
    ? [
        ['compliance', p.gpsCompliance],
        ['audit', p.auditView],
      ]
    : [
        ['live', p.gpsLive],
        ['timeline', p.gpsTimeline],
        ['alerts', p.gpsAlerts],
      ];
  const tabs = all.filter(([, ok]) => ok).map(([k]) => k);
  const simulated = useMapSimulated();
  const raw = params.get('tab') as Tab | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0];
  const [focus, setFocus] = useState<string | null>(params.get('user'));
  const openTimeline = (userId: string) => {
    setFocus(userId);
    setParams({ tab: 'timeline', user: userId }, { replace: true });
  };
  return (
    <>
      <PageHeader
        icon={compliance ? ShieldCheck : MapIcon}
        title={compliance ? t('p9.trk.complianceTitle') : t('p9.trk.title')}
        description={compliance ? t('p9.trk.complianceSubtitle') : t('p9.trk.subtitle', { employees: term.employees.toLowerCase() })}
        actions={simulated ? <SimulatedBadge label={t('p9.trk.simMap')} title={t('p9.trk.simMapHint')} /> : undefined}
      />
      {!tab ? (
        <DeniedState />
      ) : (
        <>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(k) => setParams({ tab: k }, { replace: true })}
            items={[
              { key: 'live', label: t('p9.trk.live'), icon: Activity, hidden: !tabs.includes('live') },
              { key: 'timeline', label: t('p9.trk.timeline'), icon: Route, hidden: !tabs.includes('timeline') },
              { key: 'alerts', label: t('p9.trk.alerts'), icon: AlertTriangle, hidden: !tabs.includes('alerts') },
              { key: 'compliance', label: t('p9.trk.compliance'), icon: ShieldCheck, hidden: !tabs.includes('compliance') },
              { key: 'audit', label: t('p9.trk.audit'), icon: ScrollText, hidden: !tabs.includes('audit') },
            ]}
          />
          {tab === 'live' && <LivePanel onTimeline={p.gpsTimeline ? openTimeline : undefined} />}
          {tab === 'timeline' && <TimelinePanel userId={focus} onUser={setFocus} />}
          {tab === 'alerts' && <AlertsPanel onTimeline={p.gpsTimeline ? openTimeline : undefined} />}
          {tab === 'compliance' && <CompliancePanel />}
          {tab === 'audit' && <AuditPanel />}
        </>
      )}
    </>
  );
}

/* ---------------- live (OA-16 / MG-03) ---------------- */
/**
 * Review L1: display-only emphasis thresholds (no business rule depends on them; the server's alerts and policies
 * decide what is a problem) — logged in DECISIONS_LOG.
 */
const LOW_BATTERY_PCT = 20;
const LOW_COVERAGE_PCT = 70;
/** Above this many people on the map, markers are grouped into clusters and names are hidden (review M6). */
const CLUSTER_ABOVE = 200;
/** Fallback refresh while the `/ws` socket is down (review H3); paused while the page is hidden. */
const LIVE_POLL_MS = 45_000;

/**
 * Review H3: live positions arrive on `/ws` (`tracking.subscribe { nodeId? }` → `tracking.position`) and are merged
 * into the rows; a poll every 45 s runs while the socket is not connected and the page is visible.
 */
function useLivePositions(filters: { nodeId?: string; teamId?: string }) {
  const res = useData(() => trackingApi.live(filters), [filters.nodeId, filters.teamId]);
  // Pushed positions belong to the server read they arrived on; a fresh read replaces them.
  const [pushed, setPushed] = useState<{ base: unknown; byUser: Record<string, Partial<LivePosition>> }>({ base: null, byUser: {} });
  const baseRef = useRef<unknown>(null);
  const [socketUp, setSocketUp] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const { reload } = res;
  useEffect(() => {
    baseRef.current = res.data;
    if (res.data) setUpdatedAt(new Date());
  }, [res.data]);
  useEffect(() => {
    if (apiConfig.mode !== 'live') return;
    const sock = openLiveSocket({
      baseUrl: apiConfig.baseUrl,
      token: () => tenantAuth.accessToken(),
      onStatus: setSocketUp,
      onConnect: (emit) => emit('tracking.subscribe', filters.nodeId ? { nodeId: filters.nodeId } : {}),
      onEvent: (name, payload) => {
        if (name !== 'tracking.position' || !payload || typeof payload !== 'object') return;
        const p = payload as { userId?: string; lat?: number; lng?: number; accuracyM?: number | null; recordedAt?: string; batteryPct?: number | null; isMock?: boolean; speedKmh?: number | null };
        if (typeof p.userId !== 'string' || typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
        const patch: Partial<LivePosition> = {
          lat: p.lat,
          lng: p.lng,
          accuracyM: p.accuracyM ?? null,
          recordedAt: p.recordedAt ?? null,
          batteryPct: p.batteryPct ?? null,
          isMock: Boolean(p.isMock),
          speedKmh: p.speedKmh ?? null,
          status: 'LIVE',
        };
        const base = baseRef.current;
        setPushed((cur) => ({ base, byUser: { ...(cur.base === base ? cur.byUser : {}), [p.userId!]: patch } }));
        setUpdatedAt(new Date());
      },
    });
    return () => sock.close();
  }, [filters.nodeId]);
  useEffect(() => {
    if (socketUp) return;
    const tick = () => {
      if (typeof document === 'undefined' || !document.hidden) reload();
    };
    const id = setInterval(tick, LIVE_POLL_MS);
    return () => clearInterval(id);
  }, [socketUp, reload]);
  const byUser = pushed.base === res.data ? pushed.byUser : null;
  const data = useMemo(() => (res.data && byUser ? res.data.map((r) => (byUser[r.userId] ? { ...r, ...byUser[r.userId] } : r)) : res.data), [res.data, byUser]);
  return { ...res, data, socketUp, updatedAt };
}

/** Groups placed people into grid cells (cluster markers) when there are too many to draw one by one. */
function clusterOf(placed: (LivePosition & { lat: number; lng: number })[], cells = 24) {
  const lats = placed.map((r) => r.lat);
  const lngs = placed.map((r) => r.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const dLat = (maxLat - minLat || 1e-6) / cells;
  const dLng = (maxLng - minLng || 1e-6) / cells;
  const groups = new Map<string, (LivePosition & { lat: number; lng: number })[]>();
  for (const r of placed) {
    const k = `${Math.min(cells - 1, Math.floor((r.lat - minLat) / dLat))}:${Math.min(cells - 1, Math.floor((r.lng - minLng) / dLng))}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()].map(([key, people]) => ({
    key,
    people,
    pos: { lat: people.reduce((a, r) => a + r.lat, 0) / people.length, lng: people.reduce((a, r) => a + r.lng, 0) / people.length },
  }));
}

export function LivePanel({ onTimeline }: { onTimeline?: (userId: string) => void }) {
  const fmt = useFieldFormat();
  const term = useTerm();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [teamId, setTeamId] = useState('');
  const [cluster, setCluster] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const teams = useData(() => teamsApi.list({ active: 'true' }), []);
  // Review M6: team (and node) narrow on the server; the status tiles count the whole team, so the status filter
  // and the name search stay a view filter (DECISIONS_LOG).
  const res = useLivePositions({ teamId: teamId || undefined });
  const rows = useMemo(
    () => (res.data ?? []).filter((r) => (!status || r.status === status) && (!cluster || cluster.includes(r.userId)) && (!q.trim() || r.userName.toLowerCase().includes(q.trim().toLowerCase()))),
    [res.data, status, q, cluster],
  );
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const counts = Object.fromEntries(TRACK_STATUSES.map((s) => [s, res.data!.filter((r) => r.status === s).length])) as Record<TrackStatus, number>;
  const placed = rows.filter((r): r is LivePosition & { lat: number; lng: number } => r.lat !== null && r.lng !== null);
  const many = placed.length > CLUSTER_ABOVE;
  const clusterMarkers: MapMarker[] = many
    ? clusterOf(placed).map((g) =>
        g.people.length === 1
          ? { id: g.people[0].userId, pos: g.pos, kind: 'person' as const, color: trackColor(g.people[0].status), title: g.people[0].userName, onClick: () => setSelected(g.people[0].userId) }
          : {
              id: `cluster-${g.key}`,
              pos: g.pos,
              kind: 'point' as const,
              text: String(g.people.length),
              color: MAP_COLORS.selected,
              title: t('p9.trk.clusterTitle', { n: g.people.length }),
              onClick: () => setCluster(g.people.map((x) => x.userId)),
            },
      )
    : [];
  const markers: MapMarker[] = many
    ? clusterMarkers
    : placed.map((r) => ({
        id: r.userId,
        pos: { lat: r.lat, lng: r.lng },
        kind: 'person',
        color: trackColor(r.status),
        // Review UI M8: names only on the selected person (labels overlap otherwise); every marker keeps its tooltip.
        label: selected === r.userId ? r.userName : undefined,
        title: `${r.userName} · ${codeWord('track', r.status)}${r.recordedAt ? ` · ${fmt.time(r.recordedAt)}` : ''}`,
        pulse: r.status === 'LIVE',
        faded: r.status === 'OFFLINE' || r.status === 'NOT_TRACKING',
        selected: selected === r.userId,
        accuracyM: selected === r.userId ? (r.accuracyM ?? undefined) : undefined,
        onClick: () => setSelected(r.userId),
      }));
  const sel = rows.find((r) => r.userId === selected) ?? null;
  const cols: Column<LivePosition>[] = [
    {
      key: 'name',
      header: t('p9.person'),
      cell: (r) => (
        <span>
          <span className="font-medium text-ink-1">{r.userName}</span>
          {r.nodeName && <span className="block text-xs text-ink-3">{r.nodeName}</span>}
        </span>
      ),
      sortValue: (r) => r.userName,
    },
    {
      key: 'status',
      header: t('p9.status'),
      cell: (r) => (
        <span className="flex flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-1">
            <TrackBadge status={r.status} />
            {r.isMock && <Badge tone="red">{codeWord('flag', 'MOCK_LOCATION')}</Badge>}
          </span>
          {whyOf(r) && (
            <span className="text-xs text-ink-3" data-testid="p9-trk-why">
              {whyOf(r)}
            </span>
          )}
        </span>
      ),
      sortValue: (r) => placeOf(TRACK_STATUSES, r.status),
    },
    { key: 'seen', header: t('p9.trk.lastSeen'), cell: (r) => (r.recordedAt ? fmt.dateTime(r.recordedAt) : '—'), sortValue: (r) => r.recordedAt ?? '' },
    { key: 'visit', header: t('p9.trk.nowAt'), cell: (r) => r.currentVisit?.customerName ?? '—', hideBelow: 'lg' },
    { key: 'visits', header: t('p9.trk.visits'), cell: (r) => visitsDoneText(r.visits, r.visits.done), hideBelow: 'md' },
    {
      key: 'battery',
      header: t('p9.trk.battery'),
      cell: (r) =>
        r.batteryPct === null ? (
          '—'
        ) : (
          <span className={`inline-flex items-center gap-1 ${r.batteryPct < LOW_BATTERY_PCT ? 'text-red-700' : ''}`}>
            {r.batteryPct < LOW_BATTERY_PCT && <BatteryLow size={14} aria-hidden />}
            {fmt.pct(r.batteryPct)}
          </span>
        ),
      hideBelow: 'md',
    },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1">
          {r.lat !== null && (
            <Button size="xs" variant="ghost" onClick={() => setSelected(r.userId)} aria-pressed={selected === r.userId} aria-label={t('p9.trk.showOnMap', { name: r.userName })}>
              <MapPin size={14} aria-hidden />
            </Button>
          )}
          {onTimeline && (
            <Button size="xs" variant="secondary" onClick={() => onTimeline(r.userId)} aria-label={t('p9.trk.timelineOf', { name: r.userName })} data-testid="p9-trk-open-timeline">
              {t('p9.trk.timeline')}
            </Button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div data-testid="p9-trk-live">
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {TRACK_STATUSES.map((s) => (
          <Tile
            key={s}
            label={codeWord('track', s)}
            value={counts[s]}
            active={status === s}
            onClick={() => setStatus(status === s ? '' : s)}
            testId={`p9-trk-tile-${s}`}
            tone={(s === 'OFFLINE' || s === 'GPS_OFF') && counts[s] ? 'red' : undefined}
          />
        ))}
      </div>
      <FilterBar
        right={
          <span className="flex items-center gap-2">
            <span className="text-xs text-ink-3" data-testid="p9-trk-updated" aria-live="polite">
              {res.updatedAt ? t(res.socketUp ? 'p9.trk.updatedLive' : 'p9.trk.updatedAt', { time: fmt.time(res.updatedAt.toISOString()) }) : ''}
            </span>
            <Button size="sm" variant="ghost" onClick={res.reload}>
              {t('p9.refresh')}
            </Button>
          </span>
        }
      >
        <SearchInput value={q} onChange={setQ} placeholder={t('p9.searchPerson', { employee: term.employee.toLowerCase() })} className="w-56" />
        <Select
          value={teamId}
          onChange={(v) => {
            setTeamId(v);
            setCluster(null);
          }}
          options={[{ value: '', label: t('p9.trk.allTeams') }, ...(teams.data ?? []).map((x) => ({ value: x.id, label: x.name }))]}
          aria-label={t('p9.trk.team')}
          data-testid="p9-trk-team"
        />
        {cluster && (
          <Button size="sm" variant="ghost" onClick={() => setCluster(null)} data-testid="p9-trk-cluster-clear">
            {t('p9.trk.clusterClear', { n: cluster.length })}
          </Button>
        )}
      </FilterBar>
      {res.data.length === 0 ? (
        <EmptyState icon={MapIcon} title={t('p9.trk.nobody')} description={t('p9.trk.nobodyHint')} />
      ) : (
        // Review UI H6: map above the table below 2xl, so the table (and its Timeline buttons) always has the full width.
        <div className="grid gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="p9-trk-layout">
          <div className="min-w-0">
            <SimulatedMap
              markers={markers}
              height={440}
              seed="live"
              showLabels={!many}
              legend={<MapLegend items={TRACK_STATUSES.map((s) => ({ key: s, label: codeWord('track', s), color: TRACK_COLOR[s], shape: 'dot' as const }))} />}
            />
            <p className="mt-1 text-xs text-ink-3">{t('p9.trk.mapA11y', { placed: placed.length, total: rows.length })}</p>
            {many && <p className="mt-1 text-xs text-ink-3">{t('p9.trk.clustered', { n: CLUSTER_ABOVE })}</p>}
            {sel && (
              <Card className="mt-3" data-testid="p9-trk-selected">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{sel.userName}</h3>
                  <TrackBadge status={sel.status} />
                </div>
                <KeyValue
                  items={[
                    { label: t('p9.trk.lastSeen'), value: sel.recordedAt ? fmt.dateTime(sel.recordedAt) : '—' },
                    { label: t('p9.accuracyLabel'), value: fmt.meters(sel.accuracyM) },
                    { label: t('p9.trk.speed'), value: sel.speedKmh !== null ? t('p9.trk.kmh', { v: fmt.num(sel.speedKmh) }) : '—' },
                    { label: t('p9.trk.attendance'), value: codeWord('attState', sel.attendanceState) },
                    { label: t('p9.trk.nowAt'), value: sel.currentVisit?.customerName ?? '—' },
                  ]}
                />
              </Card>
            )}
          </div>
          <div className="min-w-0 overflow-x-auto">
            <DataTable rows={rows} columns={cols} rowKey={(r) => r.userId} pageSize={25} emptyTitle={t('p9.trk.noMatch')} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- timeline ---------------- */
export function TimelinePanel({ userId, onUser }: { userId: string | null; onUser: (id: string | null) => void }) {
  const fmt = useFieldFormat();
  const [date, setDate] = useState(orgDayOf());
  const [name, setName] = useState<string | null>(null);
  const res = useData(userId ? () => trackingApi.timeline({ userId, date }) : null, [userId, date]);
  const d = res.data;
  // Google's terms: a line made by Google Roads is drawn on a Google map only.
  const onGoogle = useGoogleMapsStatus() === 'ready';
  const askRoads = onGoogle && !!userId && d?.userId === userId && d.date === date && date < orgDayOf() && d.points.length > 1;
  // the answer keeps its person and day: while the next one is on its way (or fails) the old one must not be drawn there
  const roads = useData(askRoads ? async () => ({ userId, date, line: await mapsApi.roadPath({ userId, date }) }) : null, [askRoads, userId, date]);
  const road = askRoads && roads.data?.userId === userId && roads.data.date === date ? roads.data.line : undefined;
  const map = useMemo(() => {
    if (!d) return null;
    const line: MapPath[] = (road?.status === 'READY' ? road.segments : []).map((s, i) => ({ id: `road-${i}`, points: s.points, color: MAP_COLORS.route, width: 3, dashed: s.kind === 'RECORDED' }));
    const recorded: MapPath[] =
      d.points.length > 1 ? [{ id: 'path', points: d.points.map((p) => ({ lat: p.lat, lng: p.lng })), color: line.length ? MAP_COLORS.draft : MAP_COLORS.route, width: line.length ? 1 : 3 }] : [];
    const paths: MapPath[] = [...recorded, ...line]; // the recorded track stays visible, thin, under the line on roads
    const markers: MapMarker[] = [
      ...d.stops.map((s, i) => ({
        id: `stop-${i}`,
        pos: { lat: s.lat, lng: s.lng },
        kind: 'stop' as const,
        color: MAP_COLORS.draft,
        text: String(i + 1),
        title: `${fmt.time(s.from)}–${fmt.time(s.to)} · ${fmt.minutes(s.durationMin)}${s.customerName ? ` · ${s.customerName}` : ''}`,
      })),
      ...d.visits
        .filter((v) => v.lat !== null && v.lng !== null)
        .map((v) => ({
          id: `visit-${v.visitId}`,
          pos: { lat: v.lat!, lng: v.lng! },
          kind: 'customer' as const,
          color: MAP_COLORS.customer,
          label: v.customerName ?? undefined,
          title: `${v.customerName ?? ''} · ${fmt.time(v.checkInAt)}`,
        })),
      ...d.points
        .filter((p) => p.mock)
        .map((p, i) => ({ id: `mock-${i}`, pos: { lat: p.lat, lng: p.lng }, kind: 'point' as const, color: 'var(--color-red-600, #dc2626)', title: codeWord('flag', 'MOCK_LOCATION') })),
    ];
    return { paths, markers, onRoads: line.length > 0 };
  }, [d, fmt, road]);
  const events = useMemo(() => {
    if (!d) return [];
    type Ev = { id: string; at: string; title: string; meta?: string; tone?: 'green' | 'amber' | 'red' | 'blue' | 'neutral' };
    const out: Ev[] = [];
    if (d.attendance?.checkInAt) out.push({ id: 'in', at: d.attendance.checkInAt, title: t('p9.att.checkIn'), tone: 'green' });
    if (d.attendance?.checkOutAt) out.push({ id: 'out', at: d.attendance.checkOutAt, title: t('p9.att.checkOut'), tone: 'neutral' });
    // UI review L1: with the start-field-work step the tracked window opens here, not at check-in.
    const fieldWorkAt = d.attendance?.fieldWorkStartedAt;
    if (fieldWorkAt) out.push({ id: 'fw', at: fieldWorkAt, title: t('p9.attEvent.FIELD_WORK_STARTED'), meta: t('p10.trk.fieldWorkMeta'), tone: 'green' });
    d.stops.forEach((s, i) => out.push({ id: `s${i}`, at: s.from, title: t('p9.trk.stopN', { n: i + 1, min: fmt.minutes(s.durationMin) }), meta: s.customerName ?? undefined, tone: 'amber' }));
    d.visits.forEach(
      (v) =>
        v.checkInAt &&
        out.push({
          id: `v${v.visitId}`,
          at: v.checkInAt,
          title: t('p9.trk.visitAt', { customer: v.customerName ?? '—' }),
          meta: v.distanceFromCustomerM !== null ? t('p9.trk.fromCustomer', { d: fmt.meters(v.distanceFromCustomerM) }) : undefined,
          tone: 'blue',
        }),
    );
    d.geofenceEvents.forEach((g, i) => out.push({ id: `g${i}`, at: g.at, title: `${codeWord('fenceEvent', g.kind)}${g.name ? ` · ${g.name}` : ''}`, tone: 'neutral' }));
    d.gaps.forEach((g, i) => out.push({ id: `gap${i}`, at: g.from, title: t('p9.trk.gap', { from: fmt.time(g.from), to: fmt.time(g.to) }), meta: codeWord('gap', g.reason), tone: 'red' }));
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }, [d, fmt]);
  return (
    <div data-testid="p9-trk-timeline">
      <FilterBar>
        <div className="w-full sm:w-auto sm:min-w-[22rem]">
          <PersonSelect
            label={t('p9.person')}
            value={userId}
            name={name ?? d?.userName ?? null}
            allowNone={false}
            onChange={(id, n) => {
              onUser(id);
              setName(n);
            }}
            testId="p9-trk-person"
          />
        </div>
        <Input
          type="date"
          value={date}
          max={orgDayOf()}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          aria-label={t('p9.date')}
          inputSize="sm"
          className="w-40"
          data-testid="p9-trk-date"
        />
      </FilterBar>
      {!userId ? (
        <EmptyState icon={Route} title={t('p9.trk.pickPerson')} description={t('p9.trk.pickPersonHint')} />
      ) : res.error && !d ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !d || !map ? (
        <LoadingState />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div>
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Tile label={t('p9.trk.distance')} value={fmt.km(d.distanceKm)} testId="p9-trk-distance" />
              <Tile label={t('p9.trk.stops')} value={d.stops.length} />
              <Tile label={t('p9.trk.visits')} value={d.visits.length} />
              <Tile label={t('p9.trk.points')} value={`${d.filteredCount}/${d.rawCount}`} />
            </div>
            {d.points.length > 0 && d.rawCount > d.filteredCount && (
              <p className="mb-3 text-xs text-ink-3" data-testid="p9-trk-dropped">
                {droppedParts(d, fmt)}
              </p>
            )}
            {d.points.length === 0 ? (
              <EmptyState
                icon={Route}
                title={t('p9.trk.noPoints')}
                // locations arrived but the distance filter left every one out: the answer says why (139192a)
                description={d.rawCount > 0 ? <DroppedWhy d={d} fmt={fmt} /> : t('p9.trk.noPointsHint')}
              />
            ) : (
              <>
                <SimulatedMap
                  markers={map.markers}
                  paths={map.paths}
                  height={420}
                  seed={`tl-${userId}`}
                  legend={
                    <MapLegend
                      items={[
                        { key: 'path', label: t(map.onRoads ? 'maps.road.road' : 'p9.trk.path'), color: MAP_COLORS.route, shape: 'area' },
                        ...(map.onRoads ? [{ key: 'recorded', label: t('maps.road.recorded'), color: MAP_COLORS.draft, shape: 'area' as const }] : []),
                        { key: 'stop', label: t('p9.trk.stop'), color: MAP_COLORS.draft, shape: 'stop' },
                        { key: 'visit', label: t('p9.trk.visit'), color: MAP_COLORS.customer, shape: 'dot' },
                      ]}
                    />
                  }
                />
                {road && (map.onRoads || road.status === 'PENDING' || road.status === 'FAILED' || road.status === 'LIMIT') && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2" role="status" data-testid="road-line" data-status={road.status}>
                    <span>{map.onRoads ? t('maps.road.note') : t(`maps.road.${road.status as 'PENDING' | 'FAILED' | 'LIMIT'}`)}</span>
                    {map.onRoads && road.simulated && <Badge tone="amber">{t('maps.road.simulated')}</Badge>}
                    {road.status === 'PENDING' && (
                      <Button size="xs" loading={roads.loading} onClick={roads.reload}>
                        {t('maps.road.again')}
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <Card>
            <h3 className="mb-2 text-sm font-semibold">{t('p9.trk.dayEvents', { date: fmt.date(d.date) })}</h3>
            {events.length ? (
              <TimelineList items={events.map((e) => ({ id: e.id, title: e.title, meta: [fmt.time(e.at), e.meta].filter(Boolean).join(' · '), tone: e.tone }))} />
            ) : (
              <p className="text-sm text-ink-3">{t('p9.trk.noEvents')}</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/* ---------------- alerts ---------------- */
function AlertsPanel({ onTimeline }: { onTimeline?: (userId: string) => void }) {
  const fmt = useFieldFormat();
  const [kind, setKind] = useState('');
  const list = usePaged((pg) => trackingApi.alerts({ kind: kind || undefined, page: pg, pageSize: 25 }), [kind]);
  const cols: Column<TrackingAlert>[] = [
    { key: 'at', header: t('p9.trk.when'), cell: (r) => fmt.dateTime(r.startedAt) },
    { key: 'who', header: t('p9.person'), cell: (r) => <span className="font-medium text-ink-1">{r.userName ?? '—'}</span> },
    { key: 'kind', header: t('p9.trk.alertKind'), cell: (r) => <Badge tone={r.kind === 'MOCK_LOCATION' ? 'red' : 'amber'}>{codeWord('alert', r.kind)}</Badge> },
    {
      key: 'until',
      header: t('p9.trk.until'),
      cell: (r) => (r.open ? t('p9.trk.ongoing') : `${fmt.time(r.endedAt)}${r.durationMinutes !== null ? ` · ${fmt.minutes(r.durationMinutes)}` : ''}`),
      hideBelow: 'md',
    },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) =>
        onTimeline ? (
          <Button size="xs" variant="secondary" onClick={() => onTimeline(r.userId)} aria-label={t('p9.trk.timelineOf', { name: r.userName ?? '' })}>
            {t('p9.trk.timeline')}
          </Button>
        ) : null,
    },
  ];
  return (
    <div data-testid="p9-trk-alerts">
      <FilterBar>
        <Select
          value={kind}
          onChange={setKind}
          options={[{ value: '', label: t('p9.trk.allKinds') }, ...ALERT_KINDS.map((k) => ({ value: k, label: codeWord('alert', k) }))]}
          aria-label={t('p9.trk.alertKind')}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={AlertTriangle} title={t('p9.trk.noAlerts')} description={t('p9.trk.noAlertsHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
    </div>
  );
}

/* ---------------- compliance (OA-15/16) ---------------- */
function CompliancePanel() {
  const fmt = useFieldFormat();
  const [date, setDate] = useState(orgDayOf());
  const list = usePaged((pg) => trackingApi.compliance({ date, page: pg, pageSize: 50 }), [date]);
  const cols: Column<ComplianceRow>[] = [
    {
      key: 'who',
      header: t('p9.person'),
      cell: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <span className="font-medium text-ink-1">{r.userName}</span>
          {/* UI review M1: below lg the Dropped column is hidden, so the gap shows with the person. */}
          {r.droppedOnDevice > 0 && (
            <span className="text-xs font-medium text-amber-800 lg:hidden" data-testid="p10-trk-dropped-inline">
              {t('p10.trk.droppedShort', { n: fmt.num(r.droppedOnDevice) })}
            </span>
          )}
        </span>
      ),
    },
    { key: 'consent', header: t('p9.trk.consent'), cell: (r) => <Badge tone={r.consent === 'ACCEPTED' ? 'green' : r.consent === 'NEVER' ? 'red' : 'amber'}>{codeWord('consent', r.consent)}</Badge> },
    { key: 'version', header: t('p9.trk.consentVersion'), cell: (r) => r.acceptedVersion ?? '—', hideBelow: 'lg' },
    { key: 'perm', header: t('p9.trk.permission'), cell: (r) => codeWord('locPerm', r.permission), hideBelow: 'md' },
    { key: 'tracked', header: t('p9.trk.tracked'), cell: (r) => `${fmt.minutes(r.trackedMinutes)} / ${fmt.minutes(r.expectedMinutes)}`, hideBelow: 'sm' },
    {
      key: 'coverage',
      header: t('p9.trk.coverage'),
      cell: (r) => <span className={r.coveragePct !== null && r.coveragePct < LOW_COVERAGE_PCT ? 'font-semibold text-red-700' : ''}>{fmt.pct(r.coveragePct)}</span>,
      align: 'right',
    },
    { key: 'mock', header: t('p9.trk.mockCount'), cell: (r) => (r.mockCount ? <Badge tone="red">{r.mockCount}</Badge> : '0'), align: 'right' },
    // Phase 10 §11.4 (D-9): points the phone had to drop from its full buffer — a visible gap, never a silent one. The
    // day's location sources ride on the cell's title (one narrow column keeps the table inside the page).
    {
      key: 'dropped',
      header: t('p10.trk.dropped'),
      cell: (r) => {
        const sources = r.providers.length ? `${t('p10.trk.providers')}: ${r.providers.map((x) => codeWord('locProvider', x)).join(', ')}` : undefined;
        return r.droppedOnDevice ? (
          <span title={sources} data-testid="p10-trk-dropped">
            <Badge tone="amber">{fmt.num(r.droppedOnDevice)}</Badge>
          </span>
        ) : (
          <span title={sources}>0</span>
        );
      },
      align: 'right',
      hideBelow: 'lg',
    },
  ];
  return (
    <div data-testid="p9-trk-compliance">
      <Callout tone="info" className="mb-3">
        {t('p9.trk.consentHint')}
      </Callout>
      {/* M1: the meaning of dropped points (and the day's location sources) in visible text, not a hover title. */}
      {list.data && list.data.rows.some((r) => r.droppedOnDevice > 0) && (
        <div data-testid="p10-trk-dropped-callout">
          <Callout tone="warning" className="mb-3" title={t('p10.trk.dropped')}>
            {t('p10.trk.droppedHint')}{' '}
            {(() => {
              const sources = [...new Set(list.data.rows.flatMap((r) => r.providers))];
              return sources.length ? `${t('p10.trk.providers')}: ${sources.map((x) => codeWord('locProvider', x)).join(', ')}.` : '';
            })()}
          </Callout>
        </div>
      )}
      <FilterBar>
        <Input type="date" value={date} max={orgDayOf()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label={t('p9.date')} inputSize="sm" className="w-40" />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('p9.trk.noCompliance')} description={t('p9.trk.noComplianceHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.userId} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
    </div>
  );
}

/* ---------------- access audit ---------------- */
function AuditPanel() {
  const fmt = useFieldFormat();
  const list = usePaged((pg) => trackingApi.accessAudit({ page: pg, pageSize: 25 }), []);
  return (
    <div data-testid="p9-trk-audit">
      <p className="mb-3 text-sm text-ink-2">{t('p9.trk.auditHint')}</p>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            rowKey={(r) => r.id}
            pageSize={100}
            sortMode="none"
            emptyTitle={t('p9.trk.noAudit')}
            columns={[
              { key: 'at', header: t('p9.trk.when'), cell: (r) => fmt.dateTime(r.at) },
              { key: 'actor', header: t('p9.trk.viewer'), cell: (r) => r.actorName ?? '—' },
              { key: 'kind', header: t('p9.trk.viewKind'), cell: (r) => codeWord('access', r.kind) },
              { key: 'subject', header: t('p9.trk.subject'), cell: (r) => r.subjectName ?? tn('p9.trk.people', r.subjects), hideBelow: 'sm' },
              {
                key: 'range',
                header: t('p9.trk.range'),
                cell: (r) => (r.rangeFrom ? `${fmt.dateTime(r.rangeFrom)}${r.rangeTo && r.rangeTo !== r.rangeFrom ? ` – ${fmt.dateTime(r.rangeTo)}` : ''}` : '—'),
                hideBelow: 'lg',
              },
              { key: 'channel', header: t('p9.trk.channel'), cell: (r) => codeWord('loginChannel', r.channel), hideBelow: 'md' },
            ]}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
    </div>
  );
}

/**
 * Why positions were left out of the route (server 139192a): each position under one reason (mock, accuracy, jump).
 * The limit is named only when it is known for the day (`accuracyLimitM`) and accuracy was the only reason.
 */
function droppedParts(d: Timeline, fmt: { num: (n: number) => string }): string {
  const { lowAccuracy, mock, jump } = d.dropped;
  const parts = [
    lowAccuracy ? tn('p9.trk.dropped.lowAccuracy', lowAccuracy, { n: fmt.num(lowAccuracy) }) : null,
    mock ? tn('p9.trk.dropped.mock', mock, { n: fmt.num(mock) }) : null,
    jump ? tn('p9.trk.dropped.jump', jump, { n: fmt.num(jump) }) : null,
  ].filter((x): x is string => !!x);
  return parts.length ? t('p9.trk.dropped.list', { parts: formatList(parts) }) : '';
}

function DroppedWhy({ d, fmt }: { d: Timeline; fmt: { num: (n: number) => string } }) {
  const n = fmt.num(d.rawCount);
  if (d.accuracyLimitM !== null && d.dropped.lowAccuracy === d.rawCount) return <>{tn('p9.trk.noUsablePoints.accuracy', d.rawCount, { n, limit: fmt.num(d.accuracyLimitM) })}</>;
  const why = droppedParts(d, fmt);
  return (
    <>
      {tn('p9.trk.noUsablePoints', d.rawCount, { n })}
      {why && <span className="mt-1 block">{why}</span>}
    </>
  );
}
