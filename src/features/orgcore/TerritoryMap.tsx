/**
 * OA-09 Territory tree + map (PHASE7_CONTRACT §3) on the API: browse the TERRITORY tree level by level, see child
 * boundaries, the selected node's customers and geofences on the map, and edit the boundary three ways — draw on the
 * map, type coordinates ("lat, lng" per line, the keyboard alternative), or import a GeoJSON / KML file (parsed in the
 * browser for the preview, validated by the server: closed rings, no self-intersection, vertex limit). Circle
 * geofences (50–5,000 m) can be added by coordinates or a map click. The map is the dev simulated map (no tiles, no
 * keys); the people on a territory are listed through the employees screen.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronRight, Circle as CircleIcon, FileUp, Keyboard, Map as MapIcon, PenLine, Save, Trash2, Undo2, Users, X } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import type { LatLng } from '@/types';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, ListRow, NumberInput, PageHeader, SimulatedBadge, Textarea } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { SimulatedMap, type MapCircle, type MapMarker, type MapPolygon } from '@/components/domain/SimulatedMap';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { customersApi, geofencesApi, territoryApi } from './api';
import { checkGeometry, outerRings, parseBoundaryFile, parseCoordinateLines, polygonFromPoints, vertexCount, type Issue } from './geo';
import type { Geometry, Geofence, TerritoryNode } from './schemas';
import { readFile, useP7 } from './ui';

type Draft = { geometry: Geometry | null; source: 'DRAW' | 'TYPE' | 'FILE' | 'CLEAR'; issues: Issue[] };

export default function TerritoryMapPage() {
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
  const nodes = useStudioCached(`p7-terr:${parentId ?? 'root'}`, () => territoryApi.nodes({ parentId }), p.territoryView);
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]);
  const sel = nodes.data?.find((n) => n.id === selId) ?? null;
  if (!p.territoryView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'territory.node.view' } }} />;
  const open = (n: TerritoryNode) => {
    setTrail((tr) => [...tr, { id: n.id, name: n.name }]);
    setParam({ parent: n.id, node: null });
  };
  const up = (i: number) => {
    const next = trail.slice(0, i);
    setTrail(next);
    setParam({ parent: next[next.length - 1]?.id ?? null, node: null });
  };
  return (
    <>
      <PageHeader
        icon={MapIcon}
        title={t('p7.map.title', { territory: term.territory })}
        description={t('p7.map.subtitle', { territories: term.territories.toLowerCase() })}
        badge={<SimulatedBadge label={t('p7.map.simulated')} title={t('p7.map.simulatedHint')} />}
        breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: t('p7.map.title', { territory: term.territory }) }]}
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
      {nodes.error && !nodes.data ? (
        <ErrorState error={nodes.error} onRetry={nodes.reload} />
      ) : !nodes.data ? (
        <LoadingState />
      ) : nodes.data.length === 0 ? (
        <EmptyState icon={MapIcon} title={t('p7.map.empty', { territories: term.territories.toLowerCase() })} action={<Link to="/org/territories" className="text-brand-700 hover:underline">{t('p7.map.openTree')}</Link>} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
          <Card padded={false}>
            <ul aria-label={term.territories} data-testid="p7-map-nodes">
              {nodes.data.map((n) => (
                <li key={n.id} className="flex items-center border-b border-line last:border-0">
                  <ListRow
                    className="flex-1"
                    active={n.id === selId}
                    onClick={() => setParam({ node: n.id })}
                    title={n.name}
                    subtitle={`${n.levelName ?? ''}${n.code ? ` · ${n.code}` : ''} · ${t('p7.map.customers', { n: n.customerCount ?? 0 })}`}
                    right={n.boundary ? <Badge tone="green">{t('p7.map.hasBoundary')}</Badge> : <Badge>{t('p7.map.noBoundary')}</Badge>}
                  />
                  {n.hasChildren && (
                    <Button size="xs" variant="ghost" icon={ChevronRight} onClick={() => open(n)} aria-label={t('p7.map.openChildren', { name: n.name })} className="mr-1" />
                  )}
                </li>
              ))}
            </ul>
          </Card>
          <NodeWorkspace key={`${sel?.id ?? 'none'}:${sel?.version ?? 0}`} nodes={nodes.data} sel={sel} canEdit={p.territoryManage} canFence={p.geofenceManage} onSaved={() => invalidateStudio()} />
        </div>
      )}
    </>
  );
}

function NodeWorkspace({ nodes, sel, canEdit, canFence, onSaved }: { nodes: TerritoryNode[]; sel: TerritoryNode | null; canEdit: boolean; canFence: boolean; onSaved: () => void }) {
  const term = useTerm();
  const [mode, setMode] = useState<'VIEW' | 'DRAW' | 'TYPE' | 'FILE'>('VIEW');
  const [points, setPoints] = useState<LatLng[]>([]);
  const [typed, setTyped] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [fencePick, setFencePick] = useState(false);
  const [fence, setFence] = useState<{ lat: number | null; lng: number | null; radiusM: number; name: string } | null>(null);
  const save = useDialog();
  const delFence = useDialog<Geofence>();
  const customers = useStudioCached(`p7-map-cust:${sel?.id ?? ''}`, () => customersApi.list({ territoryNodeId: sel!.id, status: 'ACTIVE', pageSize: 100 }), Boolean(sel));
  const fences = useStudioCached(`p7-map-fences:${sel?.id ?? ''}`, () => geofencesApi.list({ nodeId: sel!.id }), Boolean(sel));

  const drawGeom = points.length >= 3 ? polygonFromPoints(points) : null;
  const shown: Geometry | null = draft ? draft.geometry : (sel?.boundary as Geometry | null) ?? null;
  const polygons: MapPolygon[] = [
    ...nodes
      .filter((n) => n.boundary && n.id !== sel?.id)
      .flatMap((n) => outerRings(n.boundary as Geometry).map((pts, i) => ({ id: `${n.id}-${i}`, points: pts, color: '#64748b', label: n.name, dashed: true }))),
    ...(shown ? outerRings(shown).map((pts, i) => ({ id: `sel-${i}`, points: pts, color: draft ? '#b45309' : '#257de0', label: sel?.name, selected: true })) : []),
    ...(mode === 'DRAW' && points.length >= 2 ? [{ id: 'drawing', points, color: '#b45309', dashed: true }] : []),
  ];
  const markers: MapMarker[] = [
    ...(customers.data?.rows ?? []).filter((c) => c.lat !== null && c.lng !== null).map((c) => ({ id: c.id, pos: { lat: c.lat!, lng: c.lng! }, kind: 'point' as const, color: '#0f766e', title: c.name })),
    ...(mode === 'DRAW' ? points.map((pt, i) => ({ id: `v${i}`, pos: pt, kind: 'stop' as const, text: String(i + 1), color: '#b45309' })) : []),
    ...(fence?.lat != null && fence.lng != null ? [{ id: 'fence-center', pos: { lat: fence.lat, lng: fence.lng }, kind: 'pin' as const, color: '#7c3aed' }] : []),
  ];
  const circles: MapCircle[] = [
    ...(fences.data ?? []).filter((g) => g.kind === 'CIRCLE' && g.center && g.radiusM).map((g) => ({ id: g.id, center: g.center!, radiusM: g.radiusM!, color: g.active ? '#7c3aed' : '#94a3b8', label: g.name, dashed: !g.active })),
    ...(fence?.lat != null && fence.lng != null ? [{ id: 'fence-new', center: { lat: fence.lat, lng: fence.lng }, radiusM: fence.radiusM, color: '#7c3aed', dashed: true }] : []),
  ];
  const fit = useMemo(() => {
    const pts = [...polygons.flatMap((x) => x.points), ...markers.map((m) => m.pos)];
    return pts.length ? pts : undefined;
  }, [sel?.id, draft, nodes.length, customers.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMapClick = (pos: LatLng) => {
    if (mode === 'DRAW') setPoints((l) => [...l, { lat: Math.round(pos.lat * 1e6) / 1e6, lng: Math.round(pos.lng * 1e6) / 1e6 }]);
    else if (fencePick && fence) {
      setFence({ ...fence, lat: Math.round(pos.lat * 1e6) / 1e6, lng: Math.round(pos.lng * 1e6) / 1e6 });
      setFencePick(false);
    }
  };
  const acceptDrawing = () => {
    if (!drawGeom) return;
    setDraft({ geometry: drawGeom, source: 'DRAW', issues: checkGeometry(drawGeom) });
    setMode('VIEW');
  };
  const acceptTyped = () => {
    const r = parseCoordinateLines(typed);
    if (r.errorLine !== null) return setFileErr(t('p7.map.badLine', { n: r.errorLine }));
    if (r.points.length < 3) return setFileErr(t('p7.map.needThree'));
    const g = polygonFromPoints(r.points);
    setFileErr(null);
    setDraft({ geometry: g, source: 'TYPE', issues: checkGeometry(g) });
    setMode('VIEW');
  };
  const importFile = async (file: File) => {
    setFileErr(null);
    try {
      const f = await readFile(file);
      const parsed = parseBoundaryFile(f.name, f.text ?? '');
      // The server validates the same file (closed rings, crossings, vertex limit) before anything is saved.
      const server = await territoryApi.validate({ format: parsed.format, content: f.text ?? '' });
      const issues = server.issues.length ? server.issues : parsed.issues;
      if (!parsed.geometry && !server.geometry) return setFileErr(issues.map((i) => i.message).join(' '));
      setDraft({ geometry: (server.geometry as Geometry | null) ?? parsed.geometry, source: 'FILE', issues });
      setMode('VIEW');
    } catch (e) {
      setFileErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (!sel)
    return (
      <Card>
        <SimulatedMap polygons={polygons} height={420} seed="territory" showLabels />
        <p className="mt-2 text-sm text-ink-3">{t('p7.map.pick', { territory: term.territory.toLowerCase() })}</p>
      </Card>
    );
  const issues = draft?.issues ?? [];
  return (
    <div className="space-y-3" data-testid="p7-map-node" data-node={sel.id}>
      <Card>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">{sel.name}</h2>
          <span className="text-xs text-ink-3" data-testid="p7-map-vertices">
            {shown ? t('p7.map.vertices', { n: vertexCount(shown) }) : t('p7.map.noBoundary')}
          </span>
          <Link to={`/org/employees?node=${sel.id}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline">
            <Users size={14} aria-hidden /> {t('p7.map.people', { employees: term.employees.toLowerCase() })}
          </Link>
        </div>
        {canEdit && (
          <div className="mb-2 flex flex-wrap gap-2" role="toolbar" aria-label={t('p7.map.tools')}>
            <Button size="sm" icon={PenLine} variant={mode === 'DRAW' ? 'primary' : 'secondary'} onClick={() => { setMode(mode === 'DRAW' ? 'VIEW' : 'DRAW'); setPoints([]); }} aria-pressed={mode === 'DRAW'} data-testid="p7-map-draw">
              {t('p7.map.draw')}
            </Button>
            <Button size="sm" icon={Keyboard} variant={mode === 'TYPE' ? 'primary' : 'secondary'} onClick={() => setMode(mode === 'TYPE' ? 'VIEW' : 'TYPE')} aria-pressed={mode === 'TYPE'} data-testid="p7-map-type">
              {t('p7.map.type')}
            </Button>
            <Button size="sm" icon={FileUp} variant={mode === 'FILE' ? 'primary' : 'secondary'} onClick={() => setMode(mode === 'FILE' ? 'VIEW' : 'FILE')} aria-pressed={mode === 'FILE'} data-testid="p7-map-file">
              {t('p7.map.import')}
            </Button>
            {sel.boundary && (
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setDraft({ geometry: null, source: 'CLEAR', issues: [] })} data-testid="p7-map-clear">
                {t('p7.map.clear')}
              </Button>
            )}
          </div>
        )}
        {mode === 'DRAW' && (
          <Callout tone="info" className="mb-2" action={<div className="flex gap-2"><Button size="xs" variant="ghost" icon={Undo2} disabled={!points.length} onClick={() => setPoints((l) => l.slice(0, -1))}>{t('p7.map.undo')}</Button><Button size="xs" variant="primary" disabled={points.length < 3} onClick={acceptDrawing} data-testid="p7-map-draw-done">{t('p7.map.finish')}</Button></div>}>
            {t('p7.map.drawHint', { n: points.length })}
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
        {fileErr && <Callout tone="danger" className="mb-2">{fileErr}</Callout>}
        <SimulatedMap polygons={polygons} markers={markers} circles={circles} fit={fit} height={440} seed={`territory-${sel.id}`} showLabels onMapClick={mode === 'DRAW' || fencePick ? onMapClick : undefined} />
        {draft && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3" data-testid="p7-map-draft">
            <p className="text-sm font-medium text-amber-900">{draft.source === 'CLEAR' ? t('p7.map.draftClear') : t('p7.map.draft', { n: vertexCount(draft.geometry) })}</p>
            {issues.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-[13px] text-red-700" data-testid="p7-map-issues">
                {issues.map((i, k) => (
                  <li key={k}>{i.message}</li>
                ))}
              </ul>
            )}
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="ghost" icon={X} onClick={() => setDraft(null)}>
                {t('p7.discard')}
              </Button>
              <Button size="sm" variant="primary" icon={Save} disabled={issues.length > 0} onClick={() => save.open(true)} data-testid="p7-map-save">
                {t('p7.map.saveBoundary')}
              </Button>
            </div>
          </div>
        )}
      </Card>
      <Card data-testid="p7-map-fences">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-ink-1">{t('p7.fence.title')}</h3>
          {canFence && !fence && (
            <Button size="sm" icon={CircleIcon} onClick={() => setFence({ lat: null, lng: null, radiusM: 200, name: '' })} data-testid="p7-fence-add">
              {t('p7.fence.add')}
            </Button>
          )}
        </div>
        {fence && (
          <FenceForm fence={fence} setFence={setFence} picking={fencePick} onPick={() => setFencePick(!fencePick)} nodeId={sel.id} onDone={() => setFence(null)} />
        )}
        {fences.error && !fences.data ? <ErrorState error={fences.error} onRetry={fences.reload} compact /> : !fences.data ? <LoadingState /> : fences.data.length === 0 ? <p className="text-sm text-ink-3">{t('p7.fence.none')}</p> : (
          <ul>
            {fences.data.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5 text-[13px] last:border-0">
                <span className="font-medium text-ink-1">{g.name}</span>
                <span className="text-ink-3">{g.kind === 'CIRCLE' ? t('p7.fence.circle', { r: g.radiusM ?? 0, lat: g.center?.lat ?? 0, lng: g.center?.lng ?? 0 }) : t('p7.fence.polygon')}</span>
                {!g.active && <Badge>{t('st.inactive')}</Badge>}
                {canFence && <Button size="xs" variant="ghost" icon={Trash2} className="ml-auto" onClick={() => delFence.open(g)} aria-label={t('p7.fence.deleteOf', { name: g.name })} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ReasonDialog
        open={save.isOpen}
        title={t('p7.map.saveTitle', { name: sel.name })}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          await territoryApi.setBoundary(sel.id, { boundary: draft!.geometry, version: sel.version, reason });
          save.close();
          setDraft(null);
          onSaved();
          toast.success(t('p7.saved'));
        }}
      />
      <ReasonDialog
        open={delFence.isOpen}
        tone="danger"
        title={t('p7.fence.deleteOf', { name: delFence.item?.name ?? '' })}
        confirmLabel={t('st.delete')}
        onClose={delFence.close}
        onConfirm={async (reason) => {
          await geofencesApi.remove(delFence.item!.id, { version: delFence.item!.version, reason });
          delFence.close();
          invalidateStudio();
        }}
      />
    </div>
  );
}

function FenceForm({ fence, setFence, picking, onPick, nodeId, onDone }: { fence: { lat: number | null; lng: number | null; radiusM: number; name: string }; setFence: (f: typeof fence) => void; picking: boolean; onPick: () => void; nodeId: string; onDone: () => void }) {
  const save = useDialog();
  const ok = fence.name.trim() && fence.lat !== null && fence.lng !== null && fence.radiusM >= 50 && fence.radiusM <= 5000;
  return (
    <div className="mb-3 rounded-xl border border-line p-3" data-testid="p7-fence-form">
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label={t('p7.name')} required>
          <Input value={fence.name} onChange={(e) => setFence({ ...fence, name: e.target.value })} data-testid="p7-fence-name" />
        </Field>
        <Field label={t('p7.fence.lat')} required>
          <Input inputMode="decimal" value={fence.lat ?? ''} onChange={(e) => setFence({ ...fence, lat: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-fence-lat" />
        </Field>
        <Field label={t('p7.fence.lng')} required>
          <Input inputMode="decimal" value={fence.lng ?? ''} onChange={(e) => setFence({ ...fence, lng: e.target.value === '' ? null : Number(e.target.value) })} data-testid="p7-fence-lng" />
        </Field>
        <Field label={t('p7.fence.radius')} required hint={t('p7.fence.radiusHint')} error={fence.radiusM < 50 || fence.radiusM > 5000 ? t('p7.fence.radiusHint') : null}>
          <NumberInput value={fence.radiusM} min={50} max={5000} step={50} onChange={(v) => setFence({ ...fence, radiusM: v ?? 50 })} data-testid="p7-fence-radius" />
        </Field>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant={picking ? 'primary' : 'ghost'} onClick={onPick} aria-pressed={picking}>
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
          await geofencesApi.create({ name: fence.name, kind: 'CIRCLE', center: { lat: fence.lat!, lng: fence.lng! }, radiusM: fence.radiusM, nodeId, reason });
          save.close();
          invalidateStudio();
          toast.success(t('p7.saved'));
          onDone();
        }}
      />
    </div>
  );
}
