/**
 * Super Admin → map keys: the default for all organizations (Settings page) and one organization's own keys, its Google
 * Roads switch and limit (organization tab). Keys are write-only: the screen shows the last four characters.
 */
import { useState } from 'react';
import { MapPinned, Save } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { googleMapsKey } from '@/lib/googleMaps';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, Field, Input, Panel, Switch } from '@/components/ui';
import { CLOSEOUT_REASON_MIN } from '@/features/platform/schemas';
import { Async, ReasonDialog, WriteButton, useCanWritePlatform } from '@/features/platform/ui';
import { mapSettingsApi } from './api';
import { LIMIT_MAX, MAP_KEY, type MapKeyState, type MapSettings, type TenantMapSettings } from './schemas';

type Source = TenantMapSettings['webKeySource'];
interface Draft {
  web: string;
  roads: string;
  webOff: boolean;
  roadsOff: boolean;
  region: string;
  limit: string;
  enabled: boolean;
}
type KeyName = 'web' | 'roads';
type Refusal = 'SAME_KEY' | 'KEY_REQUIRED';
/** What the server found that this form cannot know (e.g. the other key belongs to the default or to an organization). */
const refusalOf = (e: unknown): Refusal | null => {
  const details = e instanceof ApiError && Array.isArray(e.details) ? (e.details as { code?: string }[]) : [];
  return (['SAME_KEY', 'KEY_REQUIRED'] as const).find((c) => details.some((d) => d.code === c)) ?? null;
};

const keyError = (v: string) => (v.trim() && !MAP_KEY.test(v.trim()) ? t('sa.map.keyBad') : null);
const change = (typed: string, off: boolean) => (off ? null : typed.trim() || undefined);

function KeyField({
  name,
  state,
  source,
  draft,
  set,
  canWrite,
  sameKey,
  refused,
}: {
  name: KeyName;
  state: MapKeyState;
  source?: Source;
  draft: Draft;
  set: (d: Partial<Draft>) => void;
  canWrite: boolean;
  sameKey: boolean;
  refused: Refusal | null;
}) {
  const off = name === 'web' ? draft.webOff : draft.roadsOff;
  const id = `map-key-${name}`;
  const builtIn = name === 'web' ? googleMapsKey() : '';
  const unset = source === 'DEFAULT' ? t('sa.map.usesDefault') : builtIn ? t('sa.map.usesBuiltIn', { last4: builtIn.slice(-4) }) : t('sa.map.notSet');
  const now = !state.set ? unset : state.readable ? t('sa.map.stored', { last4: state.last4 ?? '' }) : t('sa.map.unreadable');
  return (
    <div className="space-y-1.5">
      <Field
        label={t(name === 'web' ? 'sa.map.webKey' : 'sa.map.roadsKey')}
        htmlFor={id}
        hint={t(name === 'web' ? 'sa.map.webKeyHint' : 'sa.map.roadsKeyHint')}
        error={(off ? null : keyError(draft[name])) ?? (name !== 'roads' ? null : sameKey ? t('sa.map.sameKey') : refused === 'SAME_KEY' ? t('sa.map.sameKeyElsewhere') : null)}
      >
        <Input
          id={id}
          value={off ? '' : draft[name]}
          onChange={(e) => set({ [name]: e.target.value })}
          disabled={!canWrite || off}
          placeholder={t('sa.map.newKey')}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
        <Badge tone={!state.readable ? 'red' : state.set || source === 'DEFAULT' || builtIn ? 'green' : 'neutral'}>
          <span data-testid={`${id}-state`}>{now}</span>
        </Badge>
        {state.set && <Checkbox checked={off} onChange={(v) => set(name === 'web' ? { webOff: v } : { roadsOff: v })} disabled={!canWrite} label={t(source ? 'sa.map.removeOwn' : 'sa.map.remove')} />}
      </div>
    </div>
  );
}

function MapSettingsForm({ data, tenantId, onSaved, onReload }: { data: MapSettings | TenantMapSettings; tenantId?: string; onSaved: () => void; onReload: () => void }) {
  const own = 'roadsEnabled' in data ? data : null;
  const all = 'region' in data ? data : null;
  const canWrite = useCanWritePlatform();
  const start: Draft = {
    web: '',
    roads: '',
    webOff: false,
    roadsOff: false,
    region: all?.region ?? '',
    limit: data.roadsDailyLimit === null ? '' : String(data.roadsDailyLimit),
    enabled: own?.roadsEnabled ?? false,
  };
  const [draft, setDraft] = useState(start);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const set = (d: Partial<Draft>) => {
    setRefused(null);
    setDraft((x) => ({ ...x, ...d }));
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(start);
  const sameKey = !draft.webOff && !draft.roadsOff && draft.web.trim() !== '' && draft.web.trim() === draft.roads.trim();
  const limit = draft.limit.trim();
  const limitBad = limit === '' ? !own : !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > LIMIT_MAX;
  const regionBad = !!all && !/^[A-Z]{2}$/.test(draft.region);
  const keysBad = (!draft.webOff && keyError(draft.web) !== null) || (!draft.roadsOff && keyError(draft.roads) !== null) || sameKey;
  const valid = !limitBad && !regionBad && !keysBad;
  // a key that is to be removed or can no longer be read does not count
  const has = (typed: string, off: boolean, state: MapKeyState, source: Source) => !off && (typed.trim() !== '' || source === 'DEFAULT' || (source === 'OWN' && state.readable));
  const canEnable = !!own && has(draft.web, draft.webOff, own.webKey, own.webKeySource) && has(draft.roads, draft.roadsOff, own.roadsKey, own.roadsKeySource);
  const removed = [...(draft.webOff ? [t('sa.map.webKey')] : []), ...(draft.roadsOff ? [t('sa.map.roadsKey')] : [])];
  const lost = draft.webOff ? (own ? 'sa.map.removeOwnBody' : 'sa.map.removeBody') : own ? 'sa.map.removeOwnRoadsBody' : 'sa.map.removeRoadsBody';
  const save = async (reason: string) => {
    const body = { version: data.version, reason, webKey: change(draft.web, draft.webOff), roadsKey: change(draft.roads, draft.roadsOff) };
    try {
      if (tenantId)
        await mapSettingsApi.saveTenant(tenantId, { ...body, ...(draft.enabled !== start.enabled ? { roadsEnabled: draft.enabled } : {}), roadsDailyLimit: limit === '' ? null : Number(limit) });
      else await mapSettingsApi.save({ ...body, region: draft.region, roadsDailyLimit: Number(limit) });
    } catch (e) {
      const why = refusalOf(e);
      if (!why && !(e instanceof ApiError && e.code === 'CONFLICT')) throw e;
      setSaving(false);
      if (why) return setRefused(why);
      setConflict(true);
      return;
    }
    setSaving(false);
    toast.success(t('sa.map.saved'));
    onSaved();
  };
  return (
    <Panel
      title={t(own ? 'sa.map.titleOwn' : 'sa.map.title')}
      bodyClassName="p-4"
      description={t(own ? 'sa.map.helpOwn' : 'sa.map.help')}
      actions={
        <WriteButton size="sm" variant="primary" icon={Save} disabled={!dirty || !valid} onClick={() => setSaving(true)} data-testid="save-map-settings">
          {t('p.save')}
        </WriteButton>
      }
    >
      <form
        data-testid="map-settings"
        className="grid gap-4 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && valid && canWrite) setSaving(true);
        }}
      >
        <KeyField name="web" state={data.webKey} source={own?.webKeySource} draft={draft} set={set} canWrite={canWrite} sameKey={sameKey} refused={refused} />
        <KeyField name="roads" state={data.roadsKey} source={own?.roadsKeySource} draft={draft} set={set} canWrite={canWrite} sameKey={sameKey} refused={refused} />
        {all && (
          <Field label={t('sa.map.region')} htmlFor="map-region" hint={t('sa.map.regionHint')} error={regionBad ? t('sa.map.regionBad') : null} required>
            <Input id="map-region" value={draft.region} maxLength={2} onChange={(e) => set({ region: e.target.value.toUpperCase() })} disabled={!canWrite} />
          </Field>
        )}
        <Field
          label={t('sa.map.limit')}
          htmlFor="map-limit"
          hint={own ? t('sa.map.limitOwnHint', { n: own.effectiveDailyLimit }) : t('sa.map.limitHint')}
          error={limitBad ? t('sa.map.limitBad', { max: LIMIT_MAX }) : null}
          required={!own}
        >
          <Input id="map-limit" inputMode="numeric" value={draft.limit} onChange={(e) => set({ limit: e.target.value })} disabled={!canWrite} />
        </Field>
        {own && (
          <div className="space-y-2 md:col-span-2">
            <Switch
              checked={draft.enabled}
              onChange={(v) => set({ enabled: v })}
              disabled={!canWrite || (!canEnable && !draft.enabled)}
              label={t('sa.map.roads')}
              description={t(canEnable ? 'sa.map.roadsHint' : 'sa.map.roadsNeedsKeys')}
            />
            {refused === 'KEY_REQUIRED' && (
              <Callout tone="danger" title={t('sa.map.keyRequiredTitle')}>
                <span data-testid="map-key-required">{t('sa.map.roadsNeedsKeys')}</span>
              </Callout>
            )}
            <p className="text-xs text-ink-2" data-testid="map-usage">
              {t('sa.map.usage', { n: own.roadsRequestsToday, max: own.effectiveDailyLimit })}
            </p>
            {own.roadsProblem && (
              <Callout tone="danger" title={t(`sa.map.problem.${own.roadsProblem}`)}>
                <span data-testid="map-problem">{t('sa.map.problemHint', { at: fmtDateTime(own.roadsProblemAt) })}</span>
              </Callout>
            )}
          </div>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
      {(own ? draft.enabled : true) && (
        <Callout tone="warning" className="mt-3" title={t('sa.map.licenceTitle')}>
          {t('sa.map.licence')}
        </Callout>
      )}
      {conflict && (
        <Callout
          tone="warning"
          className="mt-3"
          title={t('err.CONFLICT.title')}
          action={
            <Button size="xs" onClick={onReload}>
              {t('sa.set.reload')}
            </Button>
          }
        >
          {t('err.CONFLICT.VERSION_CONFLICT')}
        </Callout>
      )}
      <ReasonDialog
        open={saving}
        title={removed.length ? t('sa.map.removeTitle', { keys: removed.join(', ') }) : t('sa.map.saveTitle')}
        description={
          removed.length
            ? `${t(draft.webOff && googleMapsKey() ? 'sa.map.removeToBuiltInBody' : lost)} ${t(own ? 'sa.map.saveOwnBody' : 'sa.map.saveBody')}`
            : t(own ? 'sa.map.saveOwnBody' : 'sa.map.saveBody')
        }
        tone={removed.length ? 'danger' : 'primary'}
        confirmLabel={t(removed.length ? 'sa.map.removeConfirm' : 'p.save')}
        minReason={CLOSEOUT_REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={save}
      />
    </Panel>
  );
}

/** One form per organization: a key typed for one must never stand in the form of the next. */
export function MapSettingsPanel({ tenantId }: { tenantId?: string }) {
  return <Loaded key={tenantId ?? ''} tenantId={tenantId} />;
}

function Loaded({ tenantId }: { tenantId?: string }) {
  const [round, setRound] = useState(0);
  const state = useAsync<MapSettings | TenantMapSettings>(() => (tenantId ? mapSettingsApi.tenant(tenantId) : mapSettingsApi.get()), [tenantId]);
  const reload = () => {
    setRound((n) => n + 1);
    state.reload();
  };
  return (
    <Async state={state} missingAsPending>
      {(data) => <MapSettingsForm key={`${data.version}:${round}`} data={data} tenantId={tenantId} onSaved={reload} onReload={reload} />}
    </Async>
  );
}

export const MapSettingsIcon = MapPinned;
