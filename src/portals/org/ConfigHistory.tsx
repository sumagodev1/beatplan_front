import { useEffect, useMemo, useState } from 'react';
import { t as tr } from '@/i18n';
import { FileClock, GitCompareArrows, History, RotateCcw } from 'lucide-react';
import type { ConfigArea, ConfigBundle, ConfigSnapshot } from '@/types';
import { usePerms, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { CONFIG_AREA_LABEL, diffBundles, MAX_FULL_SNAPSHOTS, RESTORABLE_AREAS, restoreBundle, snapshotBundle, type AreaDiff } from '@/lib/config';
import { fmtDateTime, relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Badge, Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, PageHeader, Panel, Select, Textarea, type Column } from '@/components/ui';
import type { Tone } from '@/types';

const AREA_TONE: Partial<Record<ConfigArea, Tone>> = {
  ROLES: 'violet',
  HIERARCHY: 'teal',
  ENTITIES: 'sky',
  FORMS: 'sky',
  WORKFLOWS: 'blue',
  APPROVALS: 'blue',
  POLICIES: 'amber',
  TERMINOLOGY: 'neutral',
  CALENDAR: 'neutral',
  ROLLBACK: 'red',
  BLUEPRINT: 'green',
};

const LIVE = 'live';

export default function ConfigHistoryPage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const canRollback = perms.has('config.version.rollback');
  const live = useMemo(() => snapshotBundle(ws), [ws.roles, ws.levels, ws.nodes, ws.entities, ws.forms, ws.workflows, ws.approvalRules, ws.policies, ws.terminology, ws.shifts, ws.holidays]); // eslint-disable-line react-hooks/exhaustive-deps
  const full = ws.snapshots.filter((s) => s.data);
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>(LIVE);
  const [rollbackOf, setRollbackOf] = useState<ConfigSnapshot | null>(null);

  useEffect(() => {
    if (!from && full.length) setFrom(String(full[Math.min(1, full.length - 1)].version));
  }, [full.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const bundleOf = (key: string): ConfigBundle | null => (key === LIVE ? live : ws.snapshots.find((s) => String(s.version) === key)?.data ?? null);
  const diffs = useMemo(() => {
    const a = bundleOf(from);
    const b = bundleOf(to);
    return a && b ? diffBundles(a, b) : null;
  }, [from, to, live, ws.snapshots]); // eslint-disable-line react-hooks/exhaustive-deps

  const versionOptions = [{ value: LIVE, label: `Live configuration (v${ws.configVersion})` }, ...full.map((s) => ({ value: String(s.version), label: `v${s.version} · ${CONFIG_AREA_LABEL[s.area]} · ${fmtDateTime(s.at)}` }))];

  const columns: Column<ConfigSnapshot>[] = [
    {
      key: 'version',
      header: 'Version',
      cell: (s) => (
        <span className="flex items-center gap-1.5">
          <span className="tabular font-semibold">v{s.version}</span>
          {s.version === ws.configVersion && <Badge tone="green">Current</Badge>}
        </span>
      ),
      sortValue: (s) => s.version,
      width: '120px',
    },
    { key: 'area', header: 'Area', cell: (s) => <Badge tone={AREA_TONE[s.area] ?? 'neutral'}>{CONFIG_AREA_LABEL[s.area]}</Badge>, sortValue: (s) => s.area },
    { key: 'summary', header: 'Change', cell: (s) => <span className="line-clamp-2 text-[13px]">{s.summary}</span>, sortable: false },
    { key: 'by', header: 'By', cell: (s) => <span className="text-ink-2">{s.by}</span>, hideBelow: 'lg' },
    { key: 'at', header: 'When', cell: (s) => <span className="whitespace-nowrap text-ink-2" title={fmtDateTime(s.at)}>{relativeTime(s.at)}</span>, sortValue: (s) => s.at, hideBelow: 'md' },
    { key: 'data', header: 'Snapshot', cell: (s) => (s.data ? <Badge tone="blue">Full</Badge> : <span className="text-xs text-ink-4">Metadata only</span>), sortValue: (s) => (s.data ? 1 : 0), hideBelow: 'md' },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (s) =>
        s.data ? (
          <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              size="xs"
              variant="ghost"
              icon={GitCompareArrows}
              onClick={() => {
                setFrom(String(s.version));
                setTo(LIVE);
              }}
            >
              Compare
            </Button>
            {s.version !== ws.configVersion && (
              <Button size="xs" variant="ghost" icon={RotateCcw} disabled={!canRollback} title={canRollback ? undefined : 'Requires config.version.rollback'} onClick={() => setRollbackOf(s)}>
                Roll back
              </Button>
            )}
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Configuration history"
        icon={FileClock}
        badge={<Badge tone="blue">config_version {ws.configVersion}</Badge>}
        description="Every metadata change (roles, hierarchy, entities, forms, workflows, approval rules, policies, terminology, calendar) creates a new version. Compare versions and roll back selected areas safely."
      />
      <Callout tone="neutral" className="mb-4" icon={History}>
        The latest {MAX_FULL_SNAPSHOTS} versions keep a full snapshot for diff and rollback; older versions keep their metadata (who, when, what) only. A rollback never deletes history — it is applied as a new version, and the mobile app picks it up at its next config sync.
      </Callout>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title={`${ws.snapshots.length} versions`}>
          <DataTable rows={ws.snapshots} columns={columns} rowKey={(s) => String(s.version)} initialSort={{ key: 'version', dir: 'desc' }} pageSize={12} emptyTitle="No configuration versions yet" />
        </Panel>

        <Panel
          className="xl:col-span-2"
          title="Compare versions"
          description="Changes needed to go from the left version to the right one"
        >
          <div className="grid grid-cols-1 gap-3 border-b border-line p-4 sm:grid-cols-2">
            <Field label="From">
              <Select value={from} onChange={setFrom} options={versionOptions} placeholder="Select version" />
            </Field>
            <Field label="To">
              <Select value={to} onChange={setTo} options={versionOptions} />
            </Field>
          </div>
          <div className="p-4">
            {!diffs ? (
              <EmptyState icon={GitCompareArrows} title="Pick two versions with full snapshots" compact />
            ) : from === to ? (
              <p className="text-[13px] text-ink-3">Same version selected on both sides.</p>
            ) : diffs.length === 0 ? (
              <EmptyState icon={GitCompareArrows} title="No differences" description="The selected versions carry identical configuration." compact />
            ) : (
              <DiffList diffs={diffs} />
            )}
          </div>
        </Panel>
      </div>

      <RollbackDialog snapshot={rollbackOf} live={live} onClose={() => setRollbackOf(null)} />
    </>
  );
}

function DiffList({ diffs }: { diffs: AreaDiff[] }) {
  return (
    <div className="space-y-4">
      {diffs.map((d) => (
        <div key={d.area}>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-semibold">{d.label}</span>
            <span className="text-xs text-ink-3">{d.changes.length} change(s)</span>
          </div>
          <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-line bg-slate-50/50 p-2 font-mono text-xs">
            {d.changes.map((c, i) => (
              <li key={i} className={cn('rounded px-1.5 py-0.5', c.startsWith('+') ? 'text-emerald-700' : c.startsWith('−') ? 'text-red-700' : 'text-amber-800')}>
                {c}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function RollbackDialog({ snapshot, live, onClose }: { snapshot: ConfigSnapshot | null; live: ConfigBundle; onClose: () => void }) {
  const term = useTerm();
  const [areas, setAreas] = useState<ConfigArea[]>([]);
  const [reason, setReason] = useState('');
  const changes = useMemo(() => {
    if (!snapshot?.data) return new Map<ConfigArea, number>();
    const d = diffBundles(live, snapshot.data);
    return new Map(d.map((x) => [x.area, x.changes.length]));
  }, [snapshot, live]);

  useEffect(() => {
    if (snapshot) {
      setAreas(RESTORABLE_AREAS.filter((a) => (changes.get(a.area) ?? 0) > 0 && (a.area === snapshot.area || snapshot.area === 'ROLLBACK' || snapshot.area === 'BLUEPRINT')).map((a) => a.area));
      setReason('');
    }
  }, [snapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!snapshot?.data) return null;
  const data = snapshot.data;
  const submit = () => {
    const labels = areas.map((a) => CONFIG_AREA_LABEL[a]).join(', ');
    const ok = mutateWs((d) => restoreBundle(d, data, areas), {
      config: { area: 'ROLLBACK', summary: `Rollback to v${snapshot.version}: ${labels}` },
      audit: { module: 'Configuration', action: 'config.rolled_back', target: `v${snapshot.version} → new version`, before: { areas: areas.map((a) => ({ area: a, changes: changes.get(a) ?? 0 })) }, after: { restoredFrom: snapshot.version, areas }, reason: reason.trim() },
    });
    if (ok) {
      toast.success(`Rolled back ${areas.length} area(s) to v${snapshot.version}`, 'Applied as a new configuration version. Devices receive it at their next config sync (simulated).');
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      icon={RotateCcw}
      tone="danger"
      size="lg"
      title={`Roll back to v${snapshot.version}?`}
      description={`${CONFIG_AREA_LABEL[snapshot.area]} · “${snapshot.summary}” · ${fmtDateTime(snapshot.at)} by ${snapshot.by}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon={RotateCcw} disabled={areas.length === 0 || reason.trim().length < 3} onClick={submit}>
            Roll back {areas.length} area(s)
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-ink-2">Choose which areas to restore. Areas you leave unticked keep their live configuration.</p>
      {(() => {
        const differing = RESTORABLE_AREAS.filter((a) => (changes.get(a.area) ?? 0) > 0);
        if (differing.length === 0)
          return (
            <Callout tone="success" className="mb-3">
              The live configuration already matches v{snapshot.version} in every restorable area — there is nothing to roll back.
            </Callout>
          );
        const own = RESTORABLE_AREAS.find((a) => a.area === snapshot.area);
        if (own && (changes.get(own.area) ?? 0) === 0)
          return (
            <Callout tone="info" className="mb-3">
              {CONFIG_AREA_LABEL[own.area]} in v{snapshot.version} is identical to live. Later changes exist in {differing.map((a) => CONFIG_AREA_LABEL[a.area]).join(', ')} — tick an area to restore it as it was at v{snapshot.version}.
            </Callout>
          );
        return null;
      })()}
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {RESTORABLE_AREAS.map((a) => {
          const n = changes.get(a.area) ?? 0;
          return (
            <div key={a.area} className={cn('rounded-lg border px-3 py-2', areas.includes(a.area) ? 'border-brand-300 bg-brand-50/50' : 'border-line')}>
              <Checkbox
                checked={areas.includes(a.area)}
                disabled={n === 0}
                onChange={(c) => setAreas((p) => (c ? [...p, a.area] : p.filter((x) => x !== a.area)))}
                label={CONFIG_AREA_LABEL[a.area]}
                description={n === 0 ? 'Identical to live' : `${n} difference(s) vs live`}
              />
            </div>
          );
        })}
      </div>
      {areas.includes('HIERARCHY') && (
        <Callout tone="warning" className="mb-4" title="Hierarchy rollback">
          Nodes added after v{snapshot.version} are deactivated, their active assignments are closed (effective_to = now) and their {term.customers.toLowerCase()} move to the nearest surviving ancestor. Historical assignments are kept.
        </Callout>
      )}
      <Field label="Reason" required hint="Recorded in the audit log">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={tr('p10.term.configReasonEg')} />
      </Field>
    </Dialog>
  );
}
