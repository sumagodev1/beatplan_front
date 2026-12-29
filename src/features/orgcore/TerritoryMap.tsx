/**
 * OA-09 Territory tree + map (PHASE7_CONTRACT §11.4) on the API: browse the TERRITORY tree level by level (the hierarchy
 * nodes API), see the level's boundaries (`GET /admin/territories/boundaries`), the selected node's customers and
 * geofences on the map, and edit the boundary three ways — draw on the map, type coordinates ("lat, lng" per line, the
 * keyboard alternative), or import one GeoJSON / KML shape (checked in the browser with the server's rules, saved as
 * GEOJSON / KML / DRAWN; the server validates again and answers non-blocking warnings: outside the parent, overlapping a
 * sibling). Versions and the boundary history are shown; "Find a point" lists the territories and geofences containing
 * a coordinate. Circle geofences (50–5,000 m) can be added by coordinates or a map click, area geofences drawn like a
 * boundary. The map is the dev simulated map (no tiles, no keys).
 *
 * UI review fixes: the level path lives in the URL (`parent`, trail read from the node's breadcrumb) with a search per
 * level; a boundary is checked by the server (dry-run import: issues, OUTSIDE_PARENT / OVERLAPS_SIBLING warnings) and
 * the customers left outside are counted before the reason dialog; drawn / existing shapes can be edited point by
 * point (drag, or the point list with remove buttons); a legend explains the map by shape and pattern; geofence
 * deletion shows what changes first.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronRight, Circle as CircleIcon, Crosshair, FileUp, Hexagon, History, Keyboard, Map as MapIcon, MousePointer2, PenLine, Save, Trash2, Undo2, Users, X } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import type { LatLng } from '@/types';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, ListRow, NumberInput, PageHeader, SearchInput, SimulatedBadge, Textarea } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog, useDebounced, useDialog } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { MAP_COLORS, MapLegend, SimulatedMap, type LegendItem, type MapCircle, type MapMarker, type MapPolygon } from '@/components/domain/SimulatedMap';
import { hierarchyApi } from '@/features/hierarchy/api';
import { TERRITORY_TREE, type HNode } from '@/features/hierarchy/schemas';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { useMapSimulated } from '@/lib/googleMaps';
import { toast } from '@/store/toast';
import { customersApi, geofencesApi, territoryApi } from './api';
import { checkGeometry, openRing, outerRings, parseBoundaryFile, parseCoordinateLines, pointInGeometry, polygonFromPoints, ringText, vertexCount, type Issue } from './geo';
import { GEOFENCE_RADIUS_M, type Coded, type Geofence, type Geometry, type LocateResult, type TerritoryBoundaryListItem } from './schemas';
import { readFile, useOrgFormat, useP7 } from './ui';

type Draft = { geometry: Geometry | null; source: 'DRAWN' | 'GEOJSON' | 'KML' | 'CLEAR'; kml?: string; issues: Issue[] };
const fill = (text: string, params: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, k: string) => (Array.isArray(params[k]) ? (params[k] as unknown[]).join(', ') : String(params[k] ?? '')));
/** A shape issue (§11.4 code + params) in words. */
export const geoIssueText = (i: { code: string; params?: Record<string, unknown> }) => {
  const key = `p7.geo.issue.${i.code}`;
  return t(key as MessageKey) === key ? i.code : fill(t(key as MessageKey), i.params ?? {});
};
/** A boundary warning (OUTSIDE_PARENT / OVERLAPS_SIBLING) in words. */
export const geoWarningText = (w: Coded) => {
  const key = `p7.geo.warn.${w.code}`;
  return t(key as MessageKey) === key ? w.code : fill(t(key as MessageKey), w.params);
};
/** Where a boundary came from, in words (unknown sources never show a raw key — UI review L8). */
export const boundarySourceLabel = (source: string) => {
  const key = `p7.map.source.${source}`;
  return t(key as MessageKey) === key ? t('p7map.source.unknown') : t(key as MessageKey);
};
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export default function TerritoryMapPage() {
  const simulated = useMapSimulated();
  const p = useP7();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const parentId = params.get('parent');
  const selId = params.get('node');
  const setParam = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 300);
  const nodesPage = useStudioCached(`p7-terr:${parentId ?? 'root'}:${dq}`, () => hierarchyApi.nodes(TERRITORY_TREE, { ...(parentId ? { parentId } : { root: true }), search: dq || undefined }, 1, 200), p.territoryView);
  const nodes = { ...nodesPage, data: nodesPage.data?.rows };
  // Code review M5: only the boundaries of the nodes drawn at this level are kept (paging followed, capped notice).
  const levelIds = useMemo(() => new Set((nodesPage.data?.rows ?? []).map((n) => n.id)), [nodesPage.data]);
  const levelKey = useMemo(() => [...levelIds].sort().join(','), [levelIds]);
  const bounds = useStudioCached(`p7-terr-bounds:${parentId ?? 'root'}:${levelKey}`, () => territoryApi.boundaries({ ...(parentId ? { rootNodeId: parentId } : {}), nodeIds: levelIds }), p.territoryView && Boolean(nodesPage.data));
  // UI review L3: the path is the URL's `parent` node and its ancestors, so a reload or a shared link keeps it.
  const trailRes = useStudioCached(`p7-terr-trail:${parentId ?? ''}`, () => hierarchyApi.node(parentId!).then((n) => [...n.breadcrumb.map((c) => ({ id: c.id, name: c.name })), { id: n.id, name: n.name }]), p.territoryView && Boolean(parentId));
  const trail = parentId ? (trailRes.data ?? []) : [];
  const sel = nodes.data?.find((n) => n.id === selId) ?? null;
  const byNode = useMemo(() => new Map((bounds.data?.rows ?? []).map((b) => [b.nodeId, b])), [bounds.data]);
  if (!p.territoryView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'territory.node.view' } }} />;
  const open = (n: HNode) => {
    setQ('');
    setParam({ parent: n.id, node: null, q: null });
  };
  const up = (i: number) => {
    setQ('');
    setParam({ parent: i === 0 ? null : (trail[i - 1]?.id ?? null), node: null, q: null });
  };
  const error = nodes.error ?? bounds.error;
  return (
    <>
      <PageHeader
        icon={MapIcon}
        title={t('p7.map.title')}
        description={t('p7.map.subtitle')}
        badge={simulated && <SimulatedBadge label={t('p7.map.simulated')} title={t('p7.map.simulatedHint')} />}
        breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: t('p7.map.title') }]}
      />
      <nav aria-label={t('p7.map.path')} className="mb-3 flex flex-wrap items-center gap-1 text-[13px]" data-testid="p7-map-trail">
        <button type="button" className="rounded px-1.5 py-0.5 font-medium text-brand-700 hover:bg-mint" onClick={() => up(0)}>
          {t('p7.map.top')}
        </button>
        {trail.map((x, i) => (
          <span key={x.id} className="flex items-center gap-1">
            <ChevronRight size={13} aria-hidden className="text-ink-4" />
            <button type="button" className="rounded px-1.5 py-0.5 font-medium text-brand-700 hover:bg-mint" onClick={() => up(i + 1)} aria-current={i === trail.length - 1 ? 'location' : undefined}>
              {x.name}
            </button>
          </span>
        ))}
      </nav>
      {error && (!nodes.data || !bounds.data) ? (
        <ErrorState
          error={error}
          onRetry={() => {
            nodesPage.reload();
            bounds.reload();
          }}
        />
      ) : !nodes.data || !bounds.data ? (
        <LoadingState />
      ) : nodes.data.length === 0 && !dq ? (
        <EmptyState icon={MapIcon} title={t('p7.map.empty')} action={<Link to="/org/territories" className="text-brand-700 underline underline-offset-2">{t('p7.map.openTree')}</Link>} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
          <div className="space-y-3">
            <Card padded={false}>
              <div className="border-b border-line p-2">
                <SearchInput
                  value={q}
                  onChange={(v) => {
                    setQ(v);
                    setParam({ q: v.trim() || null });
                  }}
                  placeholder={t('p7map.levelSearch')}
                  className="w-full"
                />
              </div>
              {bounds.data?.capped && (
                <p className="border-b border-line px-3 py-1.5 text-xs text-amber-800" data-testid="p7-map-bounds-capped">
                  {t('p7map.boundsCapped')}
                </p>
              )}
              {nodesPage.data && nodesPage.data.total > nodes.data.length && (
                <p className="border-b border-line px-3 py-1.5 text-xs text-ink-3" data-testid="p7-map-level-capped">
                  {t('p7map.levelCapped', { shown: nodes.data.length, total: nodesPage.data.total })}
                </p>
              )}
              {nodes.data.length === 0 && <p className="px-3 py-3 text-sm text-ink-3">{t('p7.map.empty')}</p>}
              <ul aria-label={term.territories} data-testid="p7-map-nodes">
                {nodes.data.map((n) => (
                  <li key={n.id} className="flex items-center border-b border-line last:border-0">
                    <ListRow
                      className="flex-1"
                      active={n.id === selId}
                      onClick={() => setParam({ node: n.id })}
                      title={n.name}
                      subtitle={`${n.code}${n.childCount ? ` · ${t('p7.map.children', { n: n.childCount })}` : ''}`}
                      right={byNode.has(n.id) ? <Badge tone="green">{t('p7.map.hasBoundary')}</Badge> : <Badge>{t('p7.map.noBoundary')}</Badge>}
                    />
                    {n.childCount > 0 && <Button size="xs" variant="ghost" icon={ChevronRight} onClick={() => open(n)} aria-label={t('p7.map.openChildren', { name: n.name })} className="mr-1" />}
                  </li>
                ))}
              </ul>
            </Card>
            <LocateCard />
          </div>
          <NodeWorkspace
            key={`${sel?.id ?? 'none'}:${byNode.get(sel?.id ?? '')?.version ?? 0}`}
            nodes={nodes.data}
            byNode={byNode}
            sel={sel}
            canEdit={p.territoryManage}
            canFence={p.geofenceManage}
            canSeeFences={p.geofenceView}
            onSaved={() => invalidateStudio()}
          />
        </div>
      )}
    </>
  );
}

/** "Which territories / geofences contain this point?" (`GET /admin/territories/locate`). */
function LocateCard() {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [res, setRes] = useState<LocateResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const ok = lat.trim() !== '' && lng.trim() !== '' && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await territoryApi.locate(Number(lat), Number(lng)));
    } catch (e) {
      setRes(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="p7-map-locate">
      <h3 className="mb-2 flex items-center gap-1.5 text-[15px] font-semibold text-ink-1">
        <Crosshair size={15} aria-hidden /> {t('p7.map.locate')}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('p7.fence.lat')}>
          <Input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} data-testid="p7-locate-lat" />
        </Field>
        <Field label={t('p7.fence.lng')}>
          <Input inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} data-testid="p7-locate-lng" />
        </Field>
      </div>
      <Button size="sm" className="mt-2" loading={busy} disabled={!ok} onClick={go} data-testid="p7-locate-go">
        {t('p7.map.locateGo')}
      </Button>
      <ActionError error={error} />
      {res && (
        <div className="mt-2 text-[13px]" data-testid="p7-locate-result">
          {res.nodes.length === 0 && res.geofences.length === 0 ? (
            <p className="text-ink-3">{t('p7.map.locateNone')}</p>
          ) : (
            <ul className="space-y-0.5">
              {res.nodes.map((n) => (
                <li key={n.nodeId}>
                  {n.name} <span className="text-ink-3">· {n.code}</span>
                </li>
              ))}
              {res.geofences.map((g) => (
                <li key={g.id}>
                  {t('p7.map.locateFence', { name: g.name })}
                  {g.distanceM !== null ? <span className="text-ink-3"> · {t('p7.map.locateDistance', { m: g.distanceM })}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

type Check = { loading: boolean; error: unknown; issues: Coded[]; warnings: Coded[]; outside: number; located: number; capped: boolean; counted: boolean };
/** The reason sent with the dry-run check (nothing is saved or audited as a change). */
const CHECK_REASON = 'Boundary check (dry run)';

/** The points being drawn / edited, each with a remove button (the keyboard alternative to dragging on the map). */
function PointList({ points, onRemove, testId }: { points: LatLng[]; onRemove: (i: number) => void; testId: string }) {
  if (!points.length) return null;
  return (
    <ol aria-label={t('p7map.points')} data-testid={testId} className="mt-2 max-h-40 space-y-0.5 overflow-y-auto text-[13px] text-ink-2">
      {points.map((pt, i) => (
        <li key={i} className="flex items-center gap-2">
          <span className="font-mono">{t('p7map.point', { n: i + 1, lat: pt.lat, lng: pt.lng })}</span>
          <Button size="xs" variant="ghost" icon={X} onClick={() => onRemove(i)} aria-label={t('p7map.removePoint', { n: i + 1 })} data-testid={`${testId}-remove-${i + 1}`} />
        </li>
      ))}
    </ol>
  );
}

function NodeWorkspace({ nodes, byNode, sel, canEdit, canFence, canSeeFences, onSaved }: { nodes: HNode[]; byNode: Map<string, TerritoryBoundaryListItem>; sel: HNode | null; canEdit: boolean; canFence: boolean; canSeeFences: boolean; onSaved: () => void }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const fmt = useOrgFormat();
  const [mode, setMode] = useState<'VIEW' | 'DRAW' | 'TYPE' | 'FILE'>('VIEW');
  const [points, setPoints] = useState<LatLng[]>([]);
  const [typed, setTyped] = useState('');
  const [draft, setDraftRaw] = useState<Draft | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Coded[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [fencePick, setFencePick] = useState(false);
  const [fence, setFence] = useState<FenceDraft | null>(null);
  const [area, setArea] = useState<AreaDraft | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const save = useDialog();
  const delFence = useDialog<Geofence>();
  const setDraft = (d: Draft | null) => {
    setDraftRaw(d);
    setCheck(null);
  };
  const current = sel ? (byNode.get(sel.id) ?? null) : null;
  const customers = useStudioCached(`p7-map-cust:${sel?.id ?? ''}`, () => customersApi.list({ territoryNodeId: sel!.id, pageSize: 100 }), Boolean(sel));
  const fences = useStudioCached(`p7-map-fences:${sel?.id ?? ''}`, () => geofencesApi.list({ territoryNodeId: sel!.id, pageSize: 200 }).then((r) => r.rows), Boolean(sel) && canSeeFences);
  const history = useStudioCached(`p7-map-hist:${sel?.id ?? ''}`, () => territoryApi.history(sel!.id), Boolean(sel) && showHistory);

  const drawGeom = points.length >= 3 ? polygonFromPoints(points) : null;
  const shown: Geometry | null = draft ? draft.geometry : (current?.geometry ?? null);
  const dragPoint = (set: (f: (l: LatLng[]) => LatLng[]) => void, i: number) => (pos: LatLng) => set((l) => l.map((p, j) => (j === i ? { lat: round6(pos.lat), lng: round6(pos.lng) } : p)));
  const polygons: MapPolygon[] = [
    ...nodes
      .filter((n) => byNode.has(n.id) && n.id !== sel?.id)
      .flatMap((n) => outerRings(byNode.get(n.id)!.geometry).map((pts, i) => ({ id: `${n.id}-${i}`, points: pts, color: MAP_COLORS.sibling, label: n.name, dashed: true }))),
    ...(shown && mode !== 'DRAW' ? outerRings(shown).map((pts, i) => ({ id: `sel-${i}`, points: pts, color: draft ? MAP_COLORS.draft : MAP_COLORS.selected, label: sel?.name, selected: true, dotted: Boolean(draft) })) : []),
    ...(mode === 'DRAW' && points.length >= 2 ? [{ id: 'drawing', points, color: MAP_COLORS.draft, dotted: true }] : []),
    ...(area && area.points.length >= 2 ? [{ id: 'fence-area-new', points: area.points, color: MAP_COLORS.fence, dotted: true }] : []),
  ];
  const located = (customers.data?.rows ?? []).filter((c) => c.lat !== null && c.lng !== null);
  const markers: MapMarker[] = [
    ...located.map((c) => ({ id: c.id, pos: { lat: c.lat!, lng: c.lng! }, kind: 'point' as const, color: MAP_COLORS.customer, title: c.name })),
    ...(mode === 'DRAW' ? points.map((pt, i) => ({ id: `v${i}`, pos: pt, kind: 'stop' as const, text: String(i + 1), color: MAP_COLORS.draft, draggable: true, onDrag: dragPoint(setPoints, i), title: t('p7map.point', { n: i + 1, lat: pt.lat, lng: pt.lng }) })) : []),
    ...(area ? area.points.map((pt, i) => ({ id: `a${i}`, pos: pt, kind: 'stop' as const, text: String(i + 1), color: MAP_COLORS.fence, draggable: true, onDrag: dragPoint((f) => setArea((a) => (a ? { ...a, points: f(a.points) } : a)), i) })) : []),
    ...(fence?.lat != null && fence.lng != null ? [{ id: 'fence-center', pos: { lat: fence.lat, lng: fence.lng }, kind: 'pin' as const, color: MAP_COLORS.fence }] : []),
  ];
  const circles: MapCircle[] = [
    ...(fences.data ?? [])
      .filter((g) => g.shape === 'CIRCLE' && g.centerLat !== null && g.centerLng !== null && g.radiusM)
      .map((g) => ({ id: g.id, center: { lat: g.centerLat!, lng: g.centerLng! }, radiusM: g.radiusM!, color: g.active ? MAP_COLORS.fence : MAP_COLORS.fenceInactive, label: g.name, dashed: !g.active })),
    ...(fence?.lat != null && fence.lng != null ? [{ id: 'fence-new', center: { lat: fence.lat, lng: fence.lng }, radiusM: fence.radiusM, color: MAP_COLORS.fence, dashed: true }] : []),
  ];
  const fencePolys: MapPolygon[] = (fences.data ?? []).filter((g) => g.shape === 'POLYGON' && g.geometry).flatMap((g) => outerRings(g.geometry).map((pts, i) => ({ id: `fence-${g.id}-${i}`, points: pts, color: g.active ? MAP_COLORS.fence : MAP_COLORS.fenceInactive, label: g.name, dashed: !g.active })));
  // The view is fitted again only when the selection, the draft or the loaded data change — not while points are
  // dragged (code review L12: "adjust state when inputs change" instead of a memo with hand-picked deps).
  const fitDeps = [sel?.id, draft, nodes.length, customers.data, byNode] as const;
  const fitPoints = () => {
    const pts = [...polygons.flatMap((x) => x.points), ...markers.map((m) => m.pos)];
    return pts.length ? pts : undefined;
  };
  const [fitMemo, setFitMemo] = useState(() => ({ deps: fitDeps as readonly unknown[], pts: fitPoints() }));
  let fit = fitMemo.pts;
  if (fitDeps.some((d, i) => !Object.is(d, fitMemo.deps[i]))) {
    fit = fitPoints();
    setFitMemo({ deps: fitDeps, pts: fit });
  }
  const legend: LegendItem[] = [
    ...(sel ? [{ key: 'sel', label: t('p7map.legend.selected'), color: MAP_COLORS.selected, shape: 'area' as const }] : []),
    { key: 'sib', label: t('p7map.legend.sibling'), color: MAP_COLORS.sibling, shape: 'dashed' },
    ...(draft || mode === 'DRAW' || area ? [{ key: 'draft', label: t('p7map.legend.draft'), color: MAP_COLORS.draft, shape: 'dotted' as const }] : []),
    ...(mode === 'DRAW' || area ? [{ key: 'pts', label: t('p7map.legend.points'), color: MAP_COLORS.draft, shape: 'stop' as const }] : []),
    ...(sel ? [{ key: 'cust', label: t('p7map.legend.customers'), color: MAP_COLORS.customer, shape: 'dot' as const }] : []),
    ...(sel && canSeeFences ? [{ key: 'fence', label: t('p7map.legend.fences'), color: MAP_COLORS.fence, shape: 'ring' as const }] : []),
  ];

  const onMapClick = (pos: LatLng) => {
    const pt = { lat: round6(pos.lat), lng: round6(pos.lng) };
    if (mode === 'DRAW') setPoints((l) => [...l, pt]);
    else if (area) setArea({ ...area, points: [...area.points, pt] });
    else if (fencePick && fence) {
      setFence({ ...fence, ...pt });
      setFencePick(false);
    }
  };
  const acceptDrawing = () => {
    if (!drawGeom) return;
    setDraft({ geometry: drawGeom, source: 'DRAWN', issues: checkGeometry(drawGeom) });
    setMode('VIEW');
  };
  const acceptTyped = () => {
    const r = parseCoordinateLines(typed);
    if (r.errorLine !== null) return setFileErr(t('p7.map.badLine', { n: r.errorLine }));
    if (r.points.length < 3) return setFileErr(t('p7.map.needThree'));
    const g = polygonFromPoints(r.points);
    setFileErr(null);
    setDraft({ geometry: g, source: 'DRAWN', issues: checkGeometry(g) });
    setMode('VIEW');
  };
  const importFile = async (file: File) => {
    setFileErr(null);
    try {
      const f = await readFile(file);
      // Checked here with the server's rules for the preview; the server validates the same text before saving.
      const parsed = parseBoundaryFile(f.name, f.text ?? '');
      if (!parsed.geometry) return setFileErr(parsed.issues.map(geoIssueText).join(' '));
      setDraft({ geometry: parsed.geometry, source: parsed.format, kml: parsed.format === 'KML' ? (f.text ?? '') : undefined, issues: parsed.issues });
      setMode('VIEW');
    } catch (e) {
      setFileErr(e instanceof Error ? e.message : String(e));
    }
  };
  /** UI review M3: the server's dry run (issues + warnings) and the customers left outside, before the reason dialog. */
  const runCheck = async () => {
    if (!draft || !sel) return;
    if (draft.source === 'CLEAR' || !draft.geometry) return save.open(true);
    const geometry = draft.geometry;
    setCheck({ loading: true, error: null, issues: [], warnings: [], outside: 0, located: 0, capped: false, counted: false });
    const [dry, cust] = await Promise.allSettled([
      territoryApi.importBoundaries({ format: 'GEOJSON', content: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { code: sel.code }, geometry }] }, matchBy: 'code', dryRun: true, reason: CHECK_REASON }),
      customersApi.list({ territoryNodeId: sel.id, pageSize: 200 }),
    ]);
    if (dry.status === 'rejected') return setCheck({ loading: false, error: dry.reason, issues: [], warnings: [], outside: 0, located: 0, capped: false, counted: false });
    const item = dry.value.items[0];
    const rows = cust.status === 'fulfilled' ? cust.value.rows.filter((c) => c.lat !== null && c.lng !== null) : [];
    setCheck({
      loading: false,
      error: null,
      issues: item?.issues ?? [],
      warnings: item?.warnings ?? [],
      outside: rows.filter((c) => !pointInGeometry({ lat: c.lat!, lng: c.lng! }, geometry)).length,
      located: rows.length,
      capped: cust.status === 'fulfilled' && cust.value.total > cust.value.rows.length,
      counted: cust.status === 'fulfilled',
    });
  };
  const startPick = () => {
    const on = !fencePick;
    setFencePick(on);
    // UI review M4: at tablet width the map is far above the form — bring it into view to pick.
    if (on) mapRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };

  if (!sel)
    return (
      <Card>
        <SimulatedMap polygons={polygons} height={420} seed="territory" showLabels legend={<MapLegend items={legend} testId="p7-map-legend" />} />
        <p className="mt-2 text-sm text-ink-3">{t('p7.map.pick')}</p>
      </Card>
    );
  const issues = draft?.issues ?? [];
  const custTotal = customers.data?.total ?? 0;
  const custShown = customers.data?.rows.length ?? 0;
  return (
    <div className="space-y-3" data-testid="p7-map-node" data-node={sel.id}>
      <Card>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">{sel.name}</h2>
          <span className="text-xs text-ink-3" data-testid="p7-map-vertices">
            {shown ? t('p7.map.vertices', { n: vertexCount(shown) }) : t('p7.map.noBoundary')}
            {current && !draft ? ` · ${t('p7.map.area', { km2: current.areaKm2 })} · ${t('p7.map.version', { v: current.version })} · ${boundarySourceLabel(current.source)}` : ''}
          </span>
          <Link to={`/org/employees?node=${sel.id}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 underline underline-offset-2" data-testid="p7-map-people">
            <Users size={14} aria-hidden /> {t('p7.map.people')}
          </Link>
        </div>
        {canEdit && (
          <div className="mb-2 flex flex-wrap gap-2" role="toolbar" aria-label={t('p7.map.tools')}>
            <Button
              size="sm"
              icon={PenLine}
              variant={mode === 'DRAW' && !points.length ? 'primary' : 'secondary'}
              onClick={() => {
                setMode(mode === 'DRAW' ? 'VIEW' : 'DRAW');
                setPoints([]);
                setArea(null);
              }}
              aria-pressed={mode === 'DRAW'}
              data-testid="p7-map-draw"
            >
              {t('p7.map.draw')}
            </Button>
            {shown && mode !== 'DRAW' && (
              <Button
                size="sm"
                icon={MousePointer2}
                variant="secondary"
                onClick={() => {
                  setPoints(openRing(shown));
                  setArea(null);
                  setMode('DRAW');
                }}
                data-testid="p7-map-edit-points"
              >
                {t('p7map.editPoints')}
              </Button>
            )}
            <Button
              size="sm"
              icon={Keyboard}
              variant={mode === 'TYPE' ? 'primary' : 'secondary'}
              onClick={() => {
                if (mode !== 'TYPE' && !typed.trim()) setTyped(ringText(shown));
                setMode(mode === 'TYPE' ? 'VIEW' : 'TYPE');
              }}
              aria-pressed={mode === 'TYPE'}
              data-testid="p7-map-type"
            >
              {t('p7.map.type')}
            </Button>
            <Button size="sm" icon={FileUp} variant={mode === 'FILE' ? 'primary' : 'secondary'} onClick={() => setMode(mode === 'FILE' ? 'VIEW' : 'FILE')} aria-pressed={mode === 'FILE'} data-testid="p7-map-file">
              {t('p7.map.import')}
            </Button>
            {current && (
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setDraft({ geometry: null, source: 'CLEAR', issues: [] })} data-testid="p7-map-clear">
                {t('p7.map.clear')}
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={History} onClick={() => setShowHistory(!showHistory)} aria-pressed={showHistory} data-testid="p7-map-history-toggle">
              {t('p7.map.history')}
            </Button>
          </div>
        )}
        {mode === 'DRAW' && (
          <Callout
            tone="info"
            className="mb-2"
            action={
              <div className="flex gap-2">
                <Button size="xs" variant="ghost" icon={Undo2} disabled={!points.length} onClick={() => setPoints((l) => l.slice(0, -1))}>
                  {t('p7.map.undo')}
                </Button>
                <Button size="xs" variant="primary" disabled={points.length < 3} onClick={acceptDrawing} data-testid="p7-map-draw-done">
                  {t('p7.map.finish')}
                </Button>
              </div>
            }
          >
            {t('p7.map.drawHint', { n: points.length })} {points.length > 0 && t('p7map.dragHint')}
            <PointList points={points} onRemove={(i) => setPoints((l) => l.filter((_, j) => j !== i))} testId="p7-map-points" />
          </Callout>
        )}
        {mode === 'TYPE' && (
          <div className="mb-2 space-y-2">
            <Field label={t('p7.map.typeLabel')} hint={t('p7.map.typeHint')}>
              <Textarea value={typed} onChange={(e) => setTyped(e.target.value)} rows={5} className="font-mono" placeholder={'18.5204, 73.8567\n18.5304, 73.8667\n18.5104, 73.8767'} data-testid="p7-map-coords" />
            </Field>
            <Button size="sm" variant="primary" onClick={acceptTyped} data-testid="p7-map-coords-use">
              {t('p7.map.usePoints')}
            </Button>
          </div>
        )}
        {mode === 'FILE' && (
          <div className="mb-2">
            <label className="mb-1 block text-[13px] font-medium text-ink-2" htmlFor="p7-map-file-input">
              {t('p7.map.fileLabel')}
            </label>
            <input id="p7-map-file-input" type="file" accept=".geojson,.json,.kml,application/geo+json,application/vnd.google-earth.kml+xml" onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} data-testid="p7-map-file-input" className="block min-h-8 text-[13px]" />
            <p className="mt-1 text-xs text-ink-3">{t('p7.map.fileHint')}</p>
          </div>
        )}
        {fileErr && (
          <Callout tone="danger" className="mb-2">
            {fileErr}
          </Callout>
        )}
        {warnings.length > 0 && !draft && (
          <Callout tone="warning" className="mb-2">
            <ul data-testid="p7-map-warnings">
              {warnings.map((w, i) => (
                <li key={i}>{geoWarningText(w)}</li>
              ))}
            </ul>
          </Callout>
        )}
        <div ref={mapRef}>
          <SimulatedMap
            polygons={[...polygons, ...fencePolys]}
            markers={markers}
            circles={circles}
            fit={fit}
            height={440}
            seed={`territory-${sel.id}`}
            showLabels
            legend={<MapLegend items={legend} testId="p7-map-legend" />}
            onMapClick={mode === 'DRAW' || area || fencePick ? onMapClick : undefined}
          />
        </div>
        {custTotal > custShown && (
          <p className="mt-1 text-xs text-ink-3" data-testid="p7-map-cust-capped">
            {t('p7map.customersCapped', { shown: custShown, total: custTotal })}
          </p>
        )}
        {draft && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3" data-testid="p7-map-draft">
            <p className="text-sm font-medium text-amber-900">{draft.source === 'CLEAR' ? t('p7.map.draftClear') : t('p7.map.draft', { n: vertexCount(draft.geometry) })}</p>
            {issues.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-[13px] text-red-700" data-testid="p7-map-issues">
                {issues.map((i, k) => (
                  <li key={k}>{geoIssueText(i)}</li>
                ))}
              </ul>
            )}
            {check && (
              <div className="mt-2 rounded-lg border border-line bg-surface p-2 text-[13px]" data-testid="p7-map-check" aria-live="polite">
                <p className="font-medium text-ink-1">{t('p7map.checkTitle')}</p>
                {check.loading ? (
                  <p className="text-ink-3">{t('p7map.checking')}</p>
                ) : check.error ? (
                  <ActionError error={check.error} />
                ) : (
                  <>
                    {check.issues.length > 0 ? (
                      <div className="text-red-700" data-testid="p7-map-check-issues">
                        <p>{t('p7map.checkFailed')}</p>
                        <ul className="list-disc pl-5">
                          {check.issues.map((i, k) => (
                            <li key={k}>{geoIssueText(i)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-ink-2">{t('p7map.checkOk')}</p>
                    )}
                    {check.warnings.length > 0 && (
                      <ul className="mt-1 list-disc pl-5 text-amber-800" data-testid="p7-map-check-warnings">
                        {check.warnings.map((w, k) => (
                          <li key={k}>{geoWarningText(w)}</li>
                        ))}
                      </ul>
                    )}
                    {check.counted && (
                      <p className={check.outside > 0 ? 'mt-1 text-amber-800' : 'mt-1 text-ink-2'} data-testid="p7-map-outside">
                        {check.located === 0
                          ? t('p7map.noLocated')
                          : check.outside === 0
                            ? t('p7map.outsideNone', { located: check.located })
                            : t(check.capped ? 'p7map.outsideCapped' : 'p7map.outside', { outside: check.outside, located: check.located })}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" icon={X} onClick={() => setDraft(null)}>
                {t('p7.discard')}
              </Button>
              {check && !check.loading ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setCheck(null)}>
                    {t('p7map.backToEdit')}
                  </Button>
                  <Button size="sm" variant="primary" icon={Save} disabled={Boolean(check.error) || check.issues.length > 0} onClick={() => save.open(true)} data-testid="p7-map-check-continue">
                    {t('p7map.continue')}
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="primary" icon={Save} loading={check?.loading} disabled={issues.length > 0} onClick={() => void runCheck()} data-testid="p7-map-save">
                  {draft.source === 'CLEAR' ? t('p7.map.saveBoundary') : t('p7map.checkAndSave')}
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>
      {showHistory && (
        <Card data-testid="p7-map-history">
          <h3 className="mb-2 text-[15px] font-semibold text-ink-1">{t('p7.map.history')}</h3>
          {history.error && !history.data ? (
            <ErrorState error={history.error} onRetry={history.reload} compact />
          ) : !history.data ? (
            <LoadingState />
          ) : history.data.length === 0 ? (
            <p className="text-sm text-ink-3">{t('p7.map.historyNone')}</p>
          ) : (
            <ul className="text-[13px]">
              {history.data.map((h) => (
                <li key={h.id} className="border-b border-line py-1.5 last:border-0">
                  <span className="font-medium text-ink-1">{t(`p7.map.hist.${h.action}` as MessageKey, { v: h.version })}</span>
                  {/* TE7-4: REMOVED rows carry no vertex count (null) — the action already says "removed". */}
                  {h.vertexCount !== null && <span className="text-ink-3"> · {t('p7.map.vertices', { n: h.vertexCount })}</span>}
                  <span className="text-ink-3"> · {fmt.dateTime(h.at)}</span>
                  {h.reason && <span className="text-ink-3"> · {h.reason}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {canSeeFences && (
        <Card data-testid="p7-map-fences">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-ink-1">{t('p7.fence.title')}</h3>
            {canFence && !fence && !area && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={CircleIcon} onClick={() => setFence({ code: '', lat: null, lng: null, radiusM: 200, name: '' })} data-testid="p7-fence-add">
                  {t('p7.fence.add')}
                </Button>
                <Button
                  size="sm"
                  icon={Hexagon}
                  onClick={() => {
                    setMode('VIEW');
                    setArea({ code: '', name: '', points: [] });
                    mapRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                  }}
                  data-testid="p7-fence-add-area"
                >
                  {t('p7map.fence.addArea')}
                </Button>
              </div>
            )}
          </div>
          {fence && <FenceForm fence={fence} setFence={setFence} picking={fencePick} onPick={startPick} nodeId={sel.id} onDone={() => setFence(null)} />}
          {area && <AreaFenceForm area={area} setArea={setArea} nodeId={sel.id} onDone={() => setArea(null)} />}
          {fences.error && !fences.data ? (
            <ErrorState error={fences.error} onRetry={fences.reload} compact />
          ) : !fences.data ? (
            <LoadingState />
          ) : fences.data.length === 0 ? (
            <p className="text-sm text-ink-3">{t('p7.fence.none')}</p>
          ) : (
            <ul>
              {fences.data.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5 text-[13px] last:border-0">
                  <span className="font-medium text-ink-1">{g.name}</span>
                  <span className="text-ink-3">{g.code}</span>
                  <span className="text-ink-3">{fenceShapeText(g, fmt.distance)}</span>
                  {!g.active && <Badge>{t('st.inactive')}</Badge>}
                  {canFence && <Button size="xs" variant="ghost" icon={Trash2} className="ml-auto" onClick={() => delFence.open(g)} aria-label={t('p7.fence.deleteOf', { name: g.name })} data-testid={`p7-fence-delete-${g.code}`} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <ReasonDialog
        open={save.isOpen}
        title={draft?.source === 'CLEAR' ? t('p7.map.removeTitle', { name: sel.name }) : t('p7.map.saveTitle', { name: sel.name })}
        tone={draft?.source === 'CLEAR' ? 'danger' : undefined}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          if (!draft) return;
          if (draft.source === 'CLEAR') {
            await territoryApi.removeBoundary(sel.id, { version: current!.version, reason });
            setWarnings([]);
          } else {
            const r = await territoryApi.setBoundary(sel.id, {
              format: draft.source,
              ...(draft.source === 'KML' ? { kml: draft.kml } : { geometry: draft.geometry! }),
              ...(current ? { version: current.version } : {}),
              reason,
            });
            setWarnings(r.warnings);
          }
          save.close();
          setDraft(null);
          onSaved();
          toast.success(t('p7.saved'));
        }}
      />
      <FenceDeleteDialog
        fence={delFence.item ?? null}
        open={delFence.isOpen}
        targetName={delFence.item?.customerId ? ((customers.data?.rows ?? []).find((c) => c.id === delFence.item?.customerId)?.name ?? null) : delFence.item?.territoryNodeId === sel.id ? sel.name : null}
        onClose={delFence.close}
      />
    </div>
  );
}

/** "circle 200 m around lat, lng" / "area" — the shape of a geofence in words. */
export const fenceShapeText = (g: Geofence, distance: (m: number) => string) =>
  g.shape === 'CIRCLE' ? t('p7map.fence.circleText', { r: distance(g.radiusM ?? 0), lat: g.centerLat ?? 0, lng: g.centerLng ?? 0 }) : t('p7.fence.polygon');

/**
 * Delete a geofence with its impact shown first (UI review M21): what it is attached to, its shape and state, and that
 * place checks using it stop — then the reason.
 */
export function FenceDeleteDialog({ fence, open, targetName, onClose, onDeleted }: { fence: Geofence | null; open: boolean; targetName?: string | null; onClose: () => void; onDeleted?: () => void }) {
  const fmt = useOrgFormat();
  if (!fence) return null;
  const target = fence.customerId ? t('p7map.fence.targetCustomer', { name: targetName ?? t('p7map.fence.targetHidden') }) : fence.territoryNodeId ? t('p7map.fence.targetTerritory', { name: targetName ?? t('p7map.fence.targetHidden') }) : t('p7.fence.orgWide');
  return (
    <ReasonDialog
      open={open}
      tone="danger"
      title={t('p7map.fence.deleteTitle', { name: fence.name })}
      confirmLabel={t('st.delete')}
      onClose={onClose}
      onConfirm={async (reason) => {
        await geofencesApi.remove(fence.id, { version: fence.version, reason });
        onClose();
        invalidateStudio();
        toast.success(t('p7.deleted'));
        onDeleted?.();
      }}
    >
      <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[13px] text-amber-900" data-testid="p7-fence-delete-preview">
        <p className="font-medium">{t('p7map.fence.deletePreview')}</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>{t('p7map.fence.attachedTo', { target })}</li>
          <li>{t('p7map.fence.shapeIs', { shape: fenceShapeText(fence, fmt.distance) })}</li>
          <li>{t('p7map.fence.stateIs', { state: fence.active ? t('p7.active') : t('p7.inactive') })}</li>
          <li>{t('p7map.fence.deleteEffect')}</li>
        </ul>
      </div>
    </ReasonDialog>
  );
}

type AreaDraft = { code: string; name: string; points: LatLng[] };
/** An area (polygon) geofence drawn with the boundary tools: click the corners, drag or remove points. */
function AreaFenceForm({ area, setArea, nodeId, onDone }: { area: AreaDraft; setArea: (a: AreaDraft) => void; nodeId: string; onDone: () => void }) {
  const save = useDialog();
  const geom = area.points.length >= 3 ? polygonFromPoints(area.points) : null;
  const issues = geom ? checkGeometry(geom) : [];
  const ok = area.code.trim() && area.name.trim() && geom && issues.length === 0;
  return (
    <div className="mb-3 rounded-xl border border-line p-3" data-testid="p7-fence-area-form">
      <p className="mb-2 text-[13px] font-medium text-ink-1">{t('p7map.fence.areaTitle')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t('p7.code')} required>
          <Input value={area.code} onChange={(e) => setArea({ ...area, code: e.target.value.toUpperCase() })} data-testid="p7-fence-area-code" />
        </Field>
        <Field label={t('p7.name')} required>
          <Input value={area.name} onChange={(e) => setArea({ ...area, name: e.target.value })} data-testid="p7-fence-area-name" />
        </Field>
      </div>
      <p className="mt-2 text-xs text-ink-3">
        {t('p7map.fence.areaHint', { n: area.points.length })} {area.points.length > 0 && t('p7map.dragHint')}
      </p>
      <PointList points={area.points} onRemove={(i) => setArea({ ...area, points: area.points.filter((_, j) => j !== i) })} testId="p7-fence-area-points" />
      {issues.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-[13px] text-red-700">
          {issues.map((i, k) => (
            <li key={k}>{geoIssueText(i)}</li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" icon={Undo2} disabled={!area.points.length} onClick={() => setArea({ ...area, points: area.points.slice(0, -1) })}>
          {t('p7.map.undo')}
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" variant="primary" disabled={!ok} onClick={() => save.open(true)} data-testid="p7-fence-area-save">
          {t('p7.save')}
        </Button>
      </div>
      <ReasonDialog
        open={save.isOpen}
        title={t('p7map.fence.areaTitle')}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          await geofencesApi.create({ code: area.code.trim(), name: area.name.trim(), shape: 'POLYGON', geometry: geom!, territoryNodeId: nodeId, reason });
          save.close();
          invalidateStudio();
          toast.success(t('p7.saved'));
          onDone();
        }}
      />
    </div>
  );
}

type FenceDraft = { code: string; name: string; lat: number | null; lng: number | null; radiusM: number };
function FenceForm({ fence, setFence, picking, onPick, nodeId, onDone }: { fence: FenceDraft; setFence: (f: FenceDraft) => void; picking: boolean; onPick: () => void; nodeId: string; onDone: () => void }) {
  const save = useDialog();
  const radiusHint = t('p7.fence.radiusHint', { min: GEOFENCE_RADIUS_M.min.toLocaleString('en-IN'), max: GEOFENCE_RADIUS_M.max.toLocaleString('en-IN') });
  const ok = fence.code.trim() && fence.name.trim() && fence.lat !== null && fence.lng !== null && fence.radiusM >= GEOFENCE_RADIUS_M.min && fence.radiusM <= GEOFENCE_RADIUS_M.max;
  return (
    <div className="mb-3 rounded-xl border border-line p-3" data-testid="p7-fence-form">
      <div className="grid gap-2 sm:grid-cols-5">
        <Field label={t('p7.code')} required>
          <Input value={fence.code} onChange={(e) => setFence({ ...fence, code: e.target.value.toUpperCase() })} data-testid="p7-fence-code" />
        </Field>
        <Field label={t('p7.name')} required>
          <Input value={fence.name} onChange={(e) => setFence({ ...fence, name: e.target.value })} data-testid="p7-fence-name" />
        </Field>
        <Field label={t('p7.fence.lat')} required>
          <Input inputMode="decimal" value={fence.lat ?? ''} onChange={(e) => setFence({ ...fence, lat: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-fence-lat" />
        </Field>
        <Field label={t('p7.fence.lng')} required>
          <Input inputMode="decimal" value={fence.lng ?? ''} onChange={(e) => setFence({ ...fence, lng: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-fence-lng" />
        </Field>
        <Field label={t('p7.fence.radius')} required hint={radiusHint} error={fence.radiusM < GEOFENCE_RADIUS_M.min || fence.radiusM > GEOFENCE_RADIUS_M.max ? radiusHint : null}>
          <NumberInput value={fence.radiusM} min={GEOFENCE_RADIUS_M.min} max={GEOFENCE_RADIUS_M.max} step={50} onChange={(v) => setFence({ ...fence, radiusM: v ?? GEOFENCE_RADIUS_M.min })} data-testid="p7-fence-radius" />
        </Field>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant={picking ? 'primary' : 'ghost'} onClick={onPick} aria-pressed={picking} data-testid="p7-fence-pick">
          {picking ? t('p7.fence.picking') : t('p7.fence.pick')}
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" variant="primary" disabled={!ok} onClick={() => save.open(true)} data-testid="p7-fence-save">
          {t('p7.save')}
        </Button>
      </div>
      <ReasonDialog
        open={save.isOpen}
        title={t('p7.fence.add')}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          await geofencesApi.create({ code: fence.code.trim(), name: fence.name.trim(), shape: 'CIRCLE', centerLat: fence.lat!, centerLng: fence.lng!, radiusM: fence.radiusM, territoryNodeId: nodeId, reason });
          save.close();
          invalidateStudio();
          toast.success(t('p7.saved'));
          onDone();
        }}
      />
    </div>
  );
}
