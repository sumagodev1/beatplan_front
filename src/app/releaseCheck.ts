/**
 * Phase 11 release check (PHASE11_CONTRACT §9, v2.1; review of e427812): nothing goes to `main` while a route still
 * loads `NotAvailableYet`, an insights route is not `live`, or a `live` page reads the browser's sample data (it would
 * show sample records against the real server). `scripts/check-release.mjs` loads the real route table and every
 * route's component through Vite and hands them here; the rules are plain functions so that they are tested directly.
 */

/** The insights routes of §9 per portal (paths relative to the portal base). */
export const INSIGHTS_ROUTES: Record<string, readonly string[]> = {
  ORG_ROUTES: ['', 'reports', 'reports/view/:reportCode', 'reports/builder', 'reports/saved/:viewId', 'reports/exports', 'calendar', 'map', 'settings/dashboards', 'settings/kpis'],
  MANAGER_ROUTES: ['', 'performance', 'reports', 'reports/view/:reportCode', 'reports/saved/:viewId', 'reports/exports', 'calendar', 'map'],
  EMPLOYEE_ROUTES: ['', 'calendar'],
};

/**
 * Where the browser's sample data comes from: the sample workspace store and its seeds, the sample report catalogue and
 * KPI engine, and the hooks that read the sample workspace without a server source (`useTerm`, `usePerms`, `useTenant`
 * prefer the server's answer and are not listed).
 */
export const SAMPLE_SOURCES: readonly { from: RegExp; names?: readonly string[] }[] = [
  { from: /^@\/store\/workspaces$/ },
  { from: /^@\/data\/seed(\/|$)/ },
  { from: /^@\/data\/reports$/ },
  { from: /^@\/lib\/kpi$/ },
  { from: /^@\/hooks$/, names: ['useWorkspace', 'useMe', 'useScope'] },
];

/** A value import of a module of the page (type imports are gone after compiling). */
export interface ValueImport {
  file: string;
  from: string;
  names: string[];
}

/** The sample-data imports among a page's own modules, as `file: name from source`. */
export function sampleImports(imports: readonly ValueImport[]): string[] {
  const out: string[] = [];
  for (const i of imports)
    for (const s of SAMPLE_SOURCES) {
      if (!s.from.test(i.from)) continue;
      const used = s.names ? i.names.filter((n) => s.names!.includes(n)) : i.names.length ? i.names : ['*'];
      for (const n of used) out.push(`${i.file}: ${n} from ${i.from}`);
    }
  return out;
}

export interface CheckedRoute {
  list: string;
  path: string;
  live: boolean;
  /** The component the route really loads (its module's default export, as `lazyRetry(...).load()` gives it). */
  component: unknown;
  /** sampleImports() of the page's own modules. */
  samples: readonly string[];
}

export function releaseProblems(routes: readonly CheckedRoute[], notAvailable: unknown): string[] {
  const problems: string[] = [];
  for (const r of routes) {
    if (r.component === notAvailable) problems.push(`${r.list} '${r.path}' still shows NotAvailableYet`);
    if (INSIGHTS_ROUTES[r.list]?.includes(r.path) && !r.live) problems.push(`${r.list} '${r.path}' is an insights route that is not live`);
    if (r.live && r.samples.length) problems.push(`${r.list} '${r.path}' is live but reads sample data (${r.samples.join('; ')})`);
  }
  for (const [list, paths] of Object.entries(INSIGHTS_ROUTES)) for (const p of paths) if (!routes.some((r) => r.list === list && r.path === p)) problems.push(`${list} '${p}' has no route`);
  return problems;
}
