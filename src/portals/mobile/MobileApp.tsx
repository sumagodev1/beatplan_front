/**
 * Mobile field app — WEB PROTOTYPE of the React Native app (not a native build).
 * Desktop: a phone-sized device frame with a demo control panel. Small screens: fills the viewport.
 * Device capabilities (GPS, camera, biometrics, OTP, push, store updates, offline) are simulated.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import { BatteryMedium, ClipboardList, Home, Inbox, LayoutGrid, Menu, MonitorSmartphone, Route as RouteIcon, Signal, SlidersHorizontal, Store, Wifi, WifiOff, X } from 'lucide-react';
import { pendingFor } from '@/lib/approvals';
import { isTaskOverdue } from '@/lib/kpi';
import { contrastRatio, cn } from '@/lib/utils';
import { switchTenant, useTenant } from '@/hooks';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs, useWorkspace } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { createConflictScenario, perform, syncNow, useMobileWs } from './actions';
import { mobile, useMobile } from './store';
import { cmpVersion, deviceOf, mobilePersonas, todaysPlan, useMobileCtx, useNow } from './lib';
import { OverlayHost } from './ui';
import { BiometricOptInGate, ForceUpdateScreen, LockScreen, LoginScreen, useVersionStatus } from './screens/Auth';
import { HomeScreen } from './screens/Home';
import { BeatScreen } from './screens/Beat';
import { VisitScreen } from './screens/Visit';
import { AttendanceScreen } from './screens/Attendance';
import { MapScreen } from './screens/Map';
import { CustomerDetailScreen, CustomersScreen, NewCustomerScreen } from './screens/Customers';
import { TaskDetailScreen, TasksScreen } from './screens/Tasks';
import { ClaimDetailScreen, ExpensesScreen, NewExpenseScreen } from './screens/Expenses';
import { TeamScreen } from './screens/Team';
import { ApprovalDetailScreen, ApprovalsScreen } from './screens/Approvals';
import { SyncScreen } from './screens/Sync';
import { ProfileScreen } from './screens/Profile';
import { MoreScreen, NotificationsScreen } from './screens/More';
import { FormFillScreen, FormsScreen } from './screens/Forms';

const NOT_NATIVE = 'Web prototype of the React Native field app — not a native build';
const FRAME_W = 390;
const FRAME_H = 844;
const BEZEL = 12;

/* ------------------------------------------------------------------ helpers */
function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

function useViewportHeight(): number {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const f = () => setH(window.innerHeight);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return h;
}

function useBrandStyle(): CSSProperties {
  const tenant = useTenant();
  const c = tenant.branding.primary || '#2563eb';
  return { '--brand': c, '--brand-contrast': contrastRatio(c, '#ffffff') >= 3 ? '#ffffff' : '#101828' } as CSSProperties;
}

/* ------------------------------------------------------------------ root */
export default function MobileApp() {
  const small = useMediaQuery('(max-width: 720px)');
  const brand = useBrandStyle();
  const tenant = useTenant();
  const [panel, setPanel] = useState(false);
  useEffect(() => {
    const prev = document.title;
    document.title = `${tenant.branding.appName} · Mobile prototype`;
    return () => {
      document.title = prev;
    };
  }, [tenant.branding.appName]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__bpm = { mobile, perform, syncNow, createConflictScenario, getWs };
  }, []);

  if (small) {
    return (
      <div className="flex h-dvh flex-col bg-canvas" style={brand}>
        <div className="flex shrink-0 items-center gap-2 bg-slate-900 px-3 py-1.5 text-[11px] text-slate-200">
          <MonitorSmartphone size={13} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{NOT_NATIVE}</span>
          <button type="button" onClick={() => setPanel(true)} className="flex h-7 items-center gap-1 rounded-md bg-white/10 px-2 font-medium text-white">
            <SlidersHorizontal size={12} /> Demo
          </button>
        </div>
        <PhoneScreen />
        {panel && (
          <div className="fixed inset-0 z-50 flex flex-col bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[15px] font-semibold">Demo controls</span>
              <button type="button" onClick={() => setPanel(false)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-slate-100" aria-label="Close demo controls">
                <X size={20} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <DemoPanel onNavigate={() => setPanel(false)} />
            </div>
          </div>
        )}
      </div>
    );
  }
  return <DesktopStage brand={brand} />;
}

function DesktopStage({ brand }: { brand: CSSProperties }) {
  const vh = useViewportHeight();
  const tenant = useTenant();
  const natW = FRAME_W + BEZEL * 2;
  const natH = FRAME_H + BEZEL * 2;
  const scale = Math.min(1, Math.max(0.55, (vh - 92) / natH));
  return (
    <div className="flex min-h-dvh flex-col bg-slate-100">
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-5 py-2.5">
        <MonitorSmartphone size={18} className="text-ink-3" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-ink">{NOT_NATIVE}</div>
          <div className="text-[12px] text-ink-3">
            {tenant.id ? (
              <>
                White-labelled as <b>{tenant.branding.appName}</b> for {tenant.name}.
              </>
            ) : (
              <>No organization yet — onboard one in Super Admin first, then sign in here with its organization code.</>
            )}{' '}
            GPS, camera, biometrics, OTP, push and app-store updates are simulated; data stays in this browser.
          </div>
        </div>
        <a href="/" className="rounded-lg border border-line-strong px-3 py-1.5 text-[13px] font-medium text-ink-2 hover:bg-slate-50">
          Back to web portals
        </a>
      </div>
      <div className="flex flex-1 items-start justify-center gap-8 px-6 py-4">
        <div style={{ width: natW * scale, height: natH * scale }} className="relative shrink-0">
          <div className="absolute top-0 left-0 origin-top-left" style={{ width: natW, height: natH, transform: `scale(${scale})` }}>
            <div className="h-full w-full rounded-[52px] bg-slate-900 shadow-pop" style={{ padding: BEZEL }}>
              <div className="flex h-full w-full flex-col overflow-hidden rounded-[42px] bg-canvas" style={brand}>
                <StatusBar />
                <PhoneScreen />
                <div className="flex h-5 shrink-0 items-center justify-center bg-surface">
                  <span className="h-1 w-28 rounded-full bg-slate-800/80" />
                </div>
              </div>
            </div>
          </div>
        </div>
        <aside className="sticky top-4 w-[310px] shrink-0 rounded-xl border border-line bg-surface p-4 shadow-card" style={{ maxHeight: vh - 92, overflowY: 'auto' }}>
          <DemoPanel />
        </aside>
      </div>
    </div>
  );
}

function StatusBar() {
  const now = useNow(20000);
  const offline = useMobile((s) => s.offline);
  const userId = useMobile((s) => s.userId);
  const ws = useWorkspace();
  const battery = ws.live.find((l) => l.employeeId === userId)?.battery ?? 78;
  return (
    <div className="relative flex h-11 shrink-0 items-center justify-between bg-surface px-7 text-[13px] font-semibold text-ink">
      <span className="tabular">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
      <span className="absolute top-2 left-1/2 h-6 w-28 -translate-x-1/2 rounded-full bg-slate-900" aria-hidden />
      <span className="flex items-center gap-1.5">
        {offline ? <WifiOff size={15} aria-label="Offline" /> : <><Signal size={15} aria-hidden /><Wifi size={15} aria-hidden /></>}
        <BatteryMedium size={18} aria-hidden />
        <span className="text-[11px] tabular">{battery}%</span>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ app content inside the phone */
function PhoneScreen() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-canvas text-[15px]">
      <OverlayHost.Provider value={host}>
        <Gate />
      </OverlayHost.Provider>
      <div ref={setHost} className="pointer-events-none absolute inset-0 z-40 [&>*]:pointer-events-auto" />
    </div>
  );
}

function Gate() {
  const signedIn = useMobile((s) => s.signedIn);
  const locked = useMobile((s) => s.locked);
  const version = useVersionStatus();
  if (version.forced) return <ForceUpdateScreen />;
  if (!signedIn) return <LoginScreen />;
  if (locked) return <LockScreen />;
  return <SignedInApp />;
}

/** Session guards: tenant switch, deactivated user, suspended tenant, revoked device. */
function useSessionGuards(): boolean {
  const ws = useWorkspace();
  const sessionTenant = useSession((s) => s.tenantId);
  const tenant = useTenant();
  const { tenantId, userId } = useMobile();
  const me = ws.employees.find((e) => e.id === userId);
  const devs = userId ? ws.devices.filter((d) => d.employeeId === userId) : [];
  const revoked = devs.length > 0 && !devs.some((d) => d.status === 'ACTIVE') ? devs.find((d) => d.status === 'WIPE_PENDING' || d.status === 'REVOKED') : undefined;
  let reason: string | null = null;
  if (tenantId !== sessionTenant) reason = 'The demo switched to another organization. Sign in with its organization code.';
  else if (!me) reason = 'Your account was not found in this organization.';
  else if (me.status !== 'ACTIVE') reason = 'Your account has been deactivated by your administrator.';
  else if (tenant.status === 'SUSPENDED' || tenant.status === 'ARCHIVED') reason = `${tenant.name} is ${tenant.status.toLowerCase()} — the app is no longer available.`;
  else if (revoked) reason = revoked.status === 'WIPE_PENDING' ? 'This device was remotely wiped by your administrator. Local data has been cleared.' : 'This device was revoked by your administrator.';
  useEffect(() => {
    if (!reason) return;
    if (revoked?.status === 'WIPE_PENDING') mobile.set({ queue: [], conflicts: [] });
    mobile.signOut();
    toast.warning('Signed out', reason);
  }, [reason, revoked?.status]);
  return !reason;
}

function SignedInApp() {
  const ok = useSessionGuards();
  if (!ok) return null;
  return <AppShell />;
}

const TAB_ROOTS = ['/m/home', '/m/beat', '/m/customers', '/m/tasks', '/m/approvals', '/m/more'];

function AppShell() {
  const { pathname } = useLocation();
  const showTabs = TAB_ROOTS.includes(pathname.replace(/\/$/, ''));
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <Routes>
          <Route index element={<Navigate to="/m/home" replace />} />
          <Route path="home" element={<HomeScreen />} />
          <Route path="beat" element={<BeatScreen />} />
          <Route path="visit/:customerId" element={<VisitScreen />} />
          <Route path="attendance" element={<AttendanceScreen />} />
          <Route path="map" element={<MapScreen />} />
          <Route path="customers" element={<CustomersScreen />} />
          <Route path="customers/new" element={<NewCustomerScreen />} />
          <Route path="customers/:id" element={<CustomerDetailScreen />} />
          <Route path="tasks" element={<TasksScreen />} />
          <Route path="tasks/:id" element={<TaskDetailScreen />} />
          <Route path="expenses" element={<ExpensesScreen />} />
          <Route path="expenses/new" element={<NewExpenseScreen />} />
          <Route path="expenses/:id" element={<ClaimDetailScreen />} />
          <Route path="team" element={<TeamScreen />} />
          <Route path="approvals" element={<ApprovalsScreen />} />
          <Route path="approvals/:id" element={<ApprovalDetailScreen />} />
          <Route path="forms" element={<FormsScreen />} />
          <Route path="forms/:key" element={<FormFillScreen />} />
          <Route path="sync" element={<SyncScreen />} />
          <Route path="profile" element={<ProfileScreen />} />
          <Route path="notifications" element={<NotificationsScreen />} />
          <Route path="more" element={<MoreScreen />} />
          <Route path="*" element={<Navigate to="/m/home" replace />} />
        </Routes>
      </div>
      {showTabs && <TabBar />}
      <BiometricOptInGate />
    </div>
  );
}

function TabBar() {
  const { ws, me, term, isManager } = useMobileCtx();
  const conflicts = useMobile((s) => s.conflicts.length);
  const pending = pendingFor(ws, me.id).length;
  const overdue = ws.tasks.filter((t) => t.assigneeId === me.id && isTaskOverdue(t.status, t.dueDate)).length;
  const tabs: { to: string; icon: LucideIcon; label: string; badge?: number }[] = [
    { to: '/m/home', icon: Home, label: 'Home' },
    { to: '/m/beat', icon: RouteIcon, label: term.beat },
    { to: '/m/customers', icon: Store, label: term.customers },
    isManager ? { to: '/m/approvals', icon: Inbox, label: 'Approvals', badge: pending } : { to: '/m/tasks', icon: ClipboardList, label: term.tasks, badge: overdue },
    { to: '/m/more', icon: Menu, label: 'More', badge: conflicts || undefined },
  ];
  return (
    <nav className="grid shrink-0 grid-cols-5 border-t border-line bg-surface" aria-label="Main">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} className={({ isActive }) => cn('relative flex h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium', isActive ? 'text-brand-700' : 'text-ink-3')}>
          {({ isActive }) => (
            <>
              <span className={cn('flex h-7 w-12 items-center justify-center rounded-full', isActive && 'bg-brand-50')}>
                <t.icon size={21} strokeWidth={isActive ? 2.3 : 1.9} />
              </span>
              <span className="max-w-full truncate px-1">{t.label}</span>
              {!!t.badge && <span className="absolute top-1.5 left-1/2 ml-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10.5px] font-semibold text-white">{t.badge > 99 ? '99+' : t.badge}</span>}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/* ------------------------------------------------------------------ demo control panel */
function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-3 rounded-md px-1 py-1.5 text-left hover:bg-slate-50">
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{label}</span>
        {hint && <span className="block text-[11.5px] text-ink-3">{hint}</span>}
      </span>
      <span className={cn('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors', checked ? 'bg-brand-600' : 'bg-slate-300')}>
        <span className={cn('inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
      </span>
    </button>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="grid rounded-lg bg-slate-100 p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.key} type="button" onClick={() => onChange(o.key)} className={cn('h-7 rounded-md text-[12px] font-medium', value === o.key ? 'bg-surface text-ink shadow-sm' : 'text-ink-3')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SEL = 'h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-[13px]';

function DemoPanel({ onNavigate }: { onNavigate?: () => void }) {
  const navigate = useNavigate();
  const tenants = usePlatform((s) => s.tenants);
  const versions = usePlatform((s) => s.appVersions);
  const banners = usePlatform((s) => s.banners);
  const tenant = useTenant();
  const ws = useMobileWs();
  const st = useMobile();
  const personas = useMemo(() => mobilePersonas(ws), [ws]);
  const policy = versions.find((v) => v.platform === st.platform);
  const me = ws.employees.find((e) => e.id === st.userId);
  const isMgr = st.signedIn && me ? personas.find((p) => p.userId === me.id)?.suggestedPortal !== 'EMPLOYEE' || ws.roles.some((r) => me.roleIds.includes(r.id) && r.permissions.includes('gps.live.view')) : false;
  const dev = st.userId ? deviceOf(ws, st.userId) : undefined;
  const installed = st.installedVersion ?? dev?.appVersion ?? policy?.latestVersion ?? '';
  const versionOptions = useMemo(() => {
    if (!policy) return [];
    const [maj, min] = policy.minSupportedVersion.split('.').map(Number);
    const below = `${maj}.${Math.max(0, min - 1)}.4`;
    const list = [policy.latestVersion, policy.minSupportedVersion, below];
    if (dev?.appVersion) list.push(dev.appVersion);
    return Array.from(new Set(list)).sort((a, b) => cmpVersion(b, a));
  }, [policy, dev?.appVersion]);
  const mobileBanners = banners.filter((b) => b.active && b.channels.includes('MOBILE') && (b.audience === 'ALL' || b.tenantIds.includes(tenant.id)));
  const go = (to: string) => {
    navigate(to);
    onNavigate?.();
  };
  const signInAs = (userId: string) => {
    mobile.set({ signedIn: true, userId, tenantId: useSession.getState().tenantId, locked: false, biometricAsked: true, visitDrafts: {}, expenseDraft: [] });
    go('/m/home');
  };
  const nextStop = st.userId ? todaysPlan(ws, st.userId).stops.find((s) => s.status === 'PLANNED') : undefined;
  const activeVisit = st.userId ? ws.visits.find((v) => v.employeeId === st.userId && v.status === 'IN_PROGRESS') : undefined;
  const visitPath = activeVisit ? `/m/visit/${activeVisit.customerId}` : nextStop ? `/m/visit/${nextStop.customerId}?stop=${nextStop.id}` : '/m/beat';

  const screens: { n: number; label: string; run: () => void; need?: 'signin' | 'manager'; note?: string }[] = [
    { n: 1, label: 'Organization code login', run: () => { mobile.signOut(); go('/m'); } },
    { n: 2, label: 'OTP / password login', run: () => { mobile.signOut(); go('/m'); }, note: 'OTP 123456' },
    { n: 3, label: 'Biometric unlock', run: () => mobile.set({ locked: true }), need: 'signin' },
    { n: 4, label: 'Forced update / version gate', run: () => policy && mobile.set({ installedVersion: versionOptions[versionOptions.length - 1] }), note: 'sets an unsupported version' },
    { n: 5, label: 'Dynamic dashboard', run: () => go('/m/home'), need: 'signin' },
    { n: 6, label: "Today's beat plan", run: () => go('/m/beat'), need: 'signin' },
    { n: 7, label: 'Attendance check-in/out', run: () => go('/m/attendance'), need: 'signin' },
    { n: 8, label: 'GPS location map', run: () => go('/m/map'), need: 'signin' },
    { n: 9, label: 'Visit execution', run: () => go(visitPath), need: 'signin' },
    { n: 10, label: 'Dynamic visit / entity forms', run: () => go('/m/forms'), need: 'signin' },
    { n: 11, label: 'Photo & signature capture', run: () => go(visitPath), need: 'signin', note: 'inside a visit / task' },
    { n: 12, label: 'Customer search & onboarding', run: () => go('/m/customers'), need: 'signin' },
    { n: 13, label: 'Task management', run: () => go('/m/tasks'), need: 'signin' },
    { n: 14, label: 'Expense claims', run: () => go('/m/expenses'), need: 'signin' },
    { n: 15, label: 'Manager team view', run: () => go('/m/team'), need: 'manager' },
    { n: 16, label: 'Approvals inbox', run: () => go('/m/approvals'), need: 'signin' },
    { n: 17, label: 'Offline sync queue', run: () => go('/m/sync'), need: 'signin' },
    { n: 18, label: 'Sync conflict management', run: () => { if (st.userId) toast.info('Demo conflict prepared', createConflictScenario(st.userId)); go('/m/sync'); }, need: 'signin', note: 'creates a scenario' },
    { n: 19, label: 'Employee profile', run: () => go('/m/profile'), need: 'signin' },
  ];

  return (
    <div className="text-[13px]">
      <div className="mb-3 flex items-center gap-2">
        <LayoutGrid size={16} className="text-ink-3" />
        <span className="text-[14px] font-semibold">Demo controls</span>
        <span className="ml-auto rounded border border-dashed border-slate-300 px-1.5 text-[10.5px] text-slate-600">simulation</span>
      </div>

      <PanelSection title="Organization (white-label)">
        <select
          className={SEL}
          value={tenant.id}
          onChange={(e) => {
            const t = tenants.find((x) => x.id === e.target.value);
            if (!t) return;
            mobile.signOut();
            switchTenant(t.id);
            mobile.set({ prefillOrgCode: t.code, tenantId: t.id, dismissedBanners: [] });
            go('/m');
          }}
          aria-label="Organization"
        >
          {!tenants.length && <option value="">No organizations yet</option>}
          {tenants
            .filter((t) => t.status !== 'ARCHIVED')
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.code} ({t.status.toLowerCase()})
              </option>
            ))}
        </select>
        <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-ink-3">
          <span className="h-3.5 w-3.5 rounded" style={{ background: tenant.branding.primary }} /> {tenant.branding.appName} · org code <b className="text-ink-2">{tenant.code}</b>
        </div>
      </PanelSection>

      <PanelSection title="Signed in as">
        <select className={SEL} value={st.signedIn ? (st.userId ?? '') : ''} onChange={(e) => e.target.value && signInAs(e.target.value)} aria-label="Persona">
          <option value="">{st.signedIn ? '—' : 'Signed out — pick a persona'}</option>
          {personas.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.name} · {p.roleName}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11.5px] text-ink-3">Quick switch skips OTP and device binding. Field roles see tasks; managers get team & approvals.</p>
      </PanelSection>

      <PanelSection title="Device conditions">
        <Toggle label="Offline (airplane mode)" checked={st.offline} onChange={(v) => mobile.set({ offline: v })} hint={st.queue.filter((q) => q.status !== 'SYNCED').length ? `${st.queue.filter((q) => q.status !== 'SYNCED').length} queued` : undefined} />
        <Toggle label="Mock-location app active" checked={st.mockLocation} onChange={(v) => mobile.set({ mockLocation: v })} />
        <div className="mt-1.5 space-y-1.5">
          <div>
            <div className="mb-0.5 text-[11.5px] text-ink-3">Simulated GPS vs target</div>
            <Seg value={st.simPosition} onChange={(v) => mobile.set({ simPosition: v })} options={[{ key: 'NEAR', label: 'Inside radius' }, { key: 'FAR', label: 'Outside radius' }]} />
          </div>
          <div>
            <div className="mb-0.5 text-[11.5px] text-ink-3">Platform</div>
            <Seg value={st.platform} onChange={(v) => mobile.set({ platform: v })} options={[{ key: 'ANDROID', label: 'Android' }, { key: 'IOS', label: 'iOS' }]} />
          </div>
          <div>
            <div className="mb-0.5 text-[11.5px] text-ink-3">
              Installed app version {policy && <span>(min {policy.minSupportedVersion}, latest {policy.latestVersion}{policy.forceUpdate ? ', force update ON' : ''})</span>}
            </div>
            <select className={SEL} value={installed} onChange={(e) => mobile.set({ installedVersion: e.target.value, softUpdateDismissed: null })} aria-label="Installed version">
              {versionOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                  {policy && cmpVersion(v, policy.minSupportedVersion) < 0 ? ' — below minimum' : v === policy?.latestVersion ? ' — latest' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
        {mobileBanners.length > 0 && <p className="mt-1.5 text-[11.5px] text-ink-3">{mobileBanners.length} maintenance banner(s) target mobile — shown on the dashboard.</p>}
      </PanelSection>

      <PanelSection title="Actions">
        <div className="grid grid-cols-2 gap-1.5">
          <PanelBtn disabled={!st.signedIn} onClick={() => st.userId && toast.info('Demo conflict prepared', createConflictScenario(st.userId))}>Create sync conflict</PanelBtn>
          <PanelBtn disabled={!st.signedIn || st.offline} onClick={() => syncNow()}>Sync now</PanelBtn>
          <PanelBtn disabled={!st.signedIn} onClick={() => mobile.set({ locked: true })}>Lock app</PanelBtn>
          <PanelBtn disabled={!st.signedIn} onClick={() => { mobile.signOut(); go('/m'); }}>Sign out</PanelBtn>
          <PanelBtn
            className="col-span-2"
            onClick={() => {
              mobile.set({ queue: [], conflicts: [], offline: false, mockLocation: false, simPosition: 'NEAR', installedVersion: null, softUpdateDismissed: null, dismissedBanners: [], visitDrafts: {}, expenseDraft: [], lastSyncAt: null });
              toast.info('Mobile demo state reset', 'Outbox, conflicts, drafts and device conditions cleared.');
            }}
          >
            Reset device state
          </PanelBtn>
        </div>
      </PanelSection>

      <PanelSection title="Screens (19)">
        <ol className="space-y-0.5">
          {screens.map((s) => {
            const disabled = (s.need === 'signin' && !st.signedIn) || (s.need === 'manager' && (!st.signedIn || !isMgr));
            return (
              <li key={s.n}>
                <button type="button" disabled={disabled} onClick={s.run} className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45" title={disabled ? (s.need === 'manager' ? 'Sign in as a manager persona' : 'Sign in first') : undefined}>
                  <span className="w-5 shrink-0 text-right text-[11px] text-ink-4 tabular">{s.n}</span>
                  <span className="min-w-0 flex-1">
                    {s.label}
                    {s.note && <span className="text-[11px] text-ink-3"> · {s.note}</span>}
                    {s.need === 'manager' && !isMgr && <span className="text-[11px] text-ink-3"> · manager persona</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </PanelSection>
      <p className="text-[11.5px] leading-4 text-ink-3">Writes go to the same demo workspace the web portals use — approve a request here and it shows up there. Nothing is sent to a server.</p>
    </div>
  );
}

function PanelBtn({ children, onClick, disabled, className }: { children: ReactNode; onClick: () => void; disabled?: boolean; className?: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn('h-8 rounded-md border border-line-strong px-2 text-[12.5px] font-medium text-ink-2 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45', className)}>
      {children}
    </button>
  );
}
