import { useState } from 'react';
import { Building, Crosshair, MapPin, Plus, Trash2 } from 'lucide-react';
import type { LatLng, OfficeLocation, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMapSimulated } from '@/lib/googleMaps';
import { uid } from '@/lib/utils';
import { Badge, Button, Callout, Card, CardHeader, Field, Input, ListRow, NumberInput, SimulatedBadge } from '@/components/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';

type Draft = { id: string; name: string; lat: number | null; lng: number | null; radiusM: number };
const toDraft = (o: OfficeLocation): Draft => ({ id: o.id, name: o.name, lat: o.location.lat, lng: o.location.lng, radiusM: o.radiusM });

const MAP_ASPECT = 2 / 3; // height / width of the map container (aspect-[3/2])
function fitAround(c: LatLng, radiusM: number): LatLng[] {
  const dLat = Math.max((radiusM * 2.2) / 111_320, 0.0035);
  const dLng = dLat / MAP_ASPECT / Math.cos((c.lat * Math.PI) / 180);
  return [
    { lat: c.lat - dLat, lng: c.lng - dLng },
    { lat: c.lat + dLat, lng: c.lng + dLng },
  ];
}

export function OfficesTab({ ws, block }: { ws: Workspace; block: string | null }) {
  const canEdit = !block;
  const simulated = useMapSimulated();
  const offices = ws.officeLocations;
  const [sel, setSel] = useState<string | null>(offices[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(offices[0] ? toDraft(offices[0]) : null);
  const [picking, setPicking] = useState(false);
  const anchor = ws.policies.attendance.geofenceAnchor;
  const geoOn = ws.policies.attendance.geofenceRequired;
  const fieldAnchor = ws.customers[0]?.location ?? offices[0]?.location ?? { lat: 18.52, lng: 73.86 };

  const original = offices.find((o) => o.id === draft?.id);
  const isNew = !!draft && !original;
  const dirty = !!draft && (isNew || JSON.stringify(toDraft(original!)) !== JSON.stringify(draft));
  const errs: Record<string, string> = {};
  if (draft) {
    if (!draft.name.trim()) errs.name = 'Required';
    else if (offices.some((o) => o.id !== draft.id && o.name.toLowerCase() === draft.name.trim().toLowerCase())) errs.name = 'Another office has this name';
    if (draft.lat === null || draft.lat < -90 || draft.lat > 90) errs.lat = 'Latitude −90 to 90';
    if (draft.lng === null || draft.lng < -180 || draft.lng > 180) errs.lng = 'Longitude −180 to 180';
  }

  const pick = (o: OfficeLocation) => {
    setSel(o.id);
    setDraft(toDraft(o));
    setPicking(false);
  };
  const startNew = () => {
    const c = offices[0]?.location ?? fieldAnchor;
    setSel(null);
    setDraft({ id: '', name: '', lat: +(c.lat + 0.02).toFixed(5), lng: +(c.lng + 0.02).toFixed(5), radiusM: ws.policies.attendance.geofenceRadiusM || 200 });
    setPicking(true);
  };

  const save = () => {
    if (!draft || Object.keys(errs).length) return;
    const o: OfficeLocation = { id: draft.id || uid('off'), name: draft.name.trim(), location: { lat: draft.lat!, lng: draft.lng! }, radiusM: draft.radiusM };
    const ok = mutateWs(
      (d) => {
        const i = d.officeLocations.findIndex((x) => x.id === o.id);
        if (i >= 0) d.officeLocations[i] = o;
        else d.officeLocations.push(o);
      },
      {
        audit: { module: 'Settings', action: isNew ? 'org.office.created' : 'org.office.updated', target: o.name, before: original, after: o },
        config: { area: 'ORGANIZATION', summary: `${isNew ? 'Added' : 'Updated'} office ${o.name} (${o.radiusM} m geofence)` },
      },
    );
    if (ok) {
      toast.success(isNew ? 'Office added' : 'Office saved', `Geofence radius ${o.radiusM} m.`);
      setSel(o.id);
      setDraft(toDraft(o));
      setPicking(false);
    }
  };

  const remove = async (o: OfficeLocation) => {
    const last = offices.length === 1 && geoOn && anchor === 'OFFICE';
    if (!(await confirm({ title: `Remove ${o.name}?`, message: last ? 'This is the only office and attendance geofence is anchored to offices — office check-ins will fail the geofence check until another office is added.' : 'Attendance geofencing will stop using this location.', confirmLabel: 'Remove office', tone: 'danger' }))) return;
    const ok = mutateWs(
      (d) => {
        d.officeLocations = d.officeLocations.filter((x) => x.id !== o.id);
      },
      { audit: { module: 'Settings', action: 'org.office.removed', target: o.name, before: o }, config: { area: 'ORGANIZATION', summary: `Removed office ${o.name}` } },
    );
    if (ok) {
      toast.success('Office removed');
      const next = offices.find((x) => x.id !== o.id);
      setSel(next?.id ?? null);
      setDraft(next ? toDraft(next) : null);
    }
  };

  const shown = offices.map((o) => (o.id === draft?.id && draft.lat !== null && draft.lng !== null ? { ...o, location: { lat: draft.lat, lng: draft.lng }, radiusM: draft.radiusM } : o));
  if (isNew && draft && draft.lat !== null && draft.lng !== null) shown.push({ id: '__new', name: draft.name || 'New office', location: { lat: draft.lat, lng: draft.lng }, radiusM: draft.radiusM });

  // Zoom to the office being edited. The fit box has the same 3:2 aspect as the map container so the
  // simulated map's "slice" rendering and its click mapping agree (see report: SimulatedMap svgPoint).
  const focus = draft && draft.lat !== null && draft.lng !== null ? { lat: draft.lat, lng: draft.lng } : (offices[0]?.location ?? fieldAnchor);
  const focusRadius = draft?.radiusM ?? offices[0]?.radiusM ?? 200;

  return (
    <>
      {geoOn && anchor === 'OFFICE' && offices.length === 0 && (
        <Callout tone="warning" className="mb-4">
          Attendance geofence is anchored to offices, but no office is configured.
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card padded={false} className="self-start overflow-hidden xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <div className="flex items-center gap-2 text-[13px]">
              <MapPin size={15} className="text-ink-3" />
              <span className="font-medium">Geofenced offices</span>
              {simulated && <SimulatedBadge label="Simulated map" />}
            </div>
            {picking ? (
              <Badge tone="blue" icon={<Crosshair size={12} />}>
                Click the map to place the office
              </Badge>
            ) : (
              <span className="text-xs text-ink-3">
                Attendance geofence: {geoOn ? `on · anchored to ${anchor === 'OFFICE' ? 'offices' : 'first customer'}` : 'off'}
              </span>
            )}
          </div>
          <div className="aspect-[3/2] w-full">
          <SimulatedMap
            height="100%"
            className="rounded-none border-0"
            seed={`offices-${ws.tenantId}`}
            showLabels
            fit={fitAround(focus, focusRadius)}
            circles={shown.map((o) => ({ id: o.id, center: o.location, radiusM: o.radiusM, color: o.id === (draft?.id || '__new') ? '#2563eb' : '#64748b', dashed: o.id === '__new' }))}
            markers={shown.map((o) => ({
              id: o.id,
              pos: o.location,
              kind: 'office' as const,
              label: o.name,
              selected: o.id === (draft?.id || '__new'),
              color: o.id === (draft?.id || '__new') ? '#2563eb' : '#475569',
              onClick: () => {
                const real = offices.find((x) => x.id === o.id);
                if (real) pick(real);
              },
            }))}
            onMapClick={
              picking && draft && canEdit
                ? (pos) => {
                    setDraft({ ...draft, lat: +pos.lat.toFixed(5), lng: +pos.lng.toFixed(5) });
                  }
                : undefined
            }
          />
          </div>
        </Card>
        <div className="space-y-4">
          <Card padded={false}>
            <div className="px-4 pt-4">
              <CardHeader
                title="Offices"
                icon={Building}
                description={`${offices.length} location${offices.length === 1 ? '' : 's'}`}
                actions={
                  <Button size="sm" icon={Plus} disabled={!canEdit} title={block ?? undefined} onClick={startNew}>
                    Add office
                  </Button>
                }
              />
            </div>
            <div className="px-2 pb-2">
              {offices.length === 0 && !isNew && <p className="px-2 pb-2 text-[13px] text-ink-3">No offices yet.</p>}
              {offices.map((o) => (
                <ListRow key={o.id} title={o.name} subtitle={`${o.location.lat.toFixed(4)}, ${o.location.lng.toFixed(4)}`} right={<Badge>{o.radiusM} m</Badge>} onClick={() => pick(o)} active={sel === o.id} />
              ))}
            </div>
          </Card>
          {draft && (
            <Card>
              <CardHeader title={isNew ? 'New office' : `Edit · ${original?.name}`} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Name" required error={errs.name} className="col-span-2">
                  <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Nashik branch" disabled={!canEdit} invalid={!!errs.name} />
                </Field>
                <Field label="Latitude" error={errs.lat}>
                  <NumberInput value={draft.lat} onChange={(v) => setDraft({ ...draft, lat: v })} step={0.0001} disabled={!canEdit} />
                </Field>
                <Field label="Longitude" error={errs.lng}>
                  <NumberInput value={draft.lng} onChange={(v) => setDraft({ ...draft, lng: v })} step={0.0001} disabled={!canEdit} />
                </Field>
                <Field label="Geofence radius" hint="50 – 5,000 m" className="col-span-2">
                  <div className="flex items-center gap-3">
                    <input type="range" min={50} max={2000} step={25} value={Math.min(2000, draft.radiusM)} onChange={(e) => setDraft({ ...draft, radiusM: Number(e.target.value) })} disabled={!canEdit} className="min-w-0 flex-1 accent-brand-600" aria-label="Geofence radius" />
                    <NumberInput value={draft.radiusM} onChange={(v) => setDraft({ ...draft, radiusM: Math.min(5000, Math.max(50, v ?? 50)) })} min={50} max={5000} unit="m" className="w-28" disabled={!canEdit} />
                  </div>
                </Field>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button size="sm" icon={Crosshair} variant={picking ? 'primary' : 'secondary'} disabled={!canEdit} onClick={() => setPicking((p) => !p)}>
                  {picking ? 'Picking…' : 'Pick on map'}
                </Button>
                {!isNew && original && (
                  <Button size="sm" variant="ghost" icon={Trash2} disabled={!canEdit} onClick={() => remove(original)}>
                    Remove
                  </Button>
                )}
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    disabled={!dirty}
                    onClick={() => {
                      if (original) setDraft(toDraft(original));
                      else {
                        setDraft(offices[0] ? toDraft(offices[0]) : null);
                        setSel(offices[0]?.id ?? null);
                      }
                      setPicking(false);
                    }}
                  >
                    {isNew ? 'Cancel' : 'Discard'}
                  </Button>
                  <Button size="sm" variant="primary" disabled={!dirty || !canEdit || Object.keys(errs).length > 0} title={block ?? undefined} onClick={save}>
                    {isNew ? 'Add office' : 'Save'}
                  </Button>
                </span>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
