import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  ArrowRight, Building2, Database, FlaskConical, FormInput, GitBranch, KeyRound, Layers, LayoutDashboard, LogIn, Network,
  Eraser, PackageOpen, ShieldCheck, Smartphone, UserRound, Users, Workflow,
} from 'lucide-react';
import { dataMode, usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { confirm } from '@/store/toast';
import { resetDemo } from '@/store/demo';
import { personasOf, switchTenant, switchUser, useEnsureTenant, useMe, useTenant } from '@/hooks';
import { useWorkspace } from '@/store/workspaces';
import { Avatar, Badge, Button, Select, StatusBadge } from '@/components/ui';

const PORTALS = [
  {
    key: 'SUPER_ADMIN',
    to: '/sa',
    icon: ShieldCheck,
    title: 'Super Admin portal',
    who: 'Sumago platform management team',
    points: ['Tenant onboarding, lifecycle & subscriptions', 'Hierarchy & user quotas per tenant', 'Industry Blueprint Studio, banners, app versions'],
  },
  {
    key: 'ORG',
    to: '/org',
    icon: Building2,
    title: 'Organization Admin portal',
    who: "Customer company's administrator",
    points: ['Hierarchy, roles, permissions & scopes', 'Entity, form, workflow & approval builders', 'Field operations, reports, integrations & audit'],
  },
  {
    key: 'MANAGER',
    to: '/mgr',
    icon: Users,
    title: 'Manager portal',
    who: 'Regional / area managers',
    points: ['Team live status & location', 'Beat plan approvals & approvals inbox', 'Performance & team reports (scoped to subtree)'],
  },
  {
    key: 'EMPLOYEE',
    to: '/me',
    icon: UserRound,
    title: 'Employee web portal',
    who: 'Field and office employees',
    points: ['My beat plan, visits and tasks', 'Attendance, leave and expenses', 'Profile, devices and quiet hours'],
  },
  {
    key: 'MOBILE',
    to: '/m',
    icon: Smartphone,
    title: 'Mobile app (web demo)',
    who: 'White-label Android / iOS field app',
    points: ['Org-code login, OTP & biometric unlock UI', 'Check-in, beat execution, dynamic visit forms', 'Offline sync queue & conflict handling'],
  },
] as const;

const ENGINES = [
  { label: 'Entity engine', to: '/org/studio/entities', icon: Database },
  { label: 'Form & UI builder', to: '/org/studio/forms', icon: FormInput },
  { label: 'Workflow engine', to: '/org/studio/workflows', icon: Workflow },
  { label: 'Hierarchy engine', to: '/org/hierarchy', icon: Network },
  { label: 'RBAC & scope engine', to: '/org/permissions', icon: KeyRound },
  { label: 'Approval & rule engine', to: '/org/studio/approval-rules', icon: GitBranch },
  { label: 'Industry Blueprint Studio', to: '/sa/blueprints', icon: Layers },
];

export default function Landing() {
  useEnsureTenant();
  const tenants = usePlatform((s) => s.tenants);
  const hasOrg = tenants.length > 0;
  const tenant = useTenant();
  const ws = useWorkspace();
  const me = useMe();
  const userId = useSession((s) => s.userId);
  const personas = useMemo(() => personasOf(ws), [ws]);
  const navigate = useNavigate();

  const openAs = (portal: (typeof PORTALS)[number]) => {
    useSession.setState({ webSignedIn: true });
    if (portal.key === 'MANAGER' && !personas.find((p) => p.userId === userId && p.suggestedPortal === 'MANAGER')) {
      const mgr = personas.find((p) => p.suggestedPortal === 'MANAGER');
      if (mgr) switchUser(mgr.userId);
    }
    if (portal.key === 'EMPLOYEE' && !personas.find((p) => p.userId === userId && p.suggestedPortal === 'EMPLOYEE')) {
      const emp = personas.find((p) => p.suggestedPortal === 'EMPLOYEE');
      if (emp) switchUser(emp.userId);
    }
    if (portal.key === 'ORG' && !personas.find((p) => p.userId === userId && p.suggestedPortal === 'ORG')) {
      const adm = personas.find((p) => p.suggestedPortal === 'ORG');
      if (adm) switchUser(adm.userId);
    }
    navigate(portal.to);
  };

  return (
    <div className="min-h-full bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-[13px] font-bold text-brand-contrast">SB</span>
          <span className="truncate text-sm font-semibold">Sumago Beatplan</span>
          <span className="hidden sm:inline-flex">
            <Badge tone="amber">Demo launcher · sample data</Badge>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button size="sm" variant="ghost" icon={LogIn} onClick={() => navigate('/login')}>
              <span className="sm:hidden">Sign in</span>
              <span className="hidden sm:inline">Sign in with org code</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <section className="mb-8 max-w-3xl">
          <h1 className="text-2xl leading-8 font-semibold tracking-tight">Demo launcher</h1>
          <p className="mt-2 text-[15px] text-ink-2">
            One product that each company configures for its own industry — hierarchy, roles, permissions, entities, forms, workflows and approval rules are metadata, not code. This launcher runs on sample data in this browser (demo mode) — pick a portal below to explore it.
          </p>
        </section>

        {!hasOrg && (
          <section className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-mint-strong bg-mint p-4">
            <div className="flex gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-mint-strong text-brand-700">
                <Building2 size={18} />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold">Start here: no organization yet</h2>
                <p className="mt-0.5 max-w-2xl text-[13px] text-ink-2">
                  The platform is empty. Step 1 is the Super Admin portal: onboard your first organization (company details, industry blueprint, plan, branding and its first Organization Admin). The other portals open for that organization afterwards.
                </p>
              </div>
            </div>
            <Button
              variant="primary"
              icon={ShieldCheck}
              onClick={() => {
                useSession.setState({ webSignedIn: true });
                navigate('/sa/tenants/new');
              }}
            >
              Onboard an organization
            </Button>
          </section>
        )}

        <section className={hasOrg ? 'mb-8 rounded-xl border border-line bg-surface p-4 shadow-card' : 'hidden'}>
          <div className="flex flex-wrap items-end gap-4">
            <div className="min-w-[260px] flex-1">
              <label className="mb-1 block text-[13px] font-medium text-ink-2">Organization (tenant) context</label>
              <Select
                value={tenant.id}
                onChange={(v) => switchTenant(v)}
                options={tenants.map((t) => ({ value: t.id, label: `${t.name} — ${t.industry} (${t.code})` }))}
              />
            </div>
            <div className="min-w-[260px] flex-1">
              <label className="mb-1 block text-[13px] font-medium text-ink-2">Acting as</label>
              <Select value={me.id} onChange={(v) => switchUser(v)} options={personas.map((p) => ({ value: p.userId, label: `${p.name} — ${p.roleName}` }))} />
            </div>
            <div className="flex items-center gap-2 pb-0.5">
              <Avatar name={me.fullName} />
              <div className="text-xs">
                <div className="font-medium text-ink">{tenant.branding.appName}</div>
                <StatusBadge status={tenant.status} />
              </div>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PORTALS.map((p) => (
            <article key={p.key} className="flex flex-col rounded-xl border border-line bg-surface p-4 shadow-card">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mint text-brand-700">
                  <p.icon size={18} />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold">{p.title}</h2>
                  <p className="text-xs text-ink-3">{p.who}</p>
                </div>
              </div>
              <ul className="mt-3 flex-1 space-y-1 text-[13px] text-ink-2">
                {p.points.map((pt) => (
                  <li key={pt} className="flex gap-2">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-4" />
                    {pt}
                  </li>
                ))}
              </ul>
              {hasOrg || p.key === 'SUPER_ADMIN' ? (
                <Button className="mt-4 self-start" variant={(hasOrg ? p.key === 'ORG' : p.key === 'SUPER_ADMIN') ? 'primary' : 'secondary'} iconRight={ArrowRight} onClick={() => openAs(p)}>
                  Open
                </Button>
              ) : (
                <p className="mt-4 text-xs text-ink-3">Available after the first organization is onboarded.</p>
              )}
            </article>
          ))}
          <article className="flex flex-col rounded-xl border border-line bg-surface p-4 shadow-card">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-ink-2">
                <LayoutDashboard size={18} />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold">The six dynamic engines</h2>
                <p className="text-xs text-ink-3">Jump straight to the configuration studios</p>
              </div>
            </div>
            <ul className="mt-3 grid grid-cols-1 gap-1">
              {ENGINES.map((e) => (
                <li key={e.to}>
                  <Link to={e.to} onClick={() => useSession.setState({ webSignedIn: true })} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px] text-ink-2 hover:bg-slate-50 hover:text-ink">
                    <e.icon size={14} className="text-ink-3" />
                    {e.label}
                  </Link>
                </li>
              ))}
            </ul>
          </article>
        </section>

        <section className="mt-8 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-dashed border-line-strong bg-surface/60 p-4 text-[13px] text-ink-2">
          <div className="flex max-w-3xl gap-2.5">
            <FlaskConical size={16} className="mt-0.5 shrink-0 text-ink-3" />
            <p>
              This is a frontend-only demonstration. There is no backend, database, real authentication, GPS, OTP, biometrics, push, payments or third-party integration — those actions are simulated in local state and labelled “Simulated”.
              Changes are kept in this browser's local storage. The mobile app here is a web demo shown in a device frame, not a native build.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                size="sm"
                icon={Eraser}
                onClick={async () => {
                  if (await confirm({ title: 'Clear all data?', message: 'Removes every organization, user, configuration and activity stored in this browser. You start again from an empty platform (Super Admin → onboard an organization).', confirmLabel: 'Clear all data', tone: 'danger' })) resetDemo('CLEAN');
                }}
              >
                Clear all data
              </Button>
              <Button
                size="sm"
                icon={PackageOpen}
                onClick={async () => {
                  if (await confirm({ title: 'Load sample data?', message: 'Replaces everything in this browser with 12 ready-made sample organizations and generated activity.', confirmLabel: 'Load sample data', tone: 'danger' })) resetDemo('SAMPLE');
                }}
              >
                Load sample data
              </Button>
            </div>
            <span className="text-xs text-ink-3">{dataMode() === 'CLEAN' ? 'Started empty' : 'Sample data loaded'} · {tenants.length} organization{tenants.length === 1 ? '' : 's'}</span>
          </div>
        </section>
      </main>
    </div>
  );
}
