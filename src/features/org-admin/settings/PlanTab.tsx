import { useState } from 'react';
import { CheckCircle2, CreditCard, Gauge, Lock, Network, Send } from 'lucide-react';
import type { ModuleKey, Tenant, TreeKey, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { MODULE_LABEL, planById } from '@/data/plans';
import { levelUsage } from '@/lib/hierarchy';
import { fmtDate } from '@/lib/time';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Button, Callout, Card, CardHeader, Dialog, Field, KeyValue, Panel, QuotaMeter, SimulatedBadge, StatusBadge, Textarea } from '@/components/ui';
import { licenceInfo } from '../employeeOps';

const TREE_LABEL: Record<TreeKey, string> = { ORG_REPORTING: 'Reporting hierarchy', TERRITORY: 'Territory hierarchy' };

function Limit({ used, limit }: { used: number; limit: number | null }) {
  const over = limit !== null && used > limit;
  const at = limit !== null && used >= limit;
  return (
    <span className={cn('tabular', over ? 'font-semibold text-red-700' : at ? 'font-medium text-amber-700' : undefined)}>
      {used}
      <span className="text-ink-4"> / {limit === null ? '∞' : limit}</span>
    </span>
  );
}

export function PlanTab({ ws, tenant, actorName }: { ws: Workspace; tenant: Tenant; actorName: string }) {
  const plan = planById(tenant.planId);
  const lic = licenceInfo(ws, tenant);
  const [req, setReq] = useState(false);
  const [msg, setMsg] = useState('');
  const customEntities = ws.entities.filter((e) => !e.isSystem).length;
  const allModules = Object.keys(MODULE_LABEL) as ModuleKey[];
  const enabled = new Set(tenant.enabledModules);

  const send = () => {
    const ok = mutateWs(() => {}, { audit: { module: 'Settings', action: 'plan.change.requested', target: plan.name, after: { message: msg.trim(), requestedBy: actorName } } });
    if (ok) {
      toast.success('Request sent to Sumago (simulated)', 'Your account manager would follow up by email. No plan change happens until Sumago applies it.');
      setReq(false);
      setMsg('');
    }
  };

  return (
    <>
      <Callout
        tone="info"
        icon={Lock}
        className="mb-4"
        title="Managed by Sumago"
        action={
          <Button size="sm" icon={Send} onClick={() => setReq(true)}>
            Request a change
          </Button>
        }
      >
        Your plan, modules, licences and hierarchy quotas are set by the Sumago platform team. You configure everything else within these limits.
      </Callout>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Subscription" icon={CreditCard} />
          <div className="mb-3 flex items-baseline gap-2">
            <span className="text-xl font-semibold">{plan.name}</span>
            <span className="text-[13px] text-ink-3">{plan.segment}</span>
          </div>
          <KeyValue
            cols={1}
            items={[
              { label: 'Status', value: <StatusBadge status={tenant.status} /> },
              { label: 'Billing', value: tenant.billingCycle === 'ANNUAL' ? 'Annual' : 'Monthly' },
              { label: 'Period', value: `${fmtDate(tenant.subscriptionStart)} – ${fmtDate(tenant.subscriptionEnd)}` },
              ...(tenant.status === 'TRIAL' && tenant.trialEndsAt ? [{ label: 'Trial ends', value: fmtDate(tenant.trialEndsAt) }] : []),
              { label: 'Add-ons', value: tenant.addOns.length ? tenant.addOns.join(', ') : 'None' },
            ]}
          />
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Usage against limits" icon={Gauge} />
          <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
            <QuotaMeter label="Licensed users (active + invited)" used={lic.used} limit={lic.limit} />
            <QuotaMeter label="Storage (GB)" used={+tenant.usage.storageGb.toFixed(1)} limit={tenant.limits.storageGb} />
            <QuotaMeter label="API calls this month" used={tenant.usage.apiCalls} limit={tenant.limits.apiCallsPerMonth} />
            <QuotaMeter label="Custom entities" used={customEntities} limit={tenant.limits.maxEntities} />
            <QuotaMeter label="Workflows" used={ws.workflows.length} limit={tenant.limits.maxWorkflows} />
            <QuotaMeter label="Webhook calls this month" used={tenant.usage.webhookCalls} limit={null} />
          </div>
          <p className="mt-3 text-xs text-ink-3">
            API usage {fmtNumber(tenant.usage.apiCalls)} of {fmtNumber(tenant.limits.apiCallsPerMonth)} · figures are demo values <SimulatedBadge className="ml-1" />
          </p>
        </Card>
      </div>

      <Panel className="mt-4" title="Modules" description={`${enabled.size} of ${allModules.length} modules enabled on your plan`} bodyClassName="p-4">
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {allModules.map((m) => (
            <li key={m} className={cn('flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px]', enabled.has(m) ? 'border-line' : 'border-dashed border-line text-ink-4')}>
              {enabled.has(m) ? <CheckCircle2 size={15} className="shrink-0 text-emerald-600" /> : <Lock size={14} className="shrink-0" />}
              <span className="truncate">{MODULE_LABEL[m]}</span>
              {!enabled.has(m) && <span className="ml-auto shrink-0 text-xs">Not in plan</span>}
            </li>
          ))}
        </ul>
      </Panel>

      {(['ORG_REPORTING', 'TERRITORY'] as TreeKey[]).map((tree) => {
        const rows = levelUsage(ws, tenant, tree);
        return (
          <Panel
            key={tree}
            className="mt-4"
            title={
              <span className="flex items-center gap-2">
                <Network size={15} className="text-ink-3" /> {TREE_LABEL[tree]} quotas
              </span>
            }
            description={
              <>
                Levels in use <Limit used={rows.length} limit={tenant.maxHierarchyLevels} /> · quotas are enforced when you assign people or add nodes
              </>
            }
            bodyClassName="p-0"
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
                    <th className="px-4 py-2 font-medium">Level</th>
                    <th className="px-4 py-2 text-right font-medium">Nodes</th>
                    <th className="px-4 py-2 text-right font-medium">Users in level</th>
                    <th className="px-4 py-2 text-right font-medium">Busiest node (users)</th>
                    <th className="px-4 py-2 text-right font-medium">Most children</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.level.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-2">
                        <Badge className="mr-2">L{r.levelNo}</Badge>
                        {r.level.levelName}
                      </td>
                      <td className="px-4 py-2 text-right tabular">{r.nodeCount}</td>
                      <td className="px-4 py-2 text-right">
                        <Limit used={r.userCount} limit={r.quota?.maxUsersInLevel ?? null} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Limit used={r.maxUsersOnNode} limit={r.quota?.maxUsersPerNode ?? null} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Limit used={r.maxChildrenOnNode} limit={r.quota?.maxChildNodes ?? null} />
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-ink-3">
                        No levels defined yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        );
      })}

      <Dialog
        open={req}
        onClose={() => setReq(false)}
        title="Request a plan or quota change"
        description="Sent to your Sumago account manager"
        icon={Send}
        footer={
          <>
            <Button onClick={() => setReq(false)}>Cancel</Button>
            <Button variant="primary" disabled={msg.trim().length < 5} onClick={send}>
              Send request
            </Button>
          </>
        }
      >
        <Field label="What do you need?" hint="e.g. 50 more licences, Report Builder module, raise Area Manager quota to 8 per region">
          <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={4} autoFocus />
        </Field>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-3">
          <SimulatedBadge /> No email is actually sent; the request is recorded in your audit log.
        </p>
      </Dialog>
    </>
  );
}
