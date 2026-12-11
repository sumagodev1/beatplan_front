import { useMemo, useState } from 'react';
import { Apple, ArrowDownToLine, Plus, Save, Smartphone } from 'lucide-react';
import type { AppRelease, AppVersionPolicy } from '@/types';
import { cn, uid } from '@/lib/utils';
import { fmtDate, fmtDateTime, nowISO, relativeTime } from '@/lib/time';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, Checkbox, Dialog, Field, Input, NumberInput, PageHeader, Panel, Segmented, Select, SimulatedBadge, Switch, Textarea } from '@/components/ui';
import { BarChartX, ChartCard, SERIES, STATE_COLORS } from '@/components/charts';

type Platform = AppVersionPolicy['platform'];
const SEMVER = /^\d+\.\d+\.\d+$/;
const PLATFORM_LABEL: Record<Platform, string> = { ANDROID: 'Android', IOS: 'iOS' };

/** Compare dotted versions numerically: -1, 0, 1. */
function cmpVersion(a: string, b: string) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

const belowShare = (releases: AppRelease[], platform: Platform, min: string) => (SEMVER.test(min) ? releases.filter((r) => r.platform === platform && cmpVersion(r.version, min) < 0).reduce((s, r) => s + r.adoptionPct, 0) : 0);

export default function AppVersionsPage() {
  const policies = usePlatform((s) => s.appVersions);
  const releases = usePlatform((s) => s.releases);
  const [addOpen, setAddOpen] = useState(false);
  const [chartPlatform, setChartPlatform] = useState<Platform>('ANDROID');
  const [preview, setPreview] = useState<Platform>('ANDROID');
  const [listPlatform, setListPlatform] = useState<'ALL' | Platform>('ALL');

  const chartRows = useMemo(() => {
    const p = policies.find((x) => x.platform === chartPlatform)!;
    return releases
      .filter((r) => r.platform === chartPlatform)
      .sort((a, b) => cmpVersion(b.version, a.version))
      .map((r) => {
        const below = cmpVersion(r.version, p.minSupportedVersion) < 0;
        return { version: `v${r.version}`, supported: below ? 0 : r.adoptionPct, below: below ? r.adoptionPct : 0 };
      });
  }, [releases, policies, chartPlatform]);
  const listed = releases.filter((r) => listPlatform === 'ALL' || r.platform === listPlatform).sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));

  return (
    <>
      <PageHeader
        title="App versions & forced update"
        icon={Smartphone}
        description="Minimum supported and latest versions of the white-label mobile app, forced-update policy and release adoption."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>
            Add release
          </Button>
        }
      />
      <Callout tone="info" className="mb-4">
        On launch and on every sync the app compares its version with this policy <SimulatedBadge />. Installs <b>below the minimum supported version</b> are blocked until they update. With <b>Force update</b> on, every install below the latest version is blocked; otherwise they see a dismissible prompt. Offline data stays queued and syncs after updating.
      </Callout>
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {policies.map((p) => (
          <PolicyCard key={`${p.platform}:${p.updatedAt}`} policy={p} releases={releases} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_300px]">
        <Panel
          title="Release history"
          actions={
            <Segmented<'ALL' | Platform>
              size="sm"
              value={listPlatform}
              onChange={setListPlatform}
              options={[
                { key: 'ALL', label: 'All' },
                { key: 'ANDROID', label: 'Android' },
                { key: 'IOS', label: 'iOS' },
              ]}
            />
          }
        >
          <ul className="divide-y divide-line">
            {listed.map((r) => {
              const pol = policies.find((x) => x.platform === r.platform)!;
              const below = cmpVersion(r.version, pol.minSupportedVersion) < 0;
              const latest = r.version === pol.latestVersion;
              return (
                <li key={r.id} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-ink-3">{r.platform === 'IOS' ? <Apple size={14} /> : <Smartphone size={14} />}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[13px] font-medium">v{r.version}</span>
                      <span className="text-xs text-ink-3">{PLATFORM_LABEL[r.platform]}</span>
                      {latest && <Badge tone="green">Latest</Badge>}
                      {below && <Badge tone="red">Below minimum</Badge>}
                    </div>
                    <p className="text-[13px] text-ink-2">{r.notes}</p>
                    <div className="text-xs text-ink-3">
                      Released {fmtDate(r.releasedAt)} · {r.adoptionPct}% of active installs
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
        <ChartCard
          title="Adoption by version"
          description="Share of active installs (estimated from release telemetry)."
          actions={
            <Segmented<Platform>
              size="sm"
              value={chartPlatform}
              onChange={setChartPlatform}
              options={[
                { key: 'ANDROID', label: 'Android' },
                { key: 'IOS', label: 'iOS' },
              ]}
            />
          }
          table={{ columns: ['Version', 'Installs %', 'Status'], rows: chartRows.map((r) => [r.version, r.supported + r.below, r.below ? 'Below minimum' : 'Supported']) }}
        >
          {chartRows.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-ink-3">No releases recorded.</p>
          ) : (
            <BarChartX
              data={chartRows}
              xKey="version"
              horizontal
              stacked
              height={Math.max(140, chartRows.length * 42 + 40)}
              yFormat={(v) => `${v}%`}
              series={[
                { key: 'supported', label: 'Supported', color: SERIES[0] },
                { key: 'below', label: 'Below minimum', color: STATE_COLORS.critical },
              ]}
            />
          )}
        </ChartCard>
        <Card className="self-start">
          <CardHeader
            title="Update screen preview"
            actions={
              <Segmented<Platform>
                size="sm"
                value={preview}
                onChange={setPreview}
                options={[
                  { key: 'ANDROID', label: 'Android' },
                  { key: 'IOS', label: 'iOS' },
                ]}
              />
            }
          />
          <UpdatePreview policy={policies.find((p) => p.platform === preview)!} releases={releases} />
        </Card>
      </div>
      {addOpen && <AddReleaseDialog onClose={() => setAddOpen(false)} />}
    </>
  );
}

function PolicyCard({ policy, releases }: { policy: AppVersionPolicy; releases: AppRelease[] }) {
  const [p, setP] = useState(policy);
  const set = (x: Partial<AppVersionPolicy>) => setP((y) => ({ ...y, ...x }));
  const errs = {
    latest: !SEMVER.test(p.latestVersion) ? 'Use major.minor.patch' : null,
    min: !SEMVER.test(p.minSupportedVersion) ? 'Use major.minor.patch' : SEMVER.test(p.latestVersion) && cmpVersion(p.minSupportedVersion, p.latestVersion) > 0 ? 'Cannot be above the latest version' : null,
    url: !/^https:\/\/\S+$/.test(p.storeUrl) ? 'Must be an https:// store link' : null,
    message: !p.updateMessage.trim() ? 'Required' : null,
  };
  const valid = Object.values(errs).every((e) => !e);
  const dirty = (['latestVersion', 'minSupportedVersion', 'forceUpdate', 'updateMessage', 'storeUrl'] as const).some((k) => p[k] !== policy[k]);
  const known = releases.filter((r) => r.platform === p.platform);
  const nowBelow = belowShare(releases, p.platform, policy.minSupportedVersion);
  const draftBelow = belowShare(releases, p.platform, p.minSupportedVersion);
  const latestKnown = known.some((r) => r.version === p.latestVersion);
  const behindLatest = SEMVER.test(p.latestVersion) ? known.filter((r) => cmpVersion(r.version, p.latestVersion) < 0).reduce((s, r) => s + r.adoptionPct, 0) : 0;

  const save = () => {
    const keys = (['latestVersion', 'minSupportedVersion', 'forceUpdate', 'updateMessage', 'storeUrl'] as const).filter((k) => p[k] !== policy[k]);
    mutatePlatform(
      (d) => {
        const x = d.appVersions.find((y) => y.platform === p.platform)!;
        Object.assign(x, { ...p, updatedAt: nowISO() });
      },
      {
        module: 'App versions',
        action: p.forceUpdate && !policy.forceUpdate ? 'app.force_update.enabled' : 'app.version_policy.updated',
        target: PLATFORM_LABEL[p.platform],
        before: Object.fromEntries(keys.map((k) => [k, policy[k]])),
        after: Object.fromEntries(keys.map((k) => [k, p[k]])),
      },
    ) && toast.success(`${PLATFORM_LABEL[p.platform]} policy saved`);
  };

  return (
    <Card>
      <CardHeader
        icon={p.platform === 'IOS' ? Apple : Smartphone}
        title={`${PLATFORM_LABEL[p.platform]} policy`}
        description={`Updated ${relativeTime(policy.updatedAt)} · ${fmtDateTime(policy.updatedAt)}`}
        actions={
          <>
            {p.forceUpdate && <Badge tone="red">Force update on</Badge>}
            <Button size="sm" variant="primary" icon={Save} disabled={!dirty || !valid} onClick={save}>
              Save
            </Button>
          </>
        }
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Latest version" error={errs.latest} hint={!errs.latest && !latestKnown ? 'Not in release history yet' : undefined}>
          <Input value={p.latestVersion} className="font-mono" onChange={(e) => set({ latestVersion: e.target.value.trim() })} />
        </Field>
        <Field label="Minimum supported version" error={errs.min}>
          <Input value={p.minSupportedVersion} className="font-mono" onChange={(e) => set({ minSupportedVersion: e.target.value.trim() })} />
        </Field>
        <Field label="Update message" className="sm:col-span-2" error={errs.message}>
          <Textarea value={p.updateMessage} rows={2} maxLength={160} onChange={(e) => set({ updateMessage: e.target.value })} />
        </Field>
        <Field label="Store URL" className="sm:col-span-2" error={errs.url}>
          <Input value={p.storeUrl} onChange={(e) => set({ storeUrl: e.target.value.trim() })} />
        </Field>
      </div>
      <div className="mt-3">
        <Switch checked={p.forceUpdate} onChange={(v) => set({ forceUpdate: v })} label="Force update to latest" description="Blocks every install below the latest version until it updates." />
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-3 text-[13px] sm:grid-cols-2">
        <div>
          <div className="text-xs text-ink-3">Installs below minimum</div>
          <div className="font-semibold tabular-nums">
            ~{draftBelow}%
            {draftBelow !== nowBelow && <span className={cn('ml-1.5 text-xs font-normal', draftBelow > nowBelow ? 'text-red-700' : 'text-emerald-700')}>(now {nowBelow}%)</span>}
          </div>
        </div>
        <div>
          <div className="text-xs text-ink-3">{p.forceUpdate ? 'Would be forced to update' : 'See a soft update prompt'}</div>
          <div className="font-semibold tabular-nums">~{p.forceUpdate ? behindLatest : Math.max(0, behindLatest - draftBelow)}%</div>
        </div>
        <p className="text-[11px] text-ink-3 sm:col-span-2">Estimated from recorded release adoption; unlisted older builds are not counted.</p>
      </div>
    </Card>
  );
}

function UpdatePreview({ policy, releases }: { policy: AppVersionPolicy; releases: AppRelease[] }) {
  const older = releases.filter((r) => r.platform === policy.platform && cmpVersion(r.version, policy.latestVersion) < 0).sort((a, b) => cmpVersion(a.version, b.version));
  const [installed, setInstalled] = useState(older[0]?.version ?? policy.minSupportedVersion);
  const value = older.some((r) => r.version === installed) ? installed : (older[0]?.version ?? policy.minSupportedVersion);
  const blocked = cmpVersion(value, policy.minSupportedVersion) < 0 || (policy.forceUpdate && cmpVersion(value, policy.latestVersion) < 0);
  const upToDate = cmpVersion(value, policy.latestVersion) >= 0;
  return (
    <div>
      {older.length > 0 && (
        <Field label="Simulate installed version" className="mb-3">
          <Select selectSize="sm" value={value} onChange={setInstalled} options={older.map((r) => ({ value: r.version, label: `v${r.version}` }))} />
        </Field>
      )}
      <div className="mx-auto w-[230px] overflow-hidden rounded-[24px] border-4 border-slate-800 bg-white">
        <div className="bg-slate-800 py-1 text-center text-[9px] text-white">9:41</div>
        <div className="flex min-h-[300px] flex-col items-center justify-center px-4 py-6 text-center">
          <span className={cn('mb-3 flex h-12 w-12 items-center justify-center rounded-2xl', blocked ? 'bg-red-50 text-red-600' : 'bg-brand-50 text-brand-600')}>
            <ArrowDownToLine size={22} />
          </span>
          <div className="text-[15px] font-semibold">{upToDate ? 'You’re up to date' : blocked ? 'Update required' : 'Update available'}</div>
          <p className="mt-1 text-xs text-ink-2">{upToDate ? 'No action needed.' : policy.updateMessage}</p>
          <p className="mt-2 text-[11px] text-ink-3">
            Installed v{value} · Latest v{policy.latestVersion}
          </p>
          {!upToDate && (
            <div className="mt-5 w-full space-y-2">
              <div className="rounded-lg bg-brand-600 py-2 text-xs font-medium text-white">Update now</div>
              {!blocked && <div className="py-1 text-xs text-ink-3">Later</div>}
            </div>
          )}
          {blocked && <p className="mt-3 text-[10px] text-ink-3">Unsynced data is kept on the device and uploads after updating.</p>}
        </div>
      </div>
      <p className="mt-2 text-center text-[11px] text-ink-3">Opens {policy.storeUrl.replace(/^https:\/\//, '').slice(0, 38)}…</p>
    </div>
  );
}

function AddReleaseDialog({ onClose }: { onClose: () => void }) {
  const releases = usePlatform((s) => s.releases);
  const policies = usePlatform((s) => s.appVersions);
  const [platform, setPlatform] = useState<Platform>('ANDROID');
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [adoption, setAdoption] = useState<number | null>(0);
  const [markLatest, setMarkLatest] = useState(true);
  const [touched, setTouched] = useState(false);
  const pol = policies.find((p) => p.platform === platform)!;
  const errs = {
    version: !SEMVER.test(version) ? 'Use major.minor.patch, e.g. 2.9.0' : releases.some((r) => r.platform === platform && r.version === version) ? 'Already recorded for this platform' : null,
    notes: !notes.trim() ? 'Add short release notes' : null,
    adoption: adoption === null || adoption < 0 || adoption > 100 ? '0–100' : null,
  };
  const newer = SEMVER.test(version) && cmpVersion(version, pol.latestVersion) > 0;
  const save = () => {
    setTouched(true);
    if (Object.values(errs).some(Boolean)) return;
    const rel: AppRelease = { id: uid('rel'), platform, version, releasedAt: nowISO(), notes: notes.trim(), adoptionPct: adoption ?? 0 };
    mutatePlatform(
      (d) => {
        d.releases.unshift(rel);
        if (markLatest && newer) {
          const p = d.appVersions.find((x) => x.platform === platform)!;
          p.latestVersion = version;
          p.updatedAt = nowISO();
        }
      },
      { module: 'App versions', action: 'app.release.added', target: `${PLATFORM_LABEL[platform]} v${version}`, after: { notes: rel.notes, setAsLatest: markLatest && newer } },
    ) && (toast.success(`${PLATFORM_LABEL[platform]} v${version} recorded`), onClose());
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add release"
      description="Record a store release. Store submission itself is outside this portal."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            Add release
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Platform">
          <Segmented<Platform>
            value={platform}
            onChange={setPlatform}
            options={[
              { key: 'ANDROID', label: 'Android', icon: Smartphone },
              { key: 'IOS', label: 'iOS', icon: Apple },
            ]}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Version" required error={touched ? errs.version : null} hint={`Current latest v${pol.latestVersion}`}>
            <Input value={version} className="font-mono" onChange={(e) => setVersion(e.target.value.trim())} placeholder="2.9.0" />
          </Field>
          <Field label="Initial adoption" error={touched ? errs.adoption : null}>
            <NumberInput value={adoption} min={0} max={100} unit="%" onChange={setAdoption} />
          </Field>
        </div>
        <Field label="Release notes" required error={touched ? errs.notes : null}>
          <Textarea value={notes} rows={3} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Checkbox checked={markLatest && newer} disabled={!newer} onChange={setMarkLatest} label="Set as latest version in the policy" description={newer ? undefined : 'Only for versions newer than the current latest'} />
      </div>
    </Dialog>
  );
}
