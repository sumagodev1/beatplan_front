import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Ban, Clock, Eye, LifeBuoy, Lock, LogIn, Play, Square } from 'lucide-react';
import type { SupportSession } from '@/types';
import { fmtDateTime, nowISO, relativeTime } from '@/lib/time';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { switchTenant } from '@/hooks';
import { confirm, toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, DataTable, IconButton, KeyValue, PageHeader, Panel, SearchInput, Segmented, StatCard, StatusBadge, type Column } from '@/components/ui';
import { StartSupportDialog, endSupportSession, supportStatus } from '@/features/sa/shared';

type Row = SupportSession & { effective: 'ACTIVE' | 'EXPIRED' | 'REVOKED'; tenantName: string };

export default function SupportPage() {
  const navigate = useNavigate();
  const sessions = usePlatform((s) => s.supportSessions);
  const tenants = usePlatform((s) => s.tenants);
  const current = useSession((s) => s.support);
  const [startOpen, setStartOpen] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'ALL' | Row['effective']>('ALL');
  const now = nowISO();

  // Status is derived at render time so sessions flip to EXPIRED without a write.
  const rows: Row[] = sessions.map((s) => ({ ...s, effective: supportStatus(s), tenantName: tenants.find((t) => t.id === s.tenantId)?.name ?? s.tenantId }));
  const filtered = rows.filter((r) => (status === 'ALL' || r.effective === status) && (!q || `${r.tenantName} ${r.engineerName} ${r.ticketRef} ${r.reason}`.toLowerCase().includes(q.toLowerCase())));
  const active = rows.filter((r) => r.effective === 'ACTIVE');
  const mine = current && current.expiresAt > now ? rows.find((r) => r.id === current.sessionId && r.effective === 'ACTIVE') : undefined;
  const month = now.slice(0, 7);
  const thisMonth = rows.filter((r) => r.startedAt.slice(0, 7) === month);
  const avgMin = rows.length ? Math.round(rows.reduce((s, r) => s + Math.max(0, (Date.parse(r.expiresAt) - Date.parse(r.startedAt)) / 60000), 0) / rows.length) : 0;

  const revoke = async (r: Row) => {
    if (!(await confirm({ title: `Revoke support access to ${r.tenantName}?`, message: `${r.engineerName}'s read-only session (${r.ticketRef}) ends immediately.`, confirmLabel: 'Revoke', tone: 'danger' }))) return;
    endSupportSession(r.id, true);
    toast.success('Support session revoked');
  };

  const columns: Column<Row>[] = [
    {
      key: 'tenantName',
      header: 'Tenant',
      sortValue: (r) => r.tenantName,
      cell: (r) => (
        <div className="min-w-0">
          <Link to={`/sa/tenants/${r.tenantId}`} className="truncate font-medium hover:text-brand-600" onClick={(e) => e.stopPropagation()}>
            {r.tenantName}
          </Link>
          <div className="font-mono text-xs text-ink-3">{r.ticketRef}</div>
        </div>
      ),
    },
    { key: 'engineerName', header: 'Engineer', cell: (r) => <span className="whitespace-nowrap">{r.engineerName}</span>, hideBelow: 'sm' },
    { key: 'reason', header: 'Reason', sortable: false, cell: (r) => <span className="line-clamp-2 text-ink-2">{r.reason}</span>, hideBelow: 'lg' },
    {
      key: 'startedAt',
      header: 'Window',
      sortValue: (r) => r.startedAt,
      cell: (r) => (
        <div className="whitespace-nowrap text-[13px]">
          <div>{fmtDateTime(r.startedAt)}</div>
          <div className="text-xs text-ink-3">
            {r.durationMinutes} min granted{r.effective === 'ACTIVE' ? ` · ends ${relativeTime(r.expiresAt)}` : ''}
          </div>
        </div>
      ),
      hideBelow: 'md',
    },
    { key: 'actionsLogged', header: 'Logged views', align: 'right', cell: (r) => <span className="tabular-nums">{r.actionsLogged}</span>, hideBelow: 'xl' },
    { key: 'effective', header: 'Status', cell: (r) => <StatusBadge status={r.effective} /> },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (r) => (r.effective === 'ACTIVE' ? <IconButton icon={Ban} label="Revoke session" size="sm" variant="danger" onClick={() => revoke(r)} /> : null),
    },
  ];

  return (
    <>
      <PageHeader
        title="Support access"
        icon={LifeBuoy}
        description="Time-boxed, read-only access to a tenant workspace for troubleshooting — ticket-linked, notified to the Org Admin and fully audited."
        actions={
          <Button variant="primary" icon={Play} onClick={() => setStartOpen(true)}>
            Start support session
          </Button>
        }
      />
      <Callout tone="neutral" icon={Lock} className="mb-4" title="Access policy">
        <ul className="list-disc space-y-0.5 pl-4">
          <li>Read-only: every create, edit, approve and delete action is disabled while impersonating.</li>
          <li>Requires a support ticket reference and a reason; duration is 15, 30 or 60 minutes and cannot be extended — start a new session instead.</li>
          <li>The tenant's Org Admins are notified at start; each page view is written to both the platform and the tenant audit trail.</li>
          <li>Platform Owners and Admins can revoke any active session.</li>
        </ul>
      </Callout>
      {mine && current && (
        <Card className="mb-4 border-violet-200 bg-violet-50/60">
          <CardHeader
            icon={Eye}
            title={`You are in a read-only session for ${mine.tenantName}`}
            description={`Ticket ${mine.ticketRef} · ends ${relativeTime(current.expiresAt)}`}
            actions={
              <>
                <Button
                  icon={LogIn}
                  onClick={() => {
                    switchTenant(mine.tenantId);
                    navigate('/org');
                  }}
                >
                  Return to tenant
                </Button>
                <Button
                  variant="ghost"
                  icon={Square}
                  onClick={() => {
                    endSupportSession(mine.id, false);
                    toast.success('Support session ended');
                  }}
                >
                  End session
                </Button>
              </>
            }
          />
          <KeyValue cols={3} items={[{ label: 'Reason', value: mine.reason }, { label: 'Started', value: fmtDateTime(mine.startedAt) }, { label: 'Expires', value: fmtDateTime(current.expiresAt) }]} />
        </Card>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active now" value={active.length} icon={Clock} />
        <StatCard label="Sessions this month" value={thisMonth.length} />
        <StatCard label="Avg. session length" value={`${avgMin} min`} hint="Actual, incl. early ends" />
        <StatCard label="Revoked" value={rows.filter((r) => r.effective === 'REVOKED').length} />
      </div>
      <Panel
        title="Session history"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Tenant, ticket, engineer" className="w-full sm:w-56" />
            <Segmented<'ALL' | Row['effective']>
              size="sm"
              value={status}
              onChange={setStatus}
              options={[
                { key: 'ALL', label: 'All' },
                { key: 'ACTIVE', label: 'Active' },
                { key: 'EXPIRED', label: 'Expired' },
                { key: 'REVOKED', label: 'Revoked' },
              ]}
            />
          </div>
        }
      >
        <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort={{ key: 'startedAt', dir: 'desc' }} emptyTitle="No support sessions" emptyDescription="Sessions you start appear here with their full trail." />
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2 text-xs text-ink-3">
          <Badge tone="neutral">READ_ONLY</Badge> is the only access level offered. Org Admin notification is mandatory and cannot be turned off.
        </div>
      </Panel>
      <StartSupportDialog open={startOpen} onClose={() => setStartOpen(false)} />
    </>
  );
}
