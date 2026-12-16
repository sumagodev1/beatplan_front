/**
 * OA-11 Customer 360 (PHASE7_CONTRACT §4) on the API: profile with custom fields and contacts, location on the map,
 * beats, recent and upcoming visits, linked records and the timeline (changes, verification, visits). Actions: edit,
 * verify / reject (pending customers), deactivate with an impact preview (future visits, beats), reactivate.
 * Customers outside the viewer's scope answer 404.
 */
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { BadgeCheck, CalendarClock, History, Pencil, Power, Store, UserRound } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Button, Card, EmptyState, Field, Input, KeyValue, PageHeader, Tabs, Timeline } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { loadOptions } from '@/features/studio/publish';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { customersApi } from './api';
import type { Customer360, Impact } from './schemas';
import { CustomerFormDialog } from './Customers';
import { useCustomSchema } from './Employees';
import { VerifyDialog } from './CustomerQueues';
import { ImpactDialog, StatusPill, useMaster, useP7 } from './ui';

const TABS = ['overview', 'visits', 'timeline'] as const;
type Tab = (typeof TABS)[number];

export default function Customer360Page() {
  const { customerId = '' } = useParams();
  const p = useP7();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'overview';
  const res = useStudioCached(`p7-c360:${customerId}`, () => customersApi.view360(customerId), p.customerView);
  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [deact, setDeact] = useState<{ impact: Impact | null; error: unknown } | null>(null);
  const [activating, setActivating] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!p.customerView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error)) return <EmptyState icon={Store} heading="h1" title={t('p7.cust.notFound', { customer: term.customer })} action={<Link to="/org/customers" className="text-brand-700 hover:underline">{t('p7.cust.back', { customers: term.customers.toLowerCase() })}</Link>} />;
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  const v = res.data;
  const c = v.customer;
  const openDeactivate = async () => {
    setDeact({ impact: null, error: null });
    try {
      setDeact({ impact: await customersApi.deactivatePreview(c.id), error: null });
    } catch (e) {
      setDeact({ impact: null, error: e });
    }
  };
  return (
    <>
      <PageHeader
        icon={Store}
        title={c.name}
        badge={
          <span className="flex gap-1">
            <StatusPill status={c.status} />
            <StatusPill status={c.verificationStatus} />
          </span>
        }
        description={[c.code, c.phone, c.territoryName].filter(Boolean).join(' · ')}
        breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: c.name }]}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.customerVerify && c.verificationStatus === 'PENDING' && (
              <Button variant="primary" icon={BadgeCheck} onClick={() => setVerifying(true)} data-testid="p7-c360-verify">
                {t('p7.ver.review')}
              </Button>
            )}
            {p.customerEdit && c.status === 'ACTIVE' && (
              <Button icon={Pencil} onClick={() => setEditing(true)} data-testid="p7-c360-edit">
                {t('p7.edit')}
              </Button>
            )}
            {p.customerDeactivate && c.status === 'ACTIVE' && (
              <Button variant="danger" icon={Power} onClick={openDeactivate} data-testid="p7-c360-deactivate">
                {t('p7.cust.deactivate')}
              </Button>
            )}
            {p.customerDeactivate && c.status === 'INACTIVE' && (
              <Button icon={Power} onClick={() => setActivating(true)} data-testid="p7-c360-activate">
                {t('p7.cust.activate')}
              </Button>
            )}
          </div>
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => {
          const n = new URLSearchParams(params);
          n.set('tab', k);
          setParams(n, { replace: true });
        }}
        items={[
          { key: 'overview', label: t('p7.c360.overview'), icon: UserRound },
          { key: 'visits', label: t('p7.c360.visits'), icon: CalendarClock, count: v.visits.upcoming.length },
          { key: 'timeline', label: t('p7.c360.timeline'), icon: History },
        ]}
      />
      {tab === 'overview' && <Overview v={v} />}
      {tab === 'visits' && <Visits v={v} />}
      {tab === 'timeline' && (
        <Card data-testid="p7-c360-timeline">
          {v.timeline.length ? (
            <Timeline items={v.timeline.map((x) => ({ id: x.id, title: x.title, meta: `${new Date(x.at).toLocaleString()}${x.actorName ? ` · ${x.actorName}` : ''}`, body: x.detail ?? undefined }))} />
          ) : (
            <EmptyState compact title={t('p7.hist.empty')} />
          )}
        </Card>
      )}
      {editing && <CustomerFormDialog customer={c} onClose={() => setEditing(false)} />}
      {verifying && <VerifyDialog customer={c} onClose={() => setVerifying(false)} />}
      {deact && (
        <ImpactDialog
          open
          title={t('p7.cust.deactivateOf', { name: c.name })}
          impact={deact.impact}
          error={deact.error}
          loading={busy}
          confirmLabel={t('p7.cust.deactivate')}
          testId="p7-c360-deact-impact"
          onClose={() => setDeact(null)}
          onConfirm={async () => {
            if (!reason.trim()) return;
            setBusy(true);
            try {
              await customersApi.deactivate(c.id, { version: c.version, reason });
              setDeact(null);
              invalidateStudio();
              toast.success(t('p7.cust.deactivated', { name: c.name }));
            } catch (e) {
              setDeact((d) => (d ? { ...d, error: e } : d));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label={t('p7.reason')} required className="mt-3">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-c360-deact-reason" />
          </Field>
        </ImpactDialog>
      )}
      <ReasonDialog
        open={activating}
        title={t('p7.cust.activateOf', { name: c.name })}
        confirmLabel={t('p7.cust.activate')}
        onClose={() => setActivating(false)}
        onConfirm={async (r) => {
          await customersApi.activate(c.id, { version: c.version, reason: r });
          setActivating(false);
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      />
    </>
  );
}

function Overview({ v }: { v: Customer360 }) {
  const c = v.customer;
  const term = useTerm();
  const m = { type: useMaster('customer_type'), cat: useMaster('customer_category'), cls: useMaster('customer_class'), pri: useMaster('priority'), freq: useMaster('visit_frequency') };
  const cf = useCustomSchema('customer');
  const addr = [c.address.line1, c.address.line2, c.address.city, c.address.state, c.address.postalCode].filter(Boolean).join(', ');
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]" data-testid="p7-c360-overview">
      <div className="space-y-4">
        <Card>
          <KeyValue
            cols={3}
            items={[
              { label: t('p7.cust.type'), value: m.type.label(c.typeCode) },
              { label: t('p7.cust.category'), value: m.cat.label(c.categoryCode) },
              { label: t('p7.cust.class'), value: m.cls.label(c.customerClass) },
              { label: t('p7.cust.priority'), value: m.pri.label(c.priorityCode) },
              { label: t('p7.cust.frequency'), value: c.visitEveryDays ? t('p7.cust.everyN', { n: c.visitEveryDays }) : m.freq.label(c.visitFrequency) },
              { label: t('p7.cust.assigned'), value: c.assignedUserName ?? '—' },
              { label: term.territory, value: c.territoryName ?? '—' },
              { label: t('p7.cust.taxId'), value: c.taxId ?? '—' },
              { label: t('p7.emp.email'), value: c.email ?? '—' },
              { label: t('p7.cust.parent'), value: c.parentCustomerId ? <Link to={`/org/customers/${c.parentCustomerId}`} className="text-brand-700 hover:underline">{c.parentName ?? c.parentCustomerId}</Link> : '—' },
              { label: t('p7.cust.address'), value: addr || '—', full: true },
            ]}
          />
        </Card>
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.cust.contacts')}</h2>
          {c.contacts.length ? (
            <ul className="space-y-1 text-sm">
              {c.contacts.map((x, i) => (
                <li key={x.id ?? i}>
                  <span className="font-medium text-ink-1">{x.name}</span>
                  {x.isPrimary && <span className="ml-1 text-xs text-brand-700">({t('p7.terr.primary')})</span>}
                  <span className="text-ink-3"> {[x.role, x.phone, x.email].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.cust.noContacts')}</p>
          )}
        </Card>
        {cf.schema && (
          <Card data-testid="p7-c360-custom">
            <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.customFields')}</h2>
            <FormRenderer schema={cf.schema} values={c.customData} onChange={() => undefined} loadOptions={loadOptions} reviewMode disabled idPrefix="c360cf" />
          </Card>
        )}
        {v.records.length > 0 && (
          <Card>
            <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.records')}</h2>
            <ul className="space-y-1 text-sm">
              {v.records.map((r) => (
                <li key={`${r.entityKey}-${r.id}`}>
                  <Link to={`/org/records/${r.entityKey}?record=${r.id}`} className="text-brand-700 hover:underline">
                    {r.title || r.id}
                  </Link>
                  {r.state && <span className="text-ink-3"> · {r.state}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <div className="space-y-4">
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.location')}</h2>
          {c.lat !== null && c.lng !== null ? (
            <>
              <SimulatedMap markers={[{ id: c.id, pos: { lat: c.lat, lng: c.lng }, kind: 'pin', title: c.name }]} height={220} seed={`c-${c.id}`} compact />
              <p className="mt-1 text-xs text-ink-3">
                {c.lat.toFixed(5)}, {c.lng.toFixed(5)}
                {c.locationAccuracyM ? ` · ±${c.locationAccuracyM} m` : ''}
              </p>
            </>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.c360.noLocation')}</p>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.beats.title')}</h2>
          {c.beats.length ? (
            <ul className="space-y-1 text-sm">
              {c.beats.map((b) => (
                <li key={b.id}>
                  <Link to={`/org/beats/${b.id}`} className="text-brand-700 hover:underline">
                    {b.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.c360.noBeats')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Visits({ v }: { v: Customer360 }) {
  const list = (rows: Customer360['visits']['recent'], empty: string) =>
    rows.length ? (
      <ul className="divide-y divide-line text-sm">
        {rows.map((x) => (
          <li key={x.id} className="flex flex-wrap gap-2 py-1.5">
            <span className="font-mono text-[13px]">{x.date}</span>
            <span className="text-ink-1">{x.employeeName ?? '—'}</span>
            <span className="text-ink-3">{[x.status, x.beatName, x.outcome].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-ink-3">{empty}</p>
    );
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="p7-c360-visits">
      <Card>
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.upcoming')}</h2>
        {list(v.visits.upcoming, t('p7.c360.noUpcoming'))}
      </Card>
      <Card>
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.recent')}</h2>
        {list(v.visits.recent, t('p7.c360.noRecent'))}
      </Card>
    </div>
  );
}
