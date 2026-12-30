import { useMemo, useState } from 'react';
import { Ban, CalendarClock, Copy, KeyRound, Plus, ShieldCheck, Zap } from 'lucide-react';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  Panel,
  Segmented,
  Select,
  SimulatedBadge,
  StatCard,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { useMe, usePerms, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { fmtCompact, fmtNumber } from '@/lib/format';
import { addDays, daysBetween, fmtDate, nowISO, relativeTime, todayISO } from '@/lib/time';
import { cn, uid, uniq } from '@/lib/utils';
import type { ApiKey } from '@/types';
import { API_SCOPES, maskKey, randomToken } from './meta';
import { copyText } from './Webhooks';

export const APIKEY_PERM = 'integration.apikey.manage';
const NEED = `Requires ${APIKEY_PERM}`;

function expiryState(k: ApiKey): { label: string; tone: 'neutral' | 'amber' | 'red' } {
  if (!k.expiresAt) return { label: 'Never', tone: 'neutral' };
  const d = daysBetween(todayISO(), k.expiresAt.slice(0, 10));
  if (d < 0) return { label: `Expired ${fmtDate(k.expiresAt)}`, tone: 'red' };
  if (d <= 30) return { label: `${fmtDate(k.expiresAt)} · ${d} d left`, tone: 'amber' };
  return { label: fmtDate(k.expiresAt), tone: 'neutral' };
}

export function ApiKeysTab() {
  const ws = useWorkspace();
  const perms = usePerms();
  const can = perms.has(APIKEY_PERM);
  const [showRevoked, setShowRevoked] = useState(true);
  const [create, setCreate] = useState(false);
  const [reveal, setReveal] = useState<{ name: string; key: string } | null>(null);

  const rows = useMemo(() => ws.apiKeys.filter((k) => showRevoked || k.status === 'ACTIVE'), [ws.apiKeys, showRevoked]);
  const active = ws.apiKeys.filter((k) => k.status === 'ACTIVE');
  const expiring = active.filter((k) => k.expiresAt && daysBetween(todayISO(), k.expiresAt.slice(0, 10)) <= 30);

  const revoke = async (k: ApiKey) => {
    const reason = await confirmWithReason({ title: `Revoke “${k.name}”?`, message: 'Requests using this key start failing with 401 immediately. This cannot be undone.', confirmLabel: 'Revoke key', tone: 'danger', requireReason: 'Reason for revoking' });
    if (!reason) return;
    const ok = mutateWs(
      (d) => {
        const x = d.apiKeys.find((y) => y.id === k.id);
        if (!x) throw new Error('Key not found.');
        if (x.status === 'REVOKED') throw new Error('Key is already revoked.');
        x.status = 'REVOKED';
      },
      { audit: { module: 'Integrations', action: 'apikey.revoked', target: k.name, before: { status: 'ACTIVE' }, after: { status: 'REVOKED' }, reason } },
    );
    if (ok) toast.success('API key revoked', k.name);
  };

  const cols: Column<ApiKey>[] = [
    {
      key: 'name',
      header: 'Key',
      sortValue: (k) => k.name,
      cell: (k) => (
        <div className="min-w-0">
          <div className={cn('font-medium', k.status === 'REVOKED' && 'text-ink-3 line-through')}>{k.name}</div>
          <div className="font-mono text-[11px] text-ink-3">{maskKey(k.prefix)}</div>
        </div>
      ),
    },
    {
      key: 'scopes',
      header: 'Scopes',
      hideBelow: 'md',
      sortable: false,
      cell: (k) => (
        <div className="flex max-w-xs flex-wrap gap-1">
          {k.scopes.map((s) => (
            <span key={s} className={cn('rounded px-1.5 py-0.5 font-mono text-[10px]', s.endsWith(':write') ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-ink-2')}>
              {s}
            </span>
          ))}
        </div>
      ),
    },
    { key: 'created', header: 'Created', hideBelow: 'xl', sortValue: (k) => k.createdAt, cell: (k) => <span className="text-xs text-ink-3">{fmtDate(k.createdAt)} · {k.createdBy}</span> },
    { key: 'used', header: 'Last used', hideBelow: 'lg', sortValue: (k) => k.lastUsedAt ?? '', cell: (k) => <span className="text-xs text-ink-3">{k.lastUsedAt ? relativeTime(k.lastUsedAt) : 'Never'}</span> },
    {
      key: 'exp',
      header: 'Expires',
      hideBelow: 'sm',
      sortValue: (k) => k.expiresAt ?? '9999',
      cell: (k) => {
        const e = expiryState(k);
        return e.tone === 'neutral' ? <span className="text-xs text-ink-3">{e.label}</span> : <Badge tone={e.tone}>{e.label}</Badge>;
      },
    },
    { key: 'calls', header: 'Calls (month)', hideBelow: 'md', align: 'right', sortValue: (k) => k.callsThisMonth, cell: (k) => <span className="text-xs tabular-nums">{fmtNumber(k.callsThisMonth)}</span> },
    { key: 'status', header: 'Status', sortValue: (k) => k.status, cell: (k) => <StatusBadge status={k.status} /> },
    {
      key: 'act',
      header: '',
      align: 'right',
      sortable: false,
      cell: (k) =>
        k.status === 'ACTIVE' ? (
          <Button size="xs" variant="ghost" icon={Ban} onClick={() => revoke(k)} disabled={!can} title={can ? 'Revoke' : NEED}>
            Revoke
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active keys" value={active.length} icon={KeyRound} />
        <StatCard label="Calls this month" value={fmtCompact(active.reduce((s, k) => s + k.callsThisMonth, 0))} icon={Zap} />
        <StatCard label="Expiring ≤ 30 days" value={expiring.length} icon={CalendarClock} />
        <StatCard label="Write-scoped keys" value={active.filter((k) => k.scopes.some((s) => s.endsWith(':write'))).length} icon={ShieldCheck} hint="review regularly" />
      </div>
      {!can && <Callout tone="warning">API keys are read-only for you · {NEED}.</Callout>}
      <Panel
        title="API keys"
        description="Server-to-server access to the tenant REST API. Keys are scoped, can expire, and are shown in full only once."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented ariaLabel="Show keys"
              size="sm"
              value={showRevoked ? 'all' : 'active'}
              onChange={(k) => setShowRevoked(k === 'all')}
              options={[
                { key: 'active', label: 'Active' },
                { key: 'all', label: 'All' },
              ]}
            />
            <Button size="sm" variant="primary" icon={Plus} onClick={() => setCreate(true)} disabled={!can} title={can ? undefined : NEED}>
              Create key
            </Button>
          </div>
        }
        bodyClassName="p-0"
      >
        {ws.apiKeys.length === 0 ? (
          <EmptyState icon={KeyRound} title="No API keys" description="Create a key for your ERP, BI tool or integration partner." />
        ) : (
          <DataTable rows={rows} columns={cols} rowKey={(k) => k.id} initialSort={{ key: 'status', dir: 'asc' }} emptyTitle="No active keys" />
        )}
      </Panel>
      <p className="text-xs text-ink-3">
        <SimulatedBadge className="mr-1.5" />
        Keys are generated in the browser for demonstration; they do not authenticate against any real API.
      </p>
      {create && (
        <CreateKeyDialog
          onClose={() => setCreate(false)}
          onCreated={(name, key) => {
            setCreate(false);
            setReveal({ name, key });
          }}
        />
      )}
      {reveal && (
        <Dialog
          open
          onClose={() => setReveal(null)}
          icon={KeyRound}
          title="Copy your API key now"
          description={`${reveal.name} — for security, the full key is shown only once.`}
          footer={
            <>
              <Button icon={Copy} onClick={() => copyText(reveal.key, 'API key copied')}>
                Copy
              </Button>
              <Button variant="primary" onClick={() => setReveal(null)}>
                Done
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="rounded-lg border border-line bg-slate-50 p-3 font-mono text-sm break-all select-all">{reveal.key}</div>
            <Callout tone="warning">Store it in a secrets manager. If it is lost, revoke it and create a new one — it cannot be retrieved later.</Callout>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function CreateKeyDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string, key: string) => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const [name, setName] = useState('');
  const [env, setEnv] = useState<'live' | 'test'>('live');
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiry, setExpiry] = useState('90');
  const [touched, setTouched] = useState(false);
  const groups = uniq(API_SCOPES.map((s) => s.group));
  const errs = {
    name: !name.trim() ? 'Name is required' : ws.apiKeys.some((k) => k.status === 'ACTIVE' && k.name.toLowerCase() === name.trim().toLowerCase()) ? 'An active key already has this name' : null,
    scopes: scopes.length === 0 ? 'Select at least one scope' : null,
  };
  const valid = !errs.name && !errs.scopes;
  const writes = scopes.filter((s) => s.endsWith(':write'));

  const save = () => {
    setTouched(true);
    if (!valid) return;
    const prefix = `bp_${env}_${randomToken(4)}`;
    const full = `${prefix}_${randomToken(32)}`;
    const ok = mutateWs(
      (d) => {
        d.apiKeys.unshift({ id: uid('key'), name: name.trim(), prefix, scopes, createdAt: nowISO(), createdBy: me.fullName, expiresAt: expiry === 'never' ? undefined : addDays(todayISO(), Number(expiry)), status: 'ACTIVE', callsThisMonth: 0 });
      },
      { audit: { module: 'Integrations', action: 'apikey.created', target: name.trim(), after: { prefix, scopes, expiresInDays: expiry, environment: env } } },
    );
    if (ok) onCreated(name.trim(), full);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      icon={KeyRound}
      title="Create API key"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={KeyRound} onClick={save} disabled={touched && !valid}>
            Create key
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Name" required error={touched ? errs.name : null} hint="Who or what uses it, e.g. “SAP connector (prod)”.">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Environment">
            <Segmented ariaLabel="Environment"
              value={env}
              onChange={setEnv}
              options={[
                { key: 'live', label: 'Live' },
                { key: 'test', label: 'Test' },
              ]}
            />
          </Field>
        </div>
        <Field label="Expiry">
          <Select
            value={expiry}
            onChange={setExpiry}
            options={[
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days (recommended)' },
              { value: '180', label: '180 days' },
              { value: '365', label: '1 year' },
              { value: 'never', label: 'No expiry (not recommended)' },
            ]}
          />
        </Field>
        <Field
          label="Scopes"
          required
          error={touched ? errs.scopes : null}
          action={
            <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => setScopes(API_SCOPES.filter((s) => !s.write).map((s) => s.key))}>
              All read-only
            </button>
          }
        >
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 rounded-lg border border-line p-3 sm:grid-cols-2">
            {groups.map((g) => (
              <div key={g}>
                <div className="mb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{g}</div>
                <div className="space-y-1">
                  {API_SCOPES.filter((s) => s.group === g).map((s) => (
                    <Checkbox
                      key={s.key}
                      checked={scopes.includes(s.key)}
                      onChange={(v) => setScopes((x) => (v ? [...x, s.key] : x.filter((k) => k !== s.key)))}
                      label={
                        <span>
                          {s.label} <span className={cn('font-mono text-[10px]', s.write ? 'text-amber-700' : 'text-ink-4')}>{s.key}</span>
                        </span>
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Field>
        {writes.length > 0 && <Callout tone="warning">Write scopes ({writes.join(', ')}) let this key change data. Every API write is audited with the key as the actor.</Callout>}
      </div>
    </Dialog>
  );
}
