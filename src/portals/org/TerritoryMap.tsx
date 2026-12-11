import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Check, Circle, MapPinned, PenLine, Undo2, X } from 'lucide-react';
import type { HierarchyNode, LatLng, Workspace } from '@/types';
import { centroid, distanceM, pointInPolygon } from '@/lib/geo';
import { liveView } from '@/lib/gps';
import { activeLevels, descendantsOf, levelById, nodeById, opUpdateNode } from '@/lib/hierarchy';
import { startOfMonth, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, EmptyState, KeyValue, ListRow, NumberInput, PageHeader, Panel, Segmented, Select, SimulatedBadge, Switch } from '@/components/ui';
import { NodePath, empName } from '@/components/domain/Common';
import { SimulatedMap, boundaryToLatLngs, type MapCircle, type MapMarker, type MapPolygon } from '@/components/domain/SimulatedMap';
import { CLASS_COLOR, daysSince, normIntervalDays } from '@/features/field/helpers';

const LIVE_COLOR: Record<string, string> = { LIVE: '#059669', STALE: '#d97706', OFFLINE: '#94a3b8', NOT_TRACKING: '#cbd5e1' };

function nodeShapes(n: HierarchyNode, selected: boolean, onClick?: () => void): { polygon?: MapPolygon; circle?: MapCircle } {
  if (n.boundary?.type === 'POLYGON') return { polygon: { id: n.id, points: boundaryToLatLngs(n.boundary.points), color: selected ? '#257de0' : '#64748b', label: n.name, selected, onClick } };
  if (n.boundary?.type === 'CIRCLE') return { circle: { id: n.id, center: { lat: n.boundary.center[0], lng: n.boundary.center[1] }, radiusM: n.boundary.radiusM, color: selected ? '#257de0' : '#64748b', dashed: !selected, label: n.name } };
  return {};
}

function boundaryPoints(n: HierarchyNode | undefined): LatLng[] {
  if (!n?.boundary) return n?.center ? [n.center] : [];
  if (n.boundary.type === 'POLYGON') return boundaryToLatLngs(n.boundary.points);
  const c = { lat: n.boundary.center[0], lng: n.boundary.center[1] };
  const d = n.boundary.radiusM / 111_320;
  return [
    { lat: c.lat + d, lng: c.lng },
    { lat: c.lat - d, lng: c.lng },
    { lat: c.lat, lng: c.lng + d / Math.cos((c.lat * Math.PI) / 180) },
    { lat: c.lat, lng: c.lng - d / Math.cos((c.lat * Math.PI) / 180) },
  ];
}

export default function TerritoryMapPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const me = useMe();
  const tenant = useTenant();
  const [params, setParams] = useSearchParams();
  const selId = params.get('node');
  const sel = nodeById(ws, selId);
  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('node', id);
    else next.delete('node');
    setParams(next, { replace: true });
    setDrawing(null);
    setRadiusKm(null);
    const n = nodeById(ws, id);
    if (n?.boundary) setLevelId(n.levelId);
  };
  const levels = activeLevels(ws, 'TERRITORY');
  const levelsWithShapes = levels.filter((l) => ws.nodes.some((n) => n.levelId === l.id && n.isActive && n.boundary));
  const [levelId, setLevelId] = useState<string>(() => sel?.levelId ?? levelsWithShapes[levelsWithShapes.length - 1]?.id ?? levels[0]?.id ?? '');
  const [showCustomers, setShowCustomers] = useState(true);
  const [showLive, setShowLive] = useState(false);
  const [drawing, setDrawing] = useState<LatLng[] | null>(null);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const canManage = perms.has('territory.node.manage');

  const subtree = useMemo(() => (sel ? new Set(descendantsOf(ws, sel.id, true).map((n) => n.id)) : null), [ws, sel]);
  const shownNodes = useMemo(() => {
    const lvl = ws.nodes.filter((n) => n.treeKey === 'TERRITORY' && n.isActive && n.levelId === levelId && n.boundary);
    if (!sel) return lvl;
    // show the selected node's level peers inside the same parent + the selected node itself
    const peers = lvl.filter((n) => n.parentId === sel.parentId || subtree?.has(n.id));
    return sel.boundary && !peers.some((p) => p.id === sel.id) ? [...peers, sel] : peers;
  }, [ws.nodes, levelId, sel, subtree]);

  const customers = useMemo(() => {
    const list = ws.customers.filter((c) => scope.customerIds.has(c.id) && c.status !== 'REJECTED');
    return subtree ? list.filter((c) => subtree.has(c.territoryNodeId)) : list;
  }, [ws.customers, scope.customerIds, subtree]);

  const polygons: MapPolygon[] = [];
  const circles: MapCircle[] = [];
  for (const n of shownNodes) {
    if (drawing && n.id === sel?.id) continue;
    const s = nodeShapes(n, n.id === sel?.id, drawing ? undefined : () => select(n.id));
    if (s.polygon) polygons.push(s.polygon);
    if (s.circle) circles.push(s.circle);
  }
  if (drawing && drawing.length >= 2) polygons.push({ id: 'draft', points: drawing, color: '#dc2626', dashed: true, label: drawing.length >= 3 ? 'New boundary' : undefined });
  if (sel?.boundary?.type === 'CIRCLE' && radiusKm && !drawing) {
    const i = circles.findIndex((c) => c.id === sel.id);
    if (i >= 0) circles[i] = { ...circles[i], radiusM: radiusKm * 1000, color: '#dc2626', dashed: true };
  }

  const markers: MapMarker[] = [];
  if (showCustomers) for (const c of customers.slice(0, 900)) markers.push({ id: c.id, pos: c.location, kind: 'point', color: CLASS_COLOR[c.category], title: `${c.name} · class ${c.category}`, faded: c.status !== 'ACTIVE', onClick: drawing ? undefined : () => navigate(`/org/customers/${c.id}`) });
  if (showLive)
    for (const l of ws.live) {
      if (!scope.employeeIds.has(l.employeeId)) continue;
      const v = liveView(l);
      if (v.displayStatus === 'NOT_TRACKING') continue;
      markers.push({ id: `live-${l.employeeId}`, pos: { lat: v.lat, lng: v.lng }, kind: 'person', color: LIVE_COLOR[v.displayStatus], label: empName(ws, l.employeeId).split(' ')[0], pulse: v.displayStatus === 'LIVE', accuracyM: v.accuracyM, title: `${empName(ws, l.employeeId)} · ${v.displayStatus.toLowerCase()}` });
    }
  if (drawing) drawing.forEach((p, i) => markers.push({ id: `dp${i}`, pos: p, kind: 'stop', text: String(i + 1), color: '#dc2626' }));

  const fit = drawing && drawing.length ? [...boundaryPoints(sel), ...drawing] : sel ? boundaryPoints(sel) : shownNodes.flatMap((n) => boundaryPoints(n)).slice(0, 400);

  const insideDraft = drawing && drawing.length >= 3 && sel ? customers.filter((c) => c.territoryNodeId === sel.id || subtree?.has(c.territoryNodeId)).filter((c) => pointInPolygon(c.location, drawing.map((p) => [p.lat, p.lng] as [number, number]))).length : 0;

  const saveBoundary = (kind: 'POLYGON' | 'CIRCLE') => {
    if (!sel) return;
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        const ctx = { actor: me.fullName, tenant };
        if (kind === 'POLYGON') {
          if (!drawing || drawing.length < 3) throw new Error('Click at least 3 points on the map');
          opUpdateNode(w, ctx, sel.id, { boundary: { type: 'POLYGON', points: drawing.map((p) => [+p.lat.toFixed(6), +p.lng.toFixed(6)] as [number, number]) }, center: centroid(drawing) });
        } else {
          if (sel.boundary?.type !== 'CIRCLE' || !radiusKm) throw new Error('Set a radius');
          opUpdateNode(w, ctx, sel.id, { boundary: { ...sel.boundary, radiusM: Math.round(radiusKm * 1000) } });
        }
      },
      {
        config: { area: 'HIERARCHY', summary: `Updated boundary of ${term.territory.toLowerCase()} “${sel.name}”` },
        audit: {
          module: 'Hierarchy',
          action: 'territory.boundary.updated',
          target: sel.name,
          before: sel.boundary ? { type: sel.boundary.type, size: sel.boundary.type === 'POLYGON' ? sel.boundary.points.length : sel.boundary.radiusM } : null,
          after: kind === 'POLYGON' ? { type: 'POLYGON', points: drawing?.length } : { type: 'CIRCLE', radiusM: Math.round((radiusKm ?? 0) * 1000) },
        },
      },
    );
    if (ok) {
      toast.success('Boundary saved', `${sel.name} · geofence alerts use the new shape.`);
      setDrawing(null);
      setRadiusKm(null);
    }
  };

  return (
    <>
      <PageHeader
        icon={MapPinned}
        title={`${term.territory} map`}
        breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: 'Map' }]}
        badge={<SimulatedBadge label="Simulated map" />}
        description={`Boundaries by level, ${term.customers.toLowerCase()} coloured by class and optional live ${term.employee.toLowerCase()} positions. Select a ${term.territory.toLowerCase()} to inspect or redraw it.`}
        actions={
          <Button icon={ArrowLeft} onClick={() => navigate('/org/territories')}>
            Tree view
          </Button>
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
            <Segmented size="sm" value={levelId} onChange={setLevelId} options={levelsWithShapes.map((l) => ({ key: l.id, label: l.levelName }))} />
            <label className="inline-flex items-center gap-2 text-xs text-ink-2">
              <Switch size="sm" checked={showCustomers} onChange={setShowCustomers} /> {term.customers}
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-ink-2">
              <Switch size="sm" checked={showLive} onChange={setShowLive} /> Live {term.employees.toLowerCase()}
            </label>
            {sel && (
              <Button size="xs" variant="ghost" icon={X} onClick={() => select(null)}>
                Clear selection
              </Button>
            )}
          </div>
          {drawing && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-red-50/60 px-4 py-2 text-xs">
              <PenLine size={14} className="text-red-600" />
              <span className="font-medium">Drawing boundary for {sel?.name}</span>
              <span className="text-ink-3">— click the map to add points ({drawing.length}){drawing.length >= 3 ? ` · ${insideDraft} ${term.customers.toLowerCase()} inside` : ''}</span>
              <div className="ml-auto flex gap-1">
                <Button size="xs" icon={Undo2} onClick={() => setDrawing(drawing.slice(0, -1))} disabled={!drawing.length}>
                  Undo
                </Button>
                <Button size="xs" onClick={() => setDrawing(null)}>
                  Cancel
                </Button>
                <Button size="xs" variant="primary" icon={Check} onClick={() => saveBoundary('POLYGON')} disabled={drawing.length < 3}>
                  Save boundary
                </Button>
              </div>
            </div>
          )}
          <div className="p-3">
            <SimulatedMap
              height={560}
              seed="territory-map"
              markers={markers}
              polygons={polygons}
              circles={circles}
              fit={fit.length ? fit : undefined}
              showLabels
              onMapClick={drawing ? (pos) => setDrawing([...drawing, pos]) : undefined}
              legend={
                <div className="flex flex-wrap items-center gap-3">
                  {(['A', 'B', 'C'] as const).map((k) => (
                    <span key={k} className="inline-flex items-center gap-1.5">
                      <span className="size-2.5 rounded-full" style={{ background: CLASS_COLOR[k] }} /> Class {k}
                    </span>
                  ))}
                  {showLive &&
                    (['LIVE', 'STALE', 'OFFLINE'] as const).map((k) => (
                      <span key={k} className="inline-flex items-center gap-1.5">
                        <span className="size-2.5 rounded-sm" style={{ background: LIVE_COLOR[k] }} /> {k.toLowerCase()}
                      </span>
                    ))}
                </div>
              }
            />
            {!sel && <div className="mt-2 text-xs text-ink-3">Click a boundary to select a {term.territory.toLowerCase()}. Circle boundaries are selected from the side list.</div>}
          </div>
        </Panel>

        <div className="space-y-4">
          {sel ? (
            <TerritorySide
              ws={ws}
              node={sel}
              subtree={subtree!}
              canManage={canManage}
              drawing={!!drawing}
              onDraw={() => setDrawing([])}
              radiusKm={radiusKm ?? (sel.boundary?.type === 'CIRCLE' ? sel.boundary.radiusM / 1000 : null)}
              onRadius={setRadiusKm}
              onSaveRadius={() => saveBoundary('CIRCLE')}
              onSelect={select}
            />
          ) : (
            <Panel title={`${term.territories} on the map`} description="Pick one to see its coverage">
              <div className="max-h-[560px] divide-y divide-line overflow-y-auto">
                {shownNodes.length === 0 && <EmptyState compact title="No boundaries at this level" />}
                {shownNodes.map((n) => (
                  <ListRow key={n.id} title={n.name} subtitle={`${n.code} · ${n.boundary?.type === 'CIRCLE' ? 'circle' : 'polygon'}`} onClick={() => select(n.id)} />
                ))}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

function TerritorySide({
  ws,
  node,
  subtree,
  canManage,
  drawing,
  onDraw,
  radiusKm,
  onRadius,
  onSaveRadius,
  onSelect,
}: {
  ws: Workspace;
  node: HierarchyNode;
  subtree: Set<string>;
  canManage: boolean;
  drawing: boolean;
  onDraw: () => void;
  radiusKm: number | null;
  onRadius: (v: number | null) => void;
  onSaveRadius: () => void;
  onSelect: (id: string) => void;
}) {
  const term = useTerm();
  const navigate = useNavigate();
  const custs = ws.customers.filter((c) => subtree.has(c.territoryNodeId));
  const active = custs.filter((c) => c.status === 'ACTIVE');
  const covered = active.filter((c) => {
    const s = daysSince(c.lastVisitAt);
    return s !== null && s <= normIntervalDays(ws, c);
  });
  const ids = new Set(custs.map((c) => c.id));
  const month = startOfMonth(todayISO());
  const visits = ws.visits.filter((v) => ids.has(v.customerId) && v.date >= month && v.status === 'COMPLETED').length;
  const emps = ws.employees.filter((e) => e.status === 'ACTIVE' && e.territoryNodeIds.some((t) => subtree.has(t)));
  const overdue = active
    .map((c) => ({ c, since: daysSince(c.lastVisitAt) ?? 999 }))
    .filter((x) => x.since > normIntervalDays(ws, x.c))
    .sort((a, b) => (a.c.category === b.c.category ? b.since - a.since : a.c.category.localeCompare(b.c.category)))
    .slice(0, 8);
  const children = ws.nodes.filter((n) => n.parentId === node.id && n.isActive).sort((a, b) => a.name.localeCompare(b.name));
  const outside = node.boundary?.type === 'POLYGON' ? custs.filter((c) => c.territoryNodeId === node.id && !pointInPolygon(c.location, node.boundary!.type === 'POLYGON' ? node.boundary!.points : [])).length : node.boundary?.type === 'CIRCLE' ? custs.filter((c) => node.boundary?.type === 'CIRCLE' && distanceM(c.location, { lat: node.boundary.center[0], lng: node.boundary.center[1] }) > node.boundary.radiusM).length : 0;

  return (
    <>
      <Panel title={node.name} description={`${levelById(ws, node.levelId)?.levelName} · ${node.code}`} actions={<Badge tone={node.boundary ? 'blue' : 'amber'}>{node.boundary ? node.boundary.type.toLowerCase() : 'no boundary'}</Badge>}>
        <div className="space-y-4 p-4">
          <NodePath ws={ws} nodeId={node.id} onNavigate={onSelect} />
          <KeyValue
            cols={2}
            items={[
              { label: term.customers, value: `${custs.length} (${active.length} active)` },
              { label: 'Coverage', value: `${active.length ? Math.round((covered.length / active.length) * 100) : 0}%` },
              { label: 'By class', value: `${active.filter((c) => c.category === 'A').length} A · ${active.filter((c) => c.category === 'B').length} B · ${active.filter((c) => c.category === 'C').length} C` },
              { label: `${term.visits} this month`, value: visits },
              { label: term.employees, value: emps.length ? emps.map((e) => e.fullName.split(' ')[0]).join(', ') : '—', full: true },
            ]}
          />
          {outside > 0 && (
            <Callout tone="warning" title={`${outside} ${term.customers.toLowerCase()} outside the boundary`}>
              Their pins fall outside this {term.territory.toLowerCase()}'s shape — redraw or reassign them.
            </Callout>
          )}
          {canManage ? (
            <div className="space-y-2 rounded-lg border border-line p-3">
              <div className="text-xs font-medium text-ink-3">Boundary editor</div>
              <Button size="sm" icon={PenLine} onClick={onDraw} disabled={drawing} className="w-full">
                {node.boundary ? 'Redraw as polygon' : 'Draw polygon'}
              </Button>
              {node.boundary?.type === 'CIRCLE' && (
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <div className="mb-1 flex items-center gap-1 text-xs text-ink-3">
                      <Circle size={12} /> Radius
                    </div>
                    <NumberInput value={radiusKm} onChange={onRadius} min={1} max={200} step={0.5} unit="km" />
                  </div>
                  <Button size="sm" onClick={onSaveRadius} disabled={!radiusKm || Math.round(radiusKm * 1000) === node.boundary.radiusM}>
                    Save radius
                  </Button>
                </div>
              )}
              <SimulatedBadge label="Simulated — PostGIS geometry in production" />
            </div>
          ) : (
            <div className="text-xs text-ink-3">Boundary editing requires territory.node.manage.</div>
          )}
        </div>
      </Panel>

      <Panel title="Overdue for a visit" description="Active, past their class norm interval">
        <div className="divide-y divide-line">
          {overdue.length === 0 && <div className="p-4 text-xs text-ink-3">Everything is within norm.</div>}
          {overdue.map(({ c, since }) => (
            <ListRow key={c.id} title={c.name} subtitle={`Class ${c.category} · ${since >= 999 ? 'never visited' : `${since} days ago`}`} onClick={() => navigate(`/org/customers/${c.id}`)} left={<span className="size-2.5 rounded-full" style={{ background: CLASS_COLOR[c.category] }} />} />
          ))}
        </div>
      </Panel>

      {children.length > 0 && (
        <Panel title={`Child ${term.territories.toLowerCase()}`}>
          <div className="max-h-64 divide-y divide-line overflow-y-auto">
            {children.map((ch) => (
              <ListRow key={ch.id} title={ch.name} subtitle={ch.code} onClick={() => onSelect(ch.id)} />
            ))}
          </div>
        </Panel>
      )}
      <Select
        selectSize="sm"
        value=""
        onChange={(v) => v && onSelect(v)}
        placeholder={`Jump to a ${term.territory.toLowerCase()}…`}
        options={ws.nodes.filter((n) => n.treeKey === 'TERRITORY' && n.isActive).map((n) => ({ value: n.id, label: `${n.name} · ${levelById(ws, n.levelId)?.levelName}` }))}
      />
    </>
  );
}
