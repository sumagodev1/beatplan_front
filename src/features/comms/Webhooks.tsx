import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Activity, CheckCircle2, Copy, KeyRound, Link2, PenLine, Plus, RefreshCw, RotateCw, Save, Send, Trash2, Webhook as WebhookIcon, XCircle } from 'lucide-react';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  KeyValue,
  NumberInput,
  Panel,
  Progress,
  Select,
  SimulatedBadge,
  StatCard,
  StatusBadge,
  Switch,
  type Column,
} from '@/components/ui';
import { usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { addMinutes, fmtDateTime, nowISO, relativeTime } from '@/lib/time';
import { cn, uid, uniq } from '@/lib/utils';
import type { Webhook, WebhookDelivery, Workspace } from '@/types';
import { WEBHOOK_EVENTS, fakeSignature, randomToken, samplePayload, validateWebhookUrl, webhookEventLabel } from './meta';

export const WEBHOOK_PERM = 'integration.webhook.manage';
const NEED = `Requires ${WEBHOOK_PERM}`;
const BACKOFF = ['1 min', '5 min', '30 min', '2 h', '6 h', '12 h', '24 h', '24 h', '24 h', '24 h'];

export async function copyText(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(what);
  } catch {
    toast.warning('Copy failed', 'Select the text and copy it manually.');
  }
}

/** Rolling success rate (≈ last 50 deliveries) after one more outcome. */
const roll = (rate: number, ok: boolean) => Math.round(((rate * 49 + (ok ? 100 : 0)) / 50) * 10) / 10;

/* ------------------------------------------------------------------ simulated delivery actions */
export function sendTestEvent(wh: Webhook, eventKey: string, tenantCode: string) {
  if (!wh.active) {
    toast.warning('Webhook is paused', 'Activate it before sending a test event.');
    return;
  }
  const at = nowISO();
  const payload = samplePayload(eventKey, tenantCode, at);
  const ok = Math.random() * 100 < Math.max(60, wh.successRate);
  const res = mutateWs(
    (d) => {
      const w = d.webhooks.find((x) => x.id === wh.id);
      if (!w) throw new Error('Webhook not found.');
      d.deliveries.unshift({
        id: uid('dlv'),
        webhookId: w.id,
        eventKey,
        at,
        status: ok ? 'SUCCESS' : w.maxAttempts > 1 ? 'RETRYING' : 'FAILED',
        httpStatus: ok ? 200 : 503,
        attempt: 1,
        durationMs: ok ? 120 + Math.round(Math.random() * 500) : 30000,
        payload,
        signature: fakeSignature(payload, w.id),
      });
      w.lastDeliveryAt = at;
      w.successRate = roll(w.successRate, ok);
    },
    { audit: { module: 'Integrations', action: 'webhook.test_sent', target: wh.name, after: { eventKey, result: ok ? 200 : 503 } } },
  );
  if (!res) return;
  if (ok) toast.success('Test event delivered · HTTP 200 (simulated)', `${eventKey} → ${new URL(wh.targetUrl).host}. No request left this browser.`);
  else toast.warning('Test event failed · HTTP 503 (simulated)', wh.maxAttempts > 1 ? `Retry scheduled in ${BACKOFF[0]}.` : 'No retries configured.');
}

export function retryDelivery(dl: WebhookDelivery, ws: Workspace) {
  const wh = ws.webhooks.find((w) => w.id === dl.webhookId);
  if (!wh) return toast.error('Webhook was deleted', 'This delivery can no longer be retried.');
  const ok = Math.random() < 0.75;
  const attempt = dl.attempt + 1;
  const status: WebhookDelivery['status'] = ok ? 'SUCCESS' : attempt >= wh.maxAttempts ? 'FAILED' : 'RETRYING';
  const res = mutateWs(
    (d) => {
      const x = d.deliveries.find((y) => y.id === dl.id);
      const w = d.webhooks.find((y) => y.id === dl.webhookId);
      if (!x || !w) throw new Error('Delivery not found.');
      x.attempt = attempt;
      x.status = status;
      x.httpStatus = ok ? 200 : 502;
      x.durationMs = ok ? 150 + Math.round(Math.random() * 400) : 30000;
      x.at = nowISO();
      w.lastDeliveryAt = x.at;
      w.successRate = roll(w.successRate, ok);
    },
    { audit: { module: 'Integrations', action: 'webhook.delivery_retried', target: `${wh.name} · ${dl.eventKey}`, before: { status: dl.status, attempt: dl.attempt }, after: { status, attempt } } },
  );
  if (!res) return;
  if (ok) toast.success(`Retry succeeded · attempt ${attempt} (simulated)`);
  else if (status === 'FAILED') toast.error(`Retry failed · attempts exhausted (${attempt}/${wh.maxAttempts})`, 'Moved to the dead-letter list (simulated).');
  else toast.warning(`Retry failed · attempt ${attempt}/${wh.maxAttempts} (simulated)`, `Next retry in ${BACKOFF[attempt - 1] ?? '24 h'}.`);
}

/* ------------------------------------------------------------------ deliveries table (shared with history) */
export function DeliveriesTable({ rows, showWebhook, onOpen, pageSize = 10 }: { rows: WebhookDelivery[]; showWebhook?: boolean; onOpen: (d: WebhookDelivery) => void; pageSize?: number }) {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const can = perms.has(WEBHOOK_PERM);
  const whName = new Map(ws.webhooks.map((w) => [w.id, w.name]));
  const cols: Column<WebhookDelivery>[] = [
    { key: 'at', header: 'Time', sortValue: (d) => d.at, cell: (d) => <span className="text-xs whitespace-nowrap" title={fmtDateTime(d.at)}>{relativeTime(d.at)}</span> },
    ...(showWebhook ? [{ key: 'wh', header: 'Webhook', sortValue: (d: WebhookDelivery) => whName.get(d.webhookId) ?? '', cell: (d: WebhookDelivery) => <span className="text-[13px]">{whName.get(d.webhookId) ?? <span className="text-ink-4">(deleted)</span>}</span> } satisfies Column<WebhookDelivery>] : []),
    { key: 'ev', header: 'Event', sortValue: (d) => d.eventKey, cell: (d) => <span className="font-mono text-xs" title={webhookEventLabel(d.eventKey, term)}>{d.eventKey}</span> },
    { key: 'status', header: 'Status', sortValue: (d) => d.status, cell: (d) => <StatusBadge status={d.status} /> },
    { key: 'http', header: 'HTTP', hideBelow: 'sm', align: 'right', sortValue: (d) => d.httpStatus, cell: (d) => <span className={cn('font-mono text-xs', d.httpStatus >= 400 ? 'text-red-600' : 'text-ink-2')}>{d.httpStatus}</span> },
    { key: 'att', header: 'Attempt', hideBelow: 'md', align: 'right', sortValue: (d) => d.attempt, cell: (d) => <span className="text-xs">{d.attempt}</span> },
    { key: 'ms', header: 'Duration', hideBelow: 'lg', align: 'right', sortValue: (d) => d.durationMs, cell: (d) => <span className="text-xs">{d.durationMs >= 30000 ? 'timeout' : `${d.durationMs} ms`}</span> },
    {
      key: 'act',
      header: '',
      align: 'right',
      sortable: false,
      cell: (d) =>
        d.status !== 'SUCCESS' ? (
          <Button
            size="xs"
            variant="ghost"
            icon={RotateCw}
            disabled={!can}
            title={can ? 'Retry now' : NEED}
            onClick={(e) => {
              e.stopPropagation();
              retryDelivery(d, ws);
            }}
          >
            Retry
          </Button>
        ) : null,
    },
  ];
  return <DataTable rows={rows} columns={cols} rowKey={(d) => d.id} onRowClick={onOpen} pageSize={pageSize} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No deliveries yet" emptyDescription="Send a test event to see a delivery here." />;
}

export function DeliveryDialog({ delivery, onClose }: { delivery: WebhookDelivery | null; onClose: () => void }) {
  const ws = useWorkspace();
  const perms = usePerms();
  if (!delivery) return null;
  const live = ws.deliveries.find((d) => d.id === delivery.id) ?? delivery;
  const wh = ws.webhooks.find((w) => w.id === live.webhookId);
  let pretty = live.payload;
  try {
    pretty = JSON.stringify(JSON.parse(live.payload), null, 2);
  } catch {
    /* keep raw */
  }
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Delivery · ${live.eventKey}`}
      description={wh ? `${wh.name} → ${wh.targetUrl}` : 'Webhook deleted'}
      footer={
        <>
          <Button icon={Copy} onClick={() => copyText(pretty, 'Payload copied')}>
            Copy payload
          </Button>
          {live.status !== 'SUCCESS' && wh && (
            <Button variant="primary" icon={RotateCw} onClick={() => retryDelivery(live, ws)} disabled={!perms.has(WEBHOOK_PERM)} title={perms.has(WEBHOOK_PERM) ? undefined : NEED}>
              Retry now
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <KeyValue
          cols={3}
          items={[
            { label: 'Status', value: <StatusBadge status={live.status} /> },
            { label: 'HTTP', value: <span className="font-mono">{live.httpStatus}</span> },
            { label: 'Attempt', value: wh && live.attempt > wh.maxAttempts ? `${live.attempt} (incl. manual retries)` : `${live.attempt}${wh ? ` of ${wh.maxAttempts}` : ''}` },
            { label: 'Sent', value: fmtDateTime(live.at) },
            { label: 'Duration', value: live.durationMs >= 30000 ? 'Timed out (30 s)' : `${live.durationMs} ms` },
            { label: 'Next retry', value: live.status === 'RETRYING' ? `≈ ${fmtDateTime(addMinutes(live.at, [1, 5, 30, 120, 360, 720][live.attempt - 1] ?? 1440))}` : '—' },
          ]}
        />
        <div>
          <div className="mb-1 text-xs font-semibold text-ink-3">Request headers</div>
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] leading-5 text-slate-100">
            {`POST ${wh ? new URL(wh.targetUrl).pathname : '/'}\nContent-Type: application/json\nX-Beatplan-Event: ${live.eventKey}\nX-Beatplan-Delivery: ${live.id}\nX-Beatplan-Timestamp: ${Math.floor(new Date(live.at).getTime() / 1000)}\nX-Beatplan-Signature: ${live.signature}`}
          </pre>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold text-ink-3">Payload</div>
          <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] leading-5 text-slate-100">{pretty}</pre>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-ink-3">
          <SimulatedBadge /> Signature shown for illustration — no HMAC is computed and no HTTP request is made.
        </p>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ webhooks tab */
export function WebhooksTab() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const can = perms.has(WEBHOOK_PERM);
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<Webhook | 'new' | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const openId = params.get('id');
  const open = openId ? ws.webhooks.find((w) => w.id === openId) : undefined;
  const setOpen = (id: string | null) => {
    const n = new URLSearchParams(params);
    if (id) n.set('id', id);
    else n.delete('id');
    setParams(n, { replace: true });
  };

  const dayAgo = addMinutes(nowISO(), -24 * 60);
  const recent = ws.deliveries.filter((d) => d.at >= dayAgo);
  const okRecent = recent.filter((d) => d.status === 'SUCCESS').length;
  const problems = ws.deliveries.filter((d) => d.status !== 'SUCCESS').length;

  const toggleActive = (w: Webhook, v: boolean) =>
    mutateWs(
      (d) => {
        const x = d.webhooks.find((y) => y.id === w.id);
        if (x) x.active = v;
      },
      { audit: { module: 'Integrations', action: 'webhook.updated', target: w.name, before: { active: w.active }, after: { active: v } } },
    );

  const cols: Column<Webhook>[] = [
    {
      key: 'name',
      header: 'Webhook',
      sortValue: (w) => w.name,
      cell: (w) => (
        <div className="min-w-0">
          <div className="font-medium">{w.name}</div>
          <div className="max-w-[260px] truncate font-mono text-[11px] text-ink-3">{w.targetUrl}</div>
        </div>
      ),
    },
    {
      key: 'events',
      header: 'Events',
      hideBelow: 'md',
      sortable: false,
      cell: (w) => (
        <div className="flex flex-wrap gap-1">
          {w.eventKeys.slice(0, 3).map((k) => (
            <span key={k} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
              {k}
            </span>
          ))}
          {w.eventKeys.length > 3 && <span className="text-[11px] text-ink-3">+{w.eventKeys.length - 3}</span>}
        </div>
      ),
    },
    {
      key: 'rate',
      header: 'Success',
      hideBelow: 'sm',
      sortValue: (w) => w.successRate,
      cell: (w) => (
        <div className="w-24">
          <div className={cn('text-xs font-medium', w.successRate < 90 ? 'text-amber-700' : 'text-ink-2')}>{w.successRate.toFixed(1)}%</div>
          <Progress value={w.successRate} size="sm" tone={w.successRate < 80 ? 'red' : w.successRate < 95 ? 'amber' : 'green'} />
        </div>
      ),
    },
    { key: 'last', header: 'Last delivery', hideBelow: 'lg', sortValue: (w) => w.lastDeliveryAt ?? '', cell: (w) => <span className="text-xs text-ink-3">{w.lastDeliveryAt ? relativeTime(w.lastDeliveryAt) : 'Never'}</span> },
    {
      key: 'active',
      header: 'Active',
      sortValue: (w) => (w.active ? 1 : 0),
      cell: (w) => (
        <span onClick={(e) => e.stopPropagation()} title={can ? undefined : NEED}>
          <Switch size="sm" checked={w.active} onChange={(v) => toggleActive(w, v)} disabled={!can} label={<span className="sr-only">Active</span>} />
        </span>
      ),
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      sortable: false,
      cell: (w) => (
        <Button
          size="xs"
          variant="ghost"
          icon={Send}
          disabled={!can || !w.active}
          title={!can ? NEED : !w.active ? 'Paused' : 'Send a test event'}
          onClick={(e) => {
            e.stopPropagation();
            sendTestEvent(w, w.eventKeys[0] ?? 'visit.completed', tenant.code);
          }}
        >
          Test
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active webhooks" value={`${ws.webhooks.filter((w) => w.active).length} / ${ws.webhooks.length}`} icon={WebhookIcon} />
        <StatCard label="Deliveries · 24 h" value={recent.length} icon={Activity} />
        <StatCard label="Success · 24 h" value={recent.length ? `${Math.round((okRecent / recent.length) * 100)}%` : '—'} icon={CheckCircle2} />
        <StatCard label="Failed / retrying" value={problems} icon={XCircle} hint="all time" />
      </div>
      <Panel
        title="Outbound webhooks"
        description="Signed HTTPS callbacks for domain events. At-least-once delivery with exponential back-off retries."
        actions={
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setEdit('new')} disabled={!can} title={can ? undefined : NEED}>
            New webhook
          </Button>
        }
        bodyClassName="p-0"
      >
        {ws.webhooks.length === 0 ? (
          <EmptyState
            icon={WebhookIcon}
            title="No webhooks yet"
            description="Push events such as completed visits or approved claims to your ERP, payroll or data lake."
            action={
              <Button size="sm" icon={Plus} onClick={() => setEdit('new')} disabled={!can}>
                New webhook
              </Button>
            }
          />
        ) : (
          <DataTable rows={ws.webhooks} columns={cols} rowKey={(w) => w.id} onRowClick={(w) => setOpen(w.id)} />
        )}
      </Panel>
      <p className="text-xs text-ink-3">
        <SimulatedBadge className="mr-1.5" />
        Deliveries in this demo are generated locally; no HTTP requests are sent to the target URLs.
      </p>

      {open && <WebhookDrawer wh={open} onClose={() => setOpen(null)} onEdit={() => setEdit(open)} onSecret={(v) => setSecret({ name: open.name, value: v })} />}
      {edit && (
        <WebhookDialog
          wh={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onCreated={(w, s) => {
            setSecret({ name: w, value: s });
          }}
        />
      )}
      <SecretOnceDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

function SecretOnceDialog({ secret, onClose }: { secret: { name: string; value: string } | null; onClose: () => void }) {
  if (!secret) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      icon={KeyRound}
      title="Copy the signing secret now"
      description={`${secret.name} — this is the only time the full secret is shown.`}
      footer={
        <>
          <Button icon={Copy} onClick={() => copyText(secret.value, 'Secret copied')}>
            Copy
          </Button>
          <Button variant="primary" onClick={onClose}>
            I have stored it
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg border border-line bg-slate-50 p-3 font-mono text-sm break-all select-all">{secret.value}</div>
        <Callout tone="warning">Store it in your receiver's configuration. Use it to verify the X-Beatplan-Signature header. Afterwards only the last four characters are visible.</Callout>
      </div>
    </Dialog>
  );
}

function WebhookDialog({ wh, onClose, onCreated }: { wh: Webhook | null; onClose: () => void; onCreated: (name: string, secret: string) => void }) {
  const term = useTerm();
  const [name, setName] = useState(wh?.name ?? '');
  const [url, setUrl] = useState(wh?.targetUrl ?? 'https://');
  const [events, setEvents] = useState<string[]>(wh?.eventKeys ?? []);
  const [attempts, setAttempts] = useState<number>(wh?.maxAttempts ?? 6);
  const [active, setActive] = useState(wh?.active ?? true);
  const [touched, setTouched] = useState(false);
  const urlErr = validateWebhookUrl(url);
  const errs = {
    name: !name.trim() ? 'Name is required' : null,
    url: urlErr,
    events: events.length === 0 ? 'Select at least one event' : null,
    attempts: attempts < 1 || attempts > 10 ? '1–10 attempts' : null,
  };
  const valid = !Object.values(errs).some(Boolean);
  const groups = uniq(WEBHOOK_EVENTS.map((e) => e.group));

  const save = () => {
    setTouched(true);
    if (!valid) return;
    const secret = wh ? null : `whsec_${randomToken(32)}`;
    const ok = mutateWs(
      (d) => {
        if (wh) {
          const x = d.webhooks.find((y) => y.id === wh.id);
          if (!x) throw new Error('Webhook not found.');
          Object.assign(x, { name: name.trim(), targetUrl: url.trim(), eventKeys: events, maxAttempts: attempts, active });
        } else {
          if (d.webhooks.some((y) => y.targetUrl === url.trim() && y.eventKeys.some((k) => events.includes(k)))) throw new Error('A webhook already sends one of these events to that URL.');
          d.webhooks.unshift({ id: uid('wh'), name: name.trim(), targetUrl: url.trim(), eventKeys: events, maxAttempts: attempts, active, createdAt: nowISO(), secretPreview: `whsec_••••••${secret!.slice(-4)}`, successRate: 100 });
        }
      },
      {
        audit: wh
          ? { module: 'Integrations', action: 'webhook.updated', target: name.trim(), before: { name: wh.name, targetUrl: wh.targetUrl, eventKeys: wh.eventKeys, maxAttempts: wh.maxAttempts, active: wh.active }, after: { name: name.trim(), targetUrl: url.trim(), eventKeys: events, maxAttempts: attempts, active } }
          : { module: 'Integrations', action: 'webhook.created', target: name.trim(), after: { targetUrl: url.trim(), eventKeys: events, maxAttempts: attempts, active, secret: 'generated (masked)' } },
      },
    );
    if (!ok) return;
    toast.success(wh ? 'Webhook updated' : 'Webhook created');
    onClose();
    if (secret) onCreated(name.trim(), secret);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      icon={WebhookIcon}
      title={wh ? `Edit ${wh.name}` : 'New webhook'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Save} onClick={save} disabled={touched && !valid}>
            {wh ? 'Save changes' : 'Create webhook'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" required error={touched ? errs.name : null}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ERP order sync" />
          </Field>
          <Field label="Max delivery attempts" error={errs.attempts} hint={`Back-off: ${BACKOFF.slice(0, Math.max(0, attempts - 1)).join(', ') || 'no retries'}`}>
            <NumberInput value={attempts} onChange={(v) => setAttempts(v ?? 1)} min={1} max={10} />
          </Field>
        </div>
        <Field label="Target URL" required error={touched || url.length > 8 ? errs.url : null} hint="HTTPS only; private and local hosts are blocked.">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://erp.example.com/hooks/beatplan" className="font-mono" />
        </Field>
        <Field label="Events" required error={touched ? errs.events : null} action={<span className="text-xs text-ink-3">{events.length} selected</span>}>
          <div className="grid max-h-64 grid-cols-1 gap-x-4 gap-y-3 overflow-y-auto rounded-lg border border-line p-3 sm:grid-cols-2">
            {groups.map((g) => (
              <div key={g}>
                <div className="mb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{g}</div>
                <div className="space-y-1">
                  {WEBHOOK_EVENTS.filter((e) => e.group === g).map((e) => (
                    <Checkbox
                      key={e.key}
                      checked={events.includes(e.key)}
                      onChange={(v) => setEvents((s) => (v ? [...s, e.key] : s.filter((k) => k !== e.key)))}
                      label={
                        <span>
                          {webhookEventLabel(e.key, term)} <span className="font-mono text-[10px] text-ink-4">{e.key}</span>
                        </span>
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Field>
        <Switch checked={active} onChange={setActive} label="Active" description="Paused webhooks keep their configuration but receive nothing." />
        {!wh && <p className="text-xs text-ink-3">A signing secret is generated on create and shown once.</p>}
      </div>
    </Dialog>
  );
}

function WebhookDrawer({ wh, onClose, onEdit, onSecret }: { wh: Webhook; onClose: () => void; onEdit: () => void; onSecret: (s: string) => void }) {
  const ws = useWorkspace();
  const tenant = useTenant();
  const term = useTerm();
  const perms = usePerms();
  const can = perms.has(WEBHOOK_PERM);
  const [eventKey, setEventKey] = useState(wh.eventKeys[0] ?? 'visit.completed');
  const [statusF, setStatusF] = useState('');
  const [openDl, setOpenDl] = useState<WebhookDelivery | null>(null);
  const deliveries = useMemo(() => ws.deliveries.filter((d) => d.webhookId === wh.id && (!statusF || d.status === statusF)), [ws.deliveries, wh.id, statusF]);
  const all = ws.deliveries.filter((d) => d.webhookId === wh.id);

  const rotate = async () => {
    const yes = await confirm({ title: 'Rotate signing secret?', message: 'The old secret stops working immediately. Update your receiver right after rotating.', confirmLabel: 'Rotate', tone: 'danger' });
    if (!yes) return;
    const s = `whsec_${randomToken(32)}`;
    const ok = mutateWs(
      (d) => {
        const x = d.webhooks.find((y) => y.id === wh.id);
        if (x) x.secretPreview = `whsec_••••••${s.slice(-4)}`;
      },
      { audit: { module: 'Integrations', action: 'webhook.secret_rotated', target: wh.name, before: { secret: wh.secretPreview }, after: { secret: 'rotated (masked)' } } },
    );
    if (ok) onSecret(s);
  };

  const remove = async () => {
    const yes = await confirm({ title: `Delete ${wh.name}?`, message: 'Events stop immediately. Past deliveries stay in the event history.', confirmLabel: 'Delete', tone: 'danger' });
    if (!yes) return;
    const ok = mutateWs(
      (d) => {
        d.webhooks = d.webhooks.filter((x) => x.id !== wh.id);
      },
      { audit: { module: 'Integrations', action: 'webhook.deleted', target: wh.name, before: { targetUrl: wh.targetUrl, eventKeys: wh.eventKeys } } },
    );
    if (ok) {
      toast.success('Webhook deleted');
      onClose();
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={wh.name}
      description={<span className="font-mono text-xs break-all">{wh.targetUrl}</span>}
      headerExtra={<StatusBadge status={wh.active ? 'ACTIVE' : 'PAUSED'} label={wh.active ? 'Active' : 'Paused'} />}
      footer={
        <div className="flex w-full flex-wrap gap-2">
          <Button size="sm" variant="ghost" icon={Trash2} onClick={remove} disabled={!can} title={can ? undefined : NEED}>
            Delete
          </Button>
          <div className="ml-auto flex gap-2">
            <Button size="sm" icon={PenLine} onClick={onEdit} disabled={!can} title={can ? undefined : NEED}>
              Edit
            </Button>
          </div>
        </div>
      }
    >
      <div className="max-w-[calc(100vw-2.5rem)] space-y-5">
        <KeyValue
          cols={2}
          items={[
            { label: 'Created', value: fmtDateTime(wh.createdAt) },
            { label: 'Last delivery', value: wh.lastDeliveryAt ? `${relativeTime(wh.lastDeliveryAt)}` : 'Never' },
            { label: 'Rolling success rate', value: <span className={cn(wh.successRate < 90 && 'text-amber-700')}>{wh.successRate.toFixed(1)}%</span> },
            { label: 'Max attempts', value: `${wh.maxAttempts} (${BACKOFF.slice(0, wh.maxAttempts - 1).join(' → ') || 'no retries'})` },
            {
              label: 'Signing secret',
              value: (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{wh.secretPreview}</span>
                  <Button size="xs" variant="ghost" icon={RefreshCw} onClick={rotate} disabled={!can} title={can ? undefined : NEED}>
                    Rotate
                  </Button>
                </span>
              ),
              full: true,
            },
            {
              label: 'Events',
              full: true,
              value: (
                <div className="flex flex-wrap gap-1">
                  {wh.eventKeys.map((k) => (
                    <Badge key={k} tone="blue">
                      {webhookEventLabel(k, term)}
                    </Badge>
                  ))}
                </div>
              ),
            },
          ]}
        />

        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Send size={14} /> Send test event <SimulatedBadge />
          </div>
          <div className="flex flex-wrap gap-2">
            <Select selectSize="sm" value={eventKey} onChange={setEventKey} options={uniq([...wh.eventKeys, ...WEBHOOK_EVENTS.map((e) => e.key)]).map((k) => ({ value: k, label: `${k}${wh.eventKeys.includes(k) ? '' : ' (not subscribed)'}` }))} className="min-w-0 flex-1" />
            <Button size="sm" variant="primary" icon={Send} onClick={() => sendTestEvent(wh, eventKey, tenant.code)} disabled={!can || !wh.active} title={!can ? NEED : !wh.active ? 'Activate the webhook first' : undefined}>
              Send
            </Button>
          </div>
          {!wh.active && <p className="mt-1.5 text-xs text-amber-700">Paused — activate the webhook to send events.</p>}
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-semibold">
              <Link2 size={14} /> Deliveries
              <span className="font-normal text-ink-3">
                · {all.filter((d) => d.status === 'SUCCESS').length}/{all.length} succeeded
              </span>
            </span>
            <Select
              selectSize="sm"
              value={statusF}
              onChange={setStatusF}
              options={[
                { value: '', label: 'All statuses' },
                { value: 'SUCCESS', label: 'Success' },
                { value: 'RETRYING', label: 'Retrying' },
                { value: 'FAILED', label: 'Failed' },
              ]}
              className="w-36"
            />
          </div>
          <div className="overflow-hidden rounded-lg border border-line">
            <DeliveriesTable rows={deliveries} onOpen={setOpenDl} pageSize={8} />
          </div>
        </div>
      </div>
      <DeliveryDialog delivery={openDl} onClose={() => setOpenDl(null)} />
    </Drawer>
  );
}
