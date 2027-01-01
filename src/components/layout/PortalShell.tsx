import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  AlertTriangle, ArrowLeftRight, Bell, Building2, CalendarX2, Check, ChevronDown, ChevronsLeft, ChevronsRight, CircleUserRound, FlaskConical, LayoutGrid,
  LogOut, Lock, Menu as MenuIcon, RotateCcw, ShieldAlert, Smartphone, X,
} from 'lucide-react';
import type { Tenant } from '@/types';
import { cn } from '@/lib/utils';
import { brandVars, DEFAULT_BRAND } from '@/lib/theme';
import { fmtDate, relativeTime } from '@/lib/time';
import { useApprovalsInboxCount } from '@/features/approvals/badge';
import { useSession, type PortalKey } from '@/store/session';
import { usePlatform } from '@/store/platform';
import { mutateWs, useWorkspace } from '@/store/workspaces';
import { confirm } from '@/store/toast';
import { resetDemo } from '@/store/demo';
import { authzWatch, isMockMode, platformAuth, signOutPlatform, signOutTenant, tenantAuth, tenantHome } from '@/auth';
import { t, tn } from '@/i18n';
import { apiConfig } from '@/api';
import { PORTAL_BASE, PORTAL_LABEL, allPersonasOf, permissionView, personasOf, resolveLink, switchTenant, switchUser, useMe, usePerms, useTenant, useTerm } from '@/hooks';
import { filterNav, recordsGateGroup, navGroupLabel, navItemForPath, navLabel, PORTAL_ACCESS_PERM, PORTAL_NAV, type NavGroup } from '@/app/nav';
import { isLivePath, routeGate } from '@/app/routeGate';
import { useGuideMenu } from '@/features/guide/store';
import { UserGuide } from '@/features/guide/UserGuide';
import { NotificationInbox, useUnreadCount } from '@/features/fieldwork/Notifications';
import { Avatar, Badge, Button, Callout, EmptyState, IconButton, Menu, Popover, StatusBadge } from '@/components/ui';
import { useAsync } from '@/auth/hooks';
import { platformApi } from '@/features/platform/api';
import { loadOrgEntitlements, moduleEnabled, useLoadOrgEntitlements, useOrgEntitlements } from '@/features/platform/orgEntitlements';
import { Banners } from './Banners';
import { rbacApi } from '@/features/rbac/api';
import { useActor } from '@/features/rbac/hooks';
import { serverNavToGroups, SURFACE_OF } from '@/features/rbac/navigation';
import { useServerAuthz } from '@/store/serverMe';
import { ReadOnlyNotice } from '@/features/platform/ui';
import { useTerminologySync } from '@/features/studio/terminologySync';

type WebPortal = Exclude<PortalKey, 'MOBILE'>;

/** Apply a white-label brand colour to the document (portals rendered into <body> inherit it). */
export function useBrandColor(color: string | undefined) {
  useEffect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(brandVars(color))) root.style.setProperty(k, v);
    return () => {
      for (const [k, v] of Object.entries(brandVars(DEFAULT_BRAND))) root.style.setProperty(k, v);
    };
  }, [color]);
}

export function PortalShell({ portal }: { portal: WebPortal }) {
  const tenantSession = tenantAuth.use((st) => st.status === 'authenticated');
  // Follow authorization changes made by someone else (audit P4-S10).
  useEffect(() => (portal !== 'SUPER_ADMIN' && tenantSession ? authzWatch.start() : undefined), [portal, tenantSession]);
  const tenant = useTenant();
  const isSA = portal === 'SUPER_ADMIN';
  // §11.9.2: the organization's terminology for useTerm, refreshed when its configuration version moves.
  const sessionTenantId = tenantAuth.use((st) => (st.status === 'authenticated' ? (st.user?.tenant.id ?? '') : ''));
  useTerminologySync(sessionTenantId, !isSA && tenantSession);
  useBrandColor(isSA ? DEFAULT_BRAND : tenant.branding.primary);
  const collapsed = useSession((s) => s.sidebarCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMobileOpen(false), [location.pathname]);

  return (
    <div className="flex h-full min-h-0">
      {/* UI review L5: keyboard users jump past the sidebar to the page. */}
      <a href="#main" className="sr-only z-[60] rounded-lg bg-surface px-3 py-2 text-sm font-medium text-brand-700 shadow-pop focus:not-sr-only focus:fixed focus:top-2 focus:left-2" data-testid="skip-to-content">
        {t('shell.skipToContent')}
      </a>
      {/* desktop sidebar */}
      <aside className={cn('on-dark hidden shrink-0 bg-hero text-white transition-[width] duration-150 lg:flex lg:flex-col', collapsed ? 'w-[68px]' : 'w-[252px]')}>
        <Sidebar portal={portal} collapsed={collapsed} />
      </aside>
      {/* mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="on-dark relative flex h-full w-[272px] animate-slide-in flex-col bg-hero text-white shadow-pop">
            <button type="button" onClick={() => setMobileOpen(false)} className="absolute top-3.5 right-3 rounded-md p-1 text-white/80 hover:bg-white/10 hover:text-white" aria-label="Close menu">
              <X size={18} />
            </button>
            {/* Close on every link press, not only when the path changes: a navigation held by the unsaved-changes
                guard ("Stay") must not leave the drawer open behind the dialog. */}
            <Sidebar portal={portal} collapsed={false} drawer onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar portal={portal} menuOpen={mobileOpen} onMenu={() => setMobileOpen(true)} />
        <Banners portal={portal} />
        <main id="main" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-x-clip overflow-y-auto focus:outline-none">
          <div className="mx-auto w-full max-w-[1480px] px-4 py-5 sm:px-6 lg:px-8">
            {isSA ? (
              <>
                <ReadOnlyNotice />
                <Outlet />
              </>
            ) : (
              <TenantGuard portal={portal}>{<Outlet />}</TenantGuard>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Enabled modules of the signed-in organization (ORG portal only; null = unknown → nothing hidden). */
function useOrgModules(portal: WebPortal): Set<string> | null {
  const tenantId = useTenant().id;
  const perms = usePerms();
  const isOrg = portal === 'ORG';
  const location = useLocation();
  // Re-check on entering the portal and on each top-level section change (entitlements change rarely; cheap call).
  const section = location.pathname.split('/')[2] ?? '';
  // The server gives them only with this right (a Business Head has the portal without it): nothing is asked, nothing hidden.
  useLoadOrgEntitlements(tenantId, isOrg && perms.has('org.profile.view'), section);
  const state = useOrgEntitlements();
  return isOrg && state.tenantKey === tenantId ? state.modules : null;
}

const lastServerNav = new Map<string, Awaited<ReturnType<typeof rbacApi.navigation>>>();

function useNav(portal: WebPortal): { groups: NavGroup[] | null; error: unknown; reload: () => void } {
  const perms = usePerms();
  const ws = useWorkspace();
  const modules = useOrgModules(portal);
  const tenantId = useSession((s) => s.tenantId);
  const userId = useSession((s) => s.userId);
  const authzVersion = useServerAuthz((s) => s.authz?.authzVersion);
  // Phase 4: the server menu (filtered by permissions + modules); the built-in menu while it loads or when unavailable.
  const server = useAsync(
    portal === 'SUPER_ADMIN' ? null : () => rbacApi.navigation(SURFACE_OF[portal]),
    [portal, tenantId, userId, authzVersion, ws.roles],
  );
  // UI review low 12: while a new menu loads after an authorization change, keep the last server menu of this person.
  const who = `${portal}|${tenantId}|${userId}`;
  if (server.data && !server.error) lastServerNav.set(who, server.data);
  const serverData = server.data ?? (server.error ? undefined : lastServerNav.get(who));
  const actor = useActor();
  const groups = useMemo(() => {
    if (portal === 'SUPER_ADMIN') return PORTAL_NAV.SUPER_ADMIN;
    // UI review L13: whole-tree items (orgScope) only for organization-wide holders of that permission.
    const orgOk = (key: string) => (actor.scopes?.[key]?.dataScope ?? actor.dataScope) === 'ORG';
    const narrow = (list: NavGroup[] | null) => list && list.map((g) => ({ ...g, items: g.items.filter((i) => !i.orgScope || orgOk(i.orgScope)) })).filter((g) => g.items.length > 0);
    const buildGroups = (): NavGroup[] | null => {
    // No portal access → no menu (the guard shows the "No access" screen instead).
    if (!perms.has(PORTAL_ACCESS_PERM[portal])) return [];
    // Code review L2: the server menu is already filtered by the caller's permissions, gates and modules — shown as is.
    // Until it first answers the sidebar shows a skeleton (null); the built-in menu only when the server cannot answer.
    if (!serverData && !server.error) return null;
    if (!isMockMode) {
      // Live mode (audit P4-S9): the menu comes only from GET /me/navigation, without screens still on sample data.
      if (!serverData) return [];
      return serverNavToGroups(serverData, PORTAL_NAV[portal])
        .map((g) => ({ ...g, items: g.items.filter((i) => isLivePath(i.to)) }))
        .filter((g) => g.items.length > 0);
    }
    const fromServer = Boolean(serverData && !server.error);
    const groups = fromServer ? serverNavToGroups(serverData!, PORTAL_NAV[portal]) : PORTAL_NAV[portal];
    // Phase 6: Records of studio entities come from the server menu (org.records → org-records-<key>).
    return fromServer ? groups.filter((g) => g.items.length > 0) : filterNav(groups, perms.has, (m) => moduleEnabled(modules, m));
    };
    return narrow(buildGroups());
  }, [portal, perms, modules, serverData, server.error, actor]);
  return { groups, error: !isMockMode && !serverData ? server.error : null, reload: server.reload };
}

function useBadges(portal: WebPortal, nav: NavGroup[] | null) {
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  const perms = usePerms();
  // Approvals (code review M8): the engine inbox count, only for people who may read the inbox and only when the menu
  // (already filtered by modules — server menu or built-in one) offers the approvals inbox.
  const inboxInMenu = Boolean(nav?.some((g) => g.items.some((i) => i.badge === 'approvals')));
  const inboxOn = (portal === 'ORG' || portal === 'MANAGER') && perms.has('approval.inbox.view') && inboxInMenu;
  const approvals = useApprovalsInboxCount(inboxOn);
  // PHASE9 §2: the unread count of the signed-in person's inbox (API), in both modes.
  const tenantLive = tenantAuth.use((st) => st.status === 'authenticated');
  const unread = useUnreadCount((tenantLive || isMockMode) && portal !== 'SUPER_ADMIN');
  return useMemo(() => {
    const out: Record<string, number> = {};
    if (approvals !== null) out.approvals = approvals;
    if (unread !== null) out.notifications = unread;
    // Live mode: the other counts come from the API in later phases — never from sample records.
    if (portal === 'SUPER_ADMIN' || !isMockMode) return out;
    return {
      ...out,
      notifications: unread ?? ws.notifications.filter((n) => n.userId === userId && !n.read).length,
      pendingCustomers: ws.customers.filter((c) => c.status === 'PENDING_VERIFICATION').length,
      tasks: ws.tasks.filter((t) => t.assigneeId === userId && ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'RETURNED'].includes(t.status)).length,
    } as Record<string, number>;
  }, [portal, approvals, unread, ws.notifications, ws.customers, ws.tasks, userId]);
}

function Sidebar({ portal, collapsed, drawer, onNavigate }: { portal: WebPortal; collapsed: boolean; drawer?: boolean; onNavigate?: () => void }) {
  const tenant = useTenant();
  const term = useTerm();
  const { groups: nav, error: navError, reload: reloadNav } = useNav(portal);
  useGuideMenu(nav);
  const badges = useBadges(portal, nav);
  const isSA = portal === 'SUPER_ADMIN';
  const location = useLocation();
  // The most specific item wins (e.g. "Onboard organization" on /sa/tenants/new, not also "Organizations").
  const activeKey = navItemForPath(nav ?? [], location.pathname)?.key;
  return (
    <>
      <div className={cn('flex h-16 shrink-0 items-center gap-2.5', collapsed ? 'justify-center px-2' : 'px-4')}>
        <Link to={PORTAL_BASE[portal]} onClick={onNavigate} className="flex min-w-0 items-center gap-2.5 rounded-lg">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mint-strong text-[13px] font-bold text-hero">{isSA ? 'SB' : tenant.branding.logoText}</span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-sm leading-5 font-semibold text-white">{isSA ? 'Sumago Beatplan' : tenant.branding.appName}</span>
              <span className="block truncate text-[11px] leading-4 text-white/70">{isSA ? 'Platform console' : PORTAL_LABEL[portal]}</span>
            </span>
          )}
        </Link>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 [scrollbar-color:rgb(255_255_255/0.25)_transparent]" aria-label={drawer ? t('shell.nav.drawer', { portal: PORTAL_LABEL[portal] }) : t('shell.nav.main', { portal: PORTAL_LABEL[portal] })} aria-busy={nav === null || undefined}>
        {nav === null && (
          <div className="space-y-2 px-1 py-1" data-testid="nav-loading">
            <span className="sr-only">{t('common.loading')}</span>
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className={cn('h-8 animate-pulse rounded-xl bg-white/10', collapsed ? 'mx-auto w-8' : i % 3 === 0 ? 'w-2/3' : 'w-full')} aria-hidden />
            ))}
          </div>
        )}
        {Boolean(navError) && !collapsed && (
          <div className="px-3 py-2 text-[13px] text-white/85" data-testid="nav-error" role="alert">
            <p>{t('shell.nav.error')}</p>
            <button type="button" onClick={reloadNav} className="mt-1.5 rounded-md px-2 py-1 font-medium text-white underline hover:bg-white/10">
              {t('shell.nav.retry')}
            </button>
          </div>
        )}
        {(nav ?? []).map((g) => (
          <div key={g.label} className="mb-3">
            {!collapsed ? <div className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-white/65 uppercase">{navGroupLabel(g)}</div> : <div className="mx-2 mb-1 border-t border-white/15" />}
            {g.items.map((it) => {
              const label = navLabel(it, term);
              const count = it.badge ? badges[it.badge] : 0;
              return (
                <NavLink
                  key={it.key}
                  to={it.to}
                  onClick={onNavigate}
                  end={it.end || (activeKey !== undefined && activeKey !== it.key)}
                  title={collapsed ? label : undefined}
                  className={({ isActive }) => {
                    return cn(
                      'group relative flex items-center gap-2.5 rounded-xl text-[13px] font-medium transition-colors',
                      isActive && 'active',
                      collapsed ? 'h-10 justify-center' : 'h-9 px-3',
                      isActive ? 'bg-mint-strong font-semibold text-hero' : 'text-white/85 hover:bg-white/10 hover:text-white',
                    );
                  }}
                >
                  <it.icon size={16} className="shrink-0" aria-hidden />
                  {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
                  {count > 0 &&
                    (collapsed ? (
                      <span className="absolute top-1 right-1.5 h-2 w-2 rounded-full bg-red-400 ring-2 ring-hero" />
                    ) : (
                      <span className="rounded-full bg-white/15 px-1.5 text-[11px] leading-4 font-semibold text-white tabular group-[.active]:bg-hero group-[.active]:text-white">{count > 99 ? '99+' : count}</span>
                    ))}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
      <div className={cn('shrink-0 border-t border-white/10 p-2.5', collapsed && 'flex flex-col items-center')}>
        {!collapsed && (
          <div className="mb-2 rounded-xl bg-white/[0.08] px-3 py-2 text-[11px] leading-4 text-white/75">
            <span className="inline-flex items-center gap-1 font-medium text-white">
              <FlaskConical size={11} /> {t(apiConfig.mode === 'live' ? 'shell.env.liveTitle' : 'shell.env.mockTitle')}
            </span>
            <span className="block">{t(apiConfig.mode === 'live' ? 'shell.env.liveBody' : 'shell.env.mockBody')}</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => useSession.setState((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }))}
          className={cn('hidden items-center gap-2 rounded-xl text-[13px] text-white/80 hover:bg-white/10 hover:text-white lg:flex', collapsed ? 'h-9 w-9 justify-center' : 'h-9 w-full px-3')}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          {!collapsed && 'Collapse'}
        </button>
      </div>
    </>
  );
}

function Topbar({ portal, menuOpen, onMenu }: { portal: WebPortal; menuOpen: boolean; onMenu: () => void }) {
  const isSA = portal === 'SUPER_ADMIN';
  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-5">
      <IconButton icon={MenuIcon} label="Open menu" aria-expanded={menuOpen} onClick={onMenu} className="lg:hidden" />
      <div className="min-w-0 flex-1 overflow-hidden">{isSA ? <PlatformContext /> : isMockMode ? <TenantSwitcher /> : <LiveOrgContext />}</div>
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
        <PortalSwitcher portal={portal} />
        {!isSA && isMockMode && <PersonaSwitcher portal={portal} />}
        <UserGuide portal={portal} />
        {isSA ? <PlatformAlerts /> : <NotificationBell portal={portal} />}
        <UserMenu portal={portal} />
      </div>
    </header>
  );
}

function PlatformContext() {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Badge tone="blue">Super Admin</Badge>
      <span className="hidden truncate text-[13px] text-ink-3 sm:inline">Sumago platform management</span>
    </div>
  );
}

/** Live mode: the signed-in organization (from the server); there is nothing to switch to. */
function LiveOrgContext() {
  const tenant = useTenant();
  return (
    <div className="flex min-w-0 items-center gap-2 px-1.5 sm:px-2" data-testid="live-org">
      <Building2 size={16} className="shrink-0 text-ink-3" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-[13px] leading-4 font-semibold">{tenant.name}</span>
        <span className="block truncate text-[11px] leading-4 text-ink-3">{t('shell.orgCode', { code: tenant.code })}</span>
      </span>
      <StatusBadge status={tenant.status} className="hidden md:inline-flex" />
    </div>
  );
}

function TenantSwitcher() {
  const tenant = useTenant();
  const tenants = usePlatform((s) => s.tenants);
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <Popover
      align="start"
      width={340}
      trigger={(p) => (
        <button type="button" {...p} className="flex max-w-full min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-slate-50 sm:px-2">
          <Building2 size={16} className="shrink-0 text-ink-3" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] leading-4 font-semibold">{tenant.name}</span>
            <span className="block truncate text-[11px] leading-4 text-ink-3">
              Org code {tenant.code} · {tenant.industry}
            </span>
          </span>
          <StatusBadge status={tenant.status} className="hidden md:inline-flex" />
          <ChevronDown size={14} className="shrink-0 text-ink-4" />
        </button>
      )}
    >
      {(close) => (
        <div className="p-1.5">
          <div className="px-2 pt-1 pb-2 text-xs text-ink-3">Switch organization (demo). Each tenant has its own isolated workspace.</div>
          {tenants.map((t: Tenant) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                switchTenant(t.id);
                close();
                const base = location.pathname.split('/')[1];
                navigate(`/${base === 'mgr' || base === 'me' ? 'org' : base}`);
              }}
              className={cn('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50', t.id === tenant.id && 'bg-brand-50')}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-white" style={{ background: t.branding.primary }}>
                {t.branding.logoText}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{t.name}</span>
                <span className="block truncate text-[11px] text-ink-3">
                  {t.code} · {t.industry}
                </span>
              </span>
              <StatusBadge status={t.status} />
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function PortalSwitcher({ portal }: { portal: WebPortal }) {
  const navigate = useNavigate();
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  const pv = permissionView(ws, userId);
  const items = (['SUPER_ADMIN', 'ORG', 'MANAGER', 'EMPLOYEE', ...(isMockMode ? ['MOBILE'] : [])] as PortalKey[]).map((p) => ({
    label: PORTAL_LABEL[p] + (p === 'MOBILE' ? ' (demo)' : ''),
    icon: p === 'MOBILE' ? Smartphone : p === portal ? Check : LayoutGrid,
    hint: p === 'SUPER_ADMIN' ? 'platform' : p !== 'MOBILE' && !pv.has(PORTAL_ACCESS_PERM[p as Exclude<PortalKey, 'SUPER_ADMIN'>]) ? 'no access' : undefined,
    onClick: () => navigate(PORTAL_BASE[p]),
  }));
  return (
    <Menu
      width={250}
      header={<div className="text-xs text-ink-3">Open another portal</div>}
      items={items}
      trigger={(p) => (
        <button type="button" {...p} className="hidden h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-ink-2 hover:bg-slate-100 md:inline-flex">
          <ArrowLeftRight size={14} />
          {PORTAL_LABEL[portal]}
          <ChevronDown size={13} className="text-ink-4" />
        </button>
      )}
    />
  );
}

function PersonaSwitcher({ portal }: { portal: WebPortal }) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const everyone = useMemo(() => allPersonasOf(ws), [ws]);
  const [pq, setPq] = useState('');
  const personas = useMemo(() => {
    const n = pq.trim().toLowerCase();
    return (n ? everyone.filter((p) => p.name.toLowerCase().includes(n) || p.roleName.toLowerCase().includes(n)) : everyone).slice(0, 60);
  }, [everyone, pq]);
  return (
    <Popover
      width={330}
      trigger={(p) => (
        <button type="button" {...p} aria-label={`Acting as ${me.fullName}. Switch user`} className="flex h-9 items-center gap-2 rounded-lg px-1.5 hover:bg-slate-100">
          <Avatar name={me.fullName} size="sm" />
          <span className="hidden min-w-0 text-left xl:block">
            <span className="block max-w-[140px] truncate text-[13px] leading-4 font-medium">{me.fullName}</span>
            <span className="block max-w-[140px] truncate text-[11px] leading-4 text-ink-3">{perms.roles.map((r) => r.name).join(', ')}</span>
          </span>
          <ChevronDown size={13} className="text-ink-4" />
        </button>
      )}
    >
      {(close) => (
        <div className="p-1.5">
          <div className="px-2 pt-1 pb-2 text-xs text-ink-3">
            Act as another user (demo identity switch). Menus, actions and visible data follow that user's roles and data scope.
          </div>
          {everyone.length > 8 && (
            <div className="px-1 pb-1.5">
              <input
                value={pq}
                onChange={(e) => setPq(e.target.value)}
                placeholder="Search people or roles…"
                aria-label="Search people or roles"
                className="h-8 w-full rounded-md border border-line px-2.5 text-[13px] outline-none focus:border-brand-400"
              />
            </div>
          )}
          <div className="max-h-[min(60vh,420px)] overflow-y-auto">
          {personas.length === 0 && <div className="px-2 py-3 text-center text-xs text-ink-3">No active person matches.</div>}
          {personas.map((p) => (
            <button
              key={p.userId}
              type="button"
              onClick={() => {
                switchUser(p.userId);
                close();
                const target = portal === 'ORG' && p.suggestedPortal !== 'ORG' ? PORTAL_BASE[p.suggestedPortal] : portal === 'EMPLOYEE' ? '/me' : PORTAL_BASE[portal === 'MANAGER' && p.suggestedPortal === 'EMPLOYEE' ? 'EMPLOYEE' : portal];
                navigate(target);
              }}
              className={cn('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50', p.userId === me.id && 'bg-brand-50')}
            >
              <Avatar name={p.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{p.name}</span>
                <span className="block truncate text-[11px] text-ink-3">
                  {p.roleName} · {p.scope.replace(/_/g, ' ').toLowerCase()}
                </span>
              </span>
              <span className="text-[11px] text-ink-4">{PORTAL_LABEL[p.suggestedPortal]}</span>
            </button>
          ))}
          </div>
          {everyone.length === 1 && (
            <div className="px-2 pt-1.5 pb-1 text-[11px] text-ink-4">Only active people appear here. New employees appear once they sign in for the first time.</div>
          )}
        </div>
      )}
    </Popover>
  );
}

/** PHASE9 §2: the bell reads the signed-in person's inbox from the API; the sample bell only without a tenant session. */
function NotificationBell({ portal }: { portal: WebPortal }) {
  // Mock mode answers the inbox for the acting persona too (same shapes as the API).
  const live = tenantAuth.use((st) => st.status === 'authenticated') || isMockMode;
  return live ? <LiveNotificationBell portal={portal} /> : <SampleNotificationBell portal={portal} />;
}

const NOTIFY_CENTRE: Record<WebPortal, string | null> = { ORG: '/org/notifications', MANAGER: '/mgr/notifications', EMPLOYEE: '/me/notifications', SUPER_ADMIN: null };
function LiveNotificationBell({ portal }: { portal: WebPortal }) {
  const unread = useUnreadCount(true);
  const centre = NOTIFY_CENTRE[portal];
  return (
    <Popover width={400} trigger={(p) => <IconButton icon={Bell} label={t('p9.notif.title')} badge={unread ?? 0} {...p} data-testid="p9-bell" />}>
      {(close) => (
        <div className="max-h-[70vh] overflow-y-auto p-3" data-testid="p9-bell-panel">
          <NotificationInbox compact onNavigate={close} />
          {centre && (
            <div className="mt-2 border-t border-line pt-2">
              <Link to={centre} onClick={close} className="text-xs font-medium text-brand-700 hover:underline">
                {t('p9.notif.openCentre')}
              </Link>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}

function SampleNotificationBell({ portal }: { portal: WebPortal }) {
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  const navigate = useNavigate();
  const mine = useMemo(() => ws.notifications.filter((n) => n.userId === userId).slice(0, 30), [ws.notifications, userId]);
  const unread = mine.filter((n) => !n.read).length;
  const markAll = () =>
    mutateWs(
      (d) => {
        d.notifications.forEach((n) => {
          if (n.userId === userId) n.read = true;
        });
      },
      { quiet: true },
    );
  return (
    <Popover
      width={380}
      trigger={(p) => <IconButton icon={Bell} label="Notifications" badge={unread} {...p} />}
    >
      {(close) => (
        <div>
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button type="button" onClick={markAll} className="text-xs font-medium text-brand-700 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          {mine.length === 0 ? (
            <EmptyState icon={Bell} title="You're all caught up" compact />
          ) : (
            <ul className="divide-y divide-line">
              {mine.slice(0, 12).map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      mutateWs(
                        (d) => {
                          const x = d.notifications.find((y) => y.id === n.id);
                          if (x) x.read = true;
                        },
                        { quiet: true },
                      );
                      close();
                      navigate(resolveLink(portal, n.link));
                    }}
                    className="flex w-full gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : n.priority === 'HIGH' ? 'bg-red-500' : 'bg-brand-600')} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[13px] leading-5', n.read ? 'text-ink-2' : 'font-medium text-ink')}>{n.title}</span>
                      <span className="line-clamp-2 block text-xs text-ink-3">{n.body}</span>
                      <span className="mt-0.5 block text-[11px] text-ink-4">
                        {n.module} · {relativeTime(n.at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {portal === 'ORG' && (
            <div className="border-t border-line px-4 py-2">
              <Link to="/org/notifications" onClick={close} className="text-xs font-medium text-brand-700 hover:underline">
                Open notification center
              </Link>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}

function PlatformAlerts() {
  const navigate = useNavigate();
  // Alerts come from the platform dashboard (GET /platform/dashboard): payments overdue, subscriptions ending soon,
  // open maintenance windows. Errors simply show no alerts (the dashboard page shows the error state).
  const dash = useAsync(() => platformApi.dashboard().catch(() => null), []);
  const alerts = useMemo(() => {
    const out: { id: string; title: string; body: string; to: string; tone: 'red' | 'amber' | 'sky' }[] = [];
    const d = dash.data;
    if (!d) return out;
    if (d.paymentsOverdue > 0) out.push({ id: 'overdue', title: tn('shell.alerts.overdue', d.paymentsOverdue), body: t('shell.alerts.overdueBody'), to: '/sa/subscriptions', tone: 'red' });
    for (const e of d.expiringIn30Days.slice(0, 8)) out.push({ id: `exp_${e.tenantId}`, title: t('shell.alerts.expiring', { name: e.name, date: fmtDate(e.endDate) }), body: e.autoRenew ? t('shell.alerts.autoRenew') : t('shell.alerts.noAutoRenew'), to: `/sa/tenants/${e.tenantId}?tab=subscription`, tone: e.autoRenew ? 'sky' : 'amber' });
    if (d.openMaintenanceWindows > 0) out.push({ id: 'mnt', title: tn('shell.alerts.maintenance', d.openMaintenanceWindows), body: t('shell.alerts.maintenanceBody'), to: '/sa/banners', tone: 'amber' });
    return out;
  }, [dash.data]);
  return (
    <Popover width={380} trigger={(p) => <IconButton icon={Bell} label={t('shell.alerts.title')} badge={alerts.length} {...p} />}>
      {(close) => (
        <div>
          <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">{t('shell.alerts.title')}</div>
          {alerts.length === 0 ? (
            <EmptyState icon={Bell} title={t('shell.alerts.none')} compact />
          ) : (
            <ul className="divide-y divide-line">
              {alerts.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      navigate(a.to);
                    }}
                    className="flex w-full gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', a.tone === 'red' ? 'bg-red-500' : a.tone === 'amber' ? 'bg-amber-500' : 'bg-sky-500')} />
                    <span>
                      <span className="block text-[13px] font-medium">{a.title}</span>
                      <span className="block text-xs text-ink-3">{a.body}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Popover>
  );
}

/** Sample-data tools (load / clear / prototype): mock mode only — never in live mode, on any portal. */
export function showDemoTools(isSA: boolean, mock: boolean): boolean {
  void isSA;
  return mock;
}

function UserMenu({ portal }: { portal: WebPortal }) {
  const navigate = useNavigate();
  const isSA = portal === 'SUPER_ADMIN';
  const platformUserId = useSession((s) => s.platformUserId);
  const pu = usePlatform((s) => s.platformUsers.find((u) => u.id === platformUserId));
  const platformUser = platformAuth.use((s) => s.user);
  const me = useMe();
  const name = isSA ? (platformUser?.name ?? pu?.name ?? 'Platform admin') : me.fullName;
  const sub = isSA ? (platformUser?.email ?? pu?.email ?? '') : me.email;
  const demoMenuItems = [
    { label: 'Mobile app demo', icon: Smartphone, onClick: () => navigate('/m') },
    { divider: true, label: '' },
    {
      label: 'Clear all data (start empty)',
      icon: RotateCcw,
      onClick: async () => {
        if (await confirm({ title: 'Clear all data?', message: 'Removes every organization, user, configuration and activity stored in this browser. You start again from an empty platform (Super Admin → onboard an organization).', confirmLabel: 'Clear all data', tone: 'danger' })) resetDemo('CLEAN');
      },
    },
    {
      label: 'Load sample data',
      icon: RotateCcw,
      onClick: async () => {
        if (await confirm({ title: 'Load sample data?', message: 'Replaces everything in this browser with 12 ready-made sample organizations and generated activity.', confirmLabel: 'Load sample data', tone: 'danger' })) resetDemo('SAMPLE');
      },
    },
  ];
  return (
    <Menu
      width={260}
      header={
        <div className="flex items-center gap-2.5">
          <Avatar name={name} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium">{name}</div>
            <div className="truncate text-xs text-ink-3">{sub}</div>
          </div>
        </div>
      }
      items={[
        // The profile opens inside the current portal (ORG / MANAGER / EMPLOYEE all have a profile route).
        ...(isSA ? [] : [{ label: t('shell.myProfile'), icon: CircleUserRound, onClick: () => navigate(`${PORTAL_BASE[portal]}/profile`) }]),
        { label: 'Portal home', icon: LayoutGrid, onClick: () => navigate('/') },
        // Demo tools rewrite the browser sample store: never in the live Super Admin console (P3-B11). Org portals
        // keep them in live mode until their screens move to the API (Phases 4–7).
        ...(showDemoTools(isSA, isMockMode) ? demoMenuItems : []),
        {
          label: 'Sign out',
          icon: LogOut,
          onClick: async () => {
            if (isSA) await signOutPlatform();
            else await signOutTenant();
            navigate(isSA ? '/sa/login' : '/login');
          },
        },
      ]}
      trigger={(p) => <IconButton icon={CircleUserRound} label="Account menu" {...p} />}
    />
  );
}

/* ---------------- guards ---------------- */

function TenantGuard({ portal, children }: { portal: Exclude<WebPortal, 'SUPER_ADMIN'>; children: ReactNode }) {
  const perms = usePerms();
  const location = useLocation();
  const tenant = useTenant();
  const support = useSession((s) => s.support);
  const ws = useWorkspace();
  const personas = useMemo(() => personasOf(ws), [ws]);
  const navigate = useNavigate();
  const signedInUser = tenantAuth.use((s) => s.user);
  const ownHome = tenantHome(signedInUser);
  const modules = useOrgModules(portal);
  const orgEnt = useOrgEntitlements();
  const subscriptionInactive = portal === 'ORG' && orgEnt.tenantKey === tenant.id && orgEnt.data !== null && !orgEnt.data.subscriptionActive;
  // The subscription could not be read (fail safe): modules count as off until it can, and the page says so.
  const entUnreadable = portal === 'ORG' && orgEnt.tenantKey === tenant.id && orgEnt.error !== null && orgEnt.data === null;
  const entStale = portal === 'ORG' && orgEnt.tenantKey === tenant.id && orgEnt.error !== null && orgEnt.data !== null;
  const retryEnt = () => void loadOrgEntitlements(tenant.id);

  if (tenant.status === 'ARCHIVED' && !support) {
    return (
      <EmptyState
        heading="h1"
        icon={Lock}
        title={`${tenant.name} is archived`}
        description="Users of an archived tenant cannot sign in. Data is retained read-only for the retention period; Super Admin can view it through a support session."
        action={<Button onClick={() => navigate('/sa/tenants/' + tenant.id)}>Open in Super Admin</Button>}
      />
    );
  }

  if (!perms.has(PORTAL_ACCESS_PERM[portal])) {
    // Live mode: a translated message and a link to the user's own home. Never other users or raw permission keys.
    if (!isMockMode) {
      return (
        <EmptyState
          heading="h1"
          icon={ShieldAlert}
          title={t('shell.noPortal.title', { portal: PORTAL_LABEL[portal] })}
          description={t('shell.noPortal.body')}
          action={
            <Link to={ownHome} className="text-[13px] font-medium text-brand-700 hover:underline">
              {t('shell.goHome')}
            </Link>
          }
        />
      );
    }
    // Mock mode only (sample data): the demo identity switch.
    return (
      <EmptyState
        heading="h1"
        icon={ShieldAlert}
        title={t('shell.noPortal.title', { portal: PORTAL_LABEL[portal] })}
        description={t('shell.noPortal.mockBody', { roles: perms.roles.map((r) => r.name).join(', ') || '—' })}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {personas
              .filter((p) => p.suggestedPortal === portal || (portal === 'EMPLOYEE' && p.suggestedPortal !== 'ORG'))
              .slice(0, 3)
              .map((p) => (
                <Button key={p.userId} size="sm" onClick={() => switchUser(p.userId)}>
                  {t('shell.actAs', { name: p.name, role: p.roleName })}
                </Button>
              ))}
          </div>
        }
      />
    );
  }

  const groups = portal === 'ORG' ? [...PORTAL_NAV.ORG, ...recordsGateGroup(location.pathname)] : PORTAL_NAV[portal];
  const gate = routeGate(portal, groups, location.pathname);
  const item = gate.item;
  // UI review H1: the first page this person may open (the dashboard may itself be the refused page).
  const firstAllowed = filterNav(groups, (p) => perms.has(p), (m) => moduleEnabled(modules, m))[0]?.items[0]?.to ?? ownHome;
  if (gate.closed) {
    return (
      <div data-testid="page-denied">
        <EmptyState heading="h1" icon={Lock} title={t('shell.noPage.title')} description={t('shell.noPage.body')} action={<Button onClick={() => navigate(firstAllowed)}>{t('shell.goHome')}</Button>} />
      </div>
    );
  }
  if (item?.module && !moduleEnabled(modules, item.module) && entUnreadable) {
    return (
      <div data-testid="entitlements-unreadable">
        <EmptyState
          heading="h1"
          icon={AlertTriangle}
          title={t('p10.ent.errorTitle')}
          description={t('p10.ent.errorBody')}
          action={<Button onClick={retryEnt}>{t('common.retry')}</Button>}
        />
      </div>
    );
  }
  if (item?.module && !moduleEnabled(modules, item.module)) {
    // D7: every module is off because the subscription is not active — say that, not "module not enabled".
    if (subscriptionInactive) {
      return (
        <div data-testid="subscription-expired">
          <EmptyState heading="h1" icon={CalendarX2} title={t('p.subExpired.title')} description={t('p.subExpired.org')} action={<Button onClick={() => navigate(PORTAL_BASE[portal])}>{t('shell.goDashboard')}</Button>} />
        </div>
      );
    }
    return (
      <div data-testid="module-not-enabled">
        <EmptyState heading="h1" icon={Lock} title={t('shell.noModule.title')} description={t('shell.noModule.body')} action={<Button onClick={() => navigate(PORTAL_BASE[portal])}>{t('shell.goDashboard')}</Button>} />
      </div>
    );
  }
  if (item?.perm && !(Array.isArray(item.perm) ? perms.any(...item.perm) : perms.has(item.perm))) {
    return (
      <div data-testid="page-denied">
        <EmptyState heading="h1" icon={Lock} title={t('shell.noPage.title')} description={t('shell.noPage.body')} action={<Button onClick={() => navigate(firstAllowed)}>{t('shell.goHome')}</Button>} />
      </div>
    );
  }
  return (
    <>
      {(entUnreadable || entStale) && (
        <Callout tone="warning" className="mb-3" title={t('p10.ent.errorTitle')}>
          <span data-testid="entitlements-banner">{entStale ? t('p10.ent.staleBody') : t('p10.ent.menuBody')}</span>{' '}
          <Button size="xs" variant="ghost" onClick={retryEnt} data-testid="entitlements-retry">
            {t('common.retry')}
          </Button>
        </Callout>
      )}
      {children}
    </>
  );
}

