import { useMemo, useState } from 'react';
import { BookOpen, Copy, Gauge, ShieldCheck, Webhook as WebhookIcon } from 'lucide-react';
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  FilterBar,
  Panel,
  SearchInput,
  Segmented,
  Select,
  SimulatedBadge,
  type Column,
} from '@/components/ui';
import { useTenant, useWorkspace } from '@/hooks';
import { toast } from '@/store/toast';
import { addDays, fmtDateTime, localDateOf, relativeTime, todayISO } from '@/lib/time';
import { cn, downloadText, toCsv, uniq } from '@/lib/utils';
import type { WebhookDelivery } from '@/types';
import { simulatedApiLog, type ApiCallLog } from './meta';
import { DeliveriesTable, DeliveryDialog, copyText } from './Webhooks';

/* =================================================================== event history */
export function IntegrationHistoryTab() {
  const ws = useWorkspace();
  const [view, setView] = useState<'deliveries' | 'api'>('deliveries');
  const [q, setQ] = useState('');
  const [wh, setWh] = useState('');
  const [status, setStatus] = useState('');
  const [ev, setEv] = useState('');
  const [range, setRange] = useState('7');
  const [key, setKey] = useState('');
  const [cls, setCls] = useState('');
  const [openDl, setOpenDl] = useState<WebhookDelivery | null>(null);
  const since = range === 'all' ? '' : addDays(todayISO(), -Number(range));

  const deliveries = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ws.deliveries.filter(
      (d) => (!wh || d.webhookId === wh) && (!status || d.status === status) && (!ev || d.eventKey === ev) && (!since || localDateOf(d.at) >= since) && (!s || `${d.eventKey} ${d.payload} ${d.httpStatus}`.toLowerCase().includes(s)),
    );
  }, [ws.deliveries, wh, status, ev, since, q]);

  const calls = useMemo(() => simulatedApiLog(ws.apiKeys, 60), [ws.apiKeys]);
  const callRows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return calls.filter(
      (c) => (!key || c.keyId === key) && (!cls || String(c.status)[0] === cls) && (!since || localDateOf(c.at) >= since) && (!s || `${c.path} ${c.method} ${c.status} ${c.keyName}`.toLowerCase().includes(s)),
    );
  }, [calls, key, cls, since, q]);

  const eventKeys = uniq(ws.deliveries.map((d) => d.eventKey)).sort();

  const exportCsv = () => {
    if (view === 'deliveries') {
      const name = new Map(ws.webhooks.map((w) => [w.id, w.name]));
      downloadText(
        `webhook-deliveries-${todayISO()}.csv`,
        toCsv(deliveries.map((d) => ({ at: d.at, webhook: name.get(d.webhookId) ?? d.webhookId, event: d.eventKey, status: d.status, http: d.httpStatus, attempt: d.attempt, durationMs: d.durationMs }))),
        'text/csv',
      );
    } else {
      downloadText(`api-calls-${todayISO()}.csv`, toCsv(callRows.map((c) => ({ at: c.at, key: c.keyName, method: c.method, path: c.path, status: c.status, latencyMs: c.latencyMs, ip: c.ip }))), 'text/csv');
    }
    toast.success('CSV downloaded');
  };

  const callCols: Column<ApiCallLog>[] = [
    { key: 'at', header: 'Time', sortValue: (c) => c.at, cell: (c) => <span className="text-xs whitespace-nowrap" title={fmtDateTime(c.at)}>{relativeTime(c.at)}</span> },
    { key: 'key', header: 'API key', sortValue: (c) => c.keyName, cell: (c) => <span className="text-[13px]">{c.keyName}</span> },
    {
      key: 'req',
      header: 'Request',
      sortValue: (c) => c.path,
      cell: (c) => (
        <span className="font-mono text-xs">
          <span className={cn('mr-1.5 font-semibold', c.method === 'GET' ? 'text-sky-700' : 'text-amber-700')}>{c.method}</span>
          {c.path}
        </span>
      ),
    },
    { key: 'status', header: 'Status', align: 'right', sortValue: (c) => c.status, cell: (c) => <span className={cn('font-mono text-xs', c.status >= 500 ? 'text-red-600' : c.status >= 400 ? 'text-amber-700' : 'text-green-700')}>{c.status}</span> },
    { key: 'ms', header: 'Latency', hideBelow: 'md', align: 'right', sortValue: (c) => c.latencyMs, cell: (c) => <span className="text-xs">{c.latencyMs} ms</span> },
    { key: 'ip', header: 'Source IP', hideBelow: 'lg', sortValue: (c) => c.ip, cell: (c) => <span className="font-mono text-xs text-ink-3">{c.ip}</span> },
  ];

  return (
    <div className="space-y-4">
      <FilterBar
        right={
          <Button size="sm" onClick={exportCsv} disabled={view === 'deliveries' ? !deliveries.length : !callRows.length}>
            Export CSV
          </Button>
        }
      >
        <Segmented ariaLabel="Show"
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { key: 'deliveries', label: `Webhook deliveries` },
            { key: 'api', label: `API calls` },
          ]}
        />
        <SearchInput value={q} onChange={setQ} placeholder={view === 'deliveries' ? 'Search event, payload…' : 'Search path, key…'} className="w-full sm:w-56" />
        <Select
          selectSize="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: '1', label: 'Last 24 hours' },
            { value: '7', label: 'Last 7 days' },
            { value: '30', label: 'Last 30 days' },
            { value: 'all', label: 'All time' },
          ]}
          className="w-36"
        />
        {view === 'deliveries' ? (
          <>
            <Select selectSize="sm" value={wh} onChange={setWh} options={[{ value: '', label: 'All webhooks' }, ...ws.webhooks.map((w) => ({ value: w.id, label: w.name }))]} className="w-44" />
            <Select selectSize="sm" value={ev} onChange={setEv} options={[{ value: '', label: 'All events' }, ...eventKeys.map((k) => ({ value: k, label: k }))]} className="w-40" />
            <Select
              selectSize="sm"
              value={status}
              onChange={setStatus}
              options={[
                { value: '', label: 'Any status' },
                { value: 'SUCCESS', label: 'Success' },
                { value: 'RETRYING', label: 'Retrying' },
                { value: 'FAILED', label: 'Failed' },
              ]}
              className="w-32"
            />
          </>
        ) : (
          <>
            <Select selectSize="sm" value={key} onChange={setKey} options={[{ value: '', label: 'All keys' }, ...ws.apiKeys.map((k) => ({ value: k.id, label: k.name }))]} className="w-44" />
            <Select
              selectSize="sm"
              value={cls}
              onChange={setCls}
              options={[
                { value: '', label: 'Any status' },
                { value: '2', label: '2xx success' },
                { value: '4', label: '4xx client error' },
                { value: '5', label: '5xx server error' },
              ]}
              className="w-36"
            />
          </>
        )}
      </FilterBar>

      {view === 'deliveries' ? (
        <Panel title="Webhook deliveries" description={`${deliveries.length} deliveries · click a row for headers and payload`} bodyClassName="p-0">
          <DeliveriesTable rows={deliveries} showWebhook onOpen={setOpenDl} pageSize={15} />
        </Panel>
      ) : (
        <Panel title="API access log" description={`${callRows.length} calls`} actions={<SimulatedBadge label="Simulated log" title="Generated from your API keys for demonstration" />} bodyClassName="p-0">
          <DataTable rows={callRows} columns={callCols} rowKey={(c) => c.id} pageSize={15} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No API calls in this range" emptyDescription="Keys that have never been used produce no traffic." />
        </Panel>
      )}
      <DeliveryDialog delivery={openDl} onClose={() => setOpenDl(null)} />
    </div>
  );
}

/* =================================================================== developer reference */
function Code({ children, label }: { children: string; label?: string }) {
  return (
    <div className="min-w-0">
      {label && <div className="mb-1 text-xs font-semibold text-ink-3">{label}</div>}
      <div className="relative">
        <pre className="max-w-full overflow-x-auto rounded-lg bg-slate-900 p-3 pr-10 text-[11px] leading-5 text-slate-100">{children}</pre>
        <button type="button" onClick={() => copyText(children, 'Snippet copied')} className="absolute top-2 right-2 rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white" aria-label="Copy snippet">
          <Copy size={13} />
        </button>
      </div>
    </div>
  );
}

export function DevReferenceTab() {
  const tenant = useTenant();
  const ws = useWorkspace();
  const sampleKey = ws.apiKeys.find((k) => k.status === 'ACTIVE')?.prefix ?? 'bp_live_XXXX';
  const base = 'https://api.<platform-domain>/v1';
  return (
    <div className="space-y-4">
      <Callout tone="info" title="Reference only">
        Endpoint host, limits and payload shapes below illustrate the integration contract for this demo. No API is served from this frontend.
      </Callout>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="REST API" description="Every request carries the API key and the tenant code. Data is always scoped to that tenant." bodyClassName="p-4">
          <div className="space-y-3">
            <Code label="Request">{`curl -X GET "${base}/visits?updated_since=2026-12-01T00:00:00Z&limit=100" \\
  -H "Authorization: Bearer ${sampleKey}_••••••••" \\
  -H "X-Tenant-Code: ${tenant.code}" \\
  -H "Accept: application/json"`}</Code>
            <Code label="Response · 200">{`{
  "data": [
    {
      "id": "vis_81273",
      "employee_id": "emp_1042",
      "customer_id": "cus_5521",
      "status": "COMPLETED",
      "check_in": { "at": "2026-12-09T10:42:11+05:30", "distance_m": 38 },
      "form_version": 4
    }
  ],
  "next_cursor": "eyJpZCI6InZpc184MTI3MyJ9"
}`}</Code>
            <Code label="Create with idempotency">{`curl -X POST "${base}/orders" \\
  -H "Authorization: Bearer ${sampleKey}_••••••••" \\
  -H "X-Tenant-Code: ${tenant.code}" \\
  -H "Idempotency-Key: 7d1f0c2e-…" \\
  -H "Content-Type: application/json" \\
  -d '{ "customer_id": "cus_5521", "lines": [ { "sku": "SKU-101", "qty": 12 } ] }'`}</Code>
          </div>
        </Panel>
        <Panel title="Webhook payload & signature" description="Verify every delivery before trusting it." bodyClassName="p-4">
          <div className="space-y-3">
            <Code label="Headers">{`POST /hooks/beatplan HTTP/1.1
Content-Type: application/json
X-Beatplan-Event: visit.completed
X-Beatplan-Delivery: dlv_9f2c…
X-Beatplan-Timestamp: 1765276931
X-Beatplan-Signature: sha256=5c1e0b…`}</Code>
            <Code label="Body">{`{
  "id": "evt_4k2m9q1x",
  "event": "visit.completed",
  "tenant": "${tenant.code}",
  "occurred_at": "2026-12-09T10:58:02+05:30",
  "data": { "visit_id": "vis_81273", "employee_id": "emp_1042", "outcome": "ORDER_TAKEN" }
}`}</Code>
            <Code label="Verify (Node.js)">{`import crypto from "node:crypto";

function verify(rawBody, headers, secret) {
  const ts = headers["x-beatplan-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay window
  const expected = "sha256=" + crypto
    .createHmac("sha256", secret)
    .update(\`\${ts}.\${rawBody}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(headers["x-beatplan-signature"]));
}`}</Code>
          </div>
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Gauge size={15} className="text-brand-600" /> Rate limits
          </div>
          <ul className="space-y-1 text-xs text-ink-2">
            <li>Per key: 600 requests / minute, burst 100.</li>
            <li>Per tenant: 50,000 requests / day (by plan).</li>
            <li>Over the limit: HTTP 429 with a Retry-After header.</li>
            <li>Bulk reads: cursor pagination, max 500 rows per page.</li>
          </ul>
          <Badge className="mt-2">Illustrative values</Badge>
        </Card>
        <Card>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <WebhookIcon size={15} className="text-brand-600" /> Delivery guarantees
          </div>
          <ul className="space-y-1 text-xs text-ink-2">
            <li>At-least-once; de-duplicate on the event id.</li>
            <li>Respond 2xx within 10 s; anything else is retried.</li>
            <li>Back-off 1 min → 5 min → 30 min → 2 h → 6 h, up to the webhook's max attempts.</li>
            <li>Exhausted deliveries remain in the event history for manual retry.</li>
          </ul>
        </Card>
        <Card>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck size={15} className="text-brand-600" /> Security
          </div>
          <ul className="space-y-1 text-xs text-ink-2">
            <li>HTTPS only; keys are hashed at rest and shown once.</li>
            <li>Keys carry scopes and optional expiry; revoke instantly.</li>
            <li>Every API write is audited with the key as the actor.</li>
            <li>Tenant isolation: a key can never read another tenant's data.</li>
          </ul>
        </Card>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-ink-3">
        <BookOpen size={13} /> Full OpenAPI specification is published with the platform release (not part of this frontend demo).
      </p>
    </div>
  );
}
