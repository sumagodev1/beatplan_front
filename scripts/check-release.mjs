#!/usr/bin/env node
/**
 * Phase 11 release check (PHASE11_CONTRACT §9, v2.1): nothing goes to `main` while a route still loads
 * `NotAvailableYet`, an insights route is not `live`, or a `live` page reads the browser's sample data. Run by module Z
 * before the merge; not part of `npm test`, because it is red on purpose during the phase.
 *
 * The real route table (src/app/screens.ts) is imported through Vite, and every route's component is loaded with its
 * own loader (`lazyRetry(...).load()`): the check looks at what the route really shows, never at the text of the file.
 * Every app module the page reaches by static imports and re-exports (relative or `@/`, across feature and portal
 * folders, up to the shared infrastructure) is compiled and its value imports compared with the sample-data sources
 * (src/app/releaseCheck.ts). A page that reaches NotAvailableYet counts as the placeholder too.
 *
 *   npm run check:release            SCREENS_MODULE=/src/app/other.ts npm run check:release (tests)
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, transformWithOxc } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screensModule = process.env.SCREENS_MODULE ?? '/src/app/screens.ts';

// Modules of the app keep state in web storage when they load; Node has none.
const memoryStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
};
globalThis.localStorage ??= memoryStorage();
globalThis.sessionStorage ??= memoryStorage();

const SRC = resolve(root, 'src') + sep;
/**
 * Shared infrastructure the walk does not enter: it is the same for every page and reads the sample workspace only in
 * mock mode (sign-in, the HTTP client and the in-browser mock servers, i18n, design system, pure helpers), plus the
 * sample sources themselves, which are judged at the import that reaches them (src/app/releaseCheck.ts).
 */
const BOUNDARY = [/^auth\//, /^api\//, /^lib\//, /^i18n\//, /^components\/ui\//, /^hooks\//, /^store\//, /^data\//, /^test\//, /^generated\//, /(^|\/)mock(\/|[^/]*\.tsx?$)/];
const inside = (file) => file?.startsWith(SRC) && /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file);
const boundary = (file) => BOUNDARY.some((b) => b.test(relative(SRC, file).split(sep).join('/')));
/** An app file as its alias (`@/store/workspaces`, `@/hooks`), so relative and aliased imports read the same. */
const aliasOf = (file) =>
  '@/' +
  relative(SRC, file)
    .split(sep)
    .join('/')
    .replace(/\.(tsx?|jsx?)$/, '')
    .replace(/\/index$/, '');

/** Names of an import or re-export clause (`{ a, b as c }`, `X`, `* as ns`). */
function namesOf(what) {
  const names = [];
  const braces = /\{([^}]*)\}/.exec(what);
  if (braces)
    for (const part of braces[1].split(','))
      if (part.trim())
        names.push(
          part
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)[0]
            .trim(),
        );
  if (/^[A-Za-z_$][\w$]*/.test(what.trim())) names.push('default');
  if (/\*/.test(what)) names.push('*');
  return names;
}

/**
 * Value imports and re-exports of a TS / TSX file after compiling (type-only and unused imports are gone), each with
 * the module it resolves to: an app file is named by its alias, whatever the import wrote (relative or `@/`).
 */
async function valueImports(file) {
  const { code } = await transformWithOxc(readFileSync(file, 'utf8'), file, { lang: file.endsWith('x') ? 'tsx' : 'ts', jsx: { runtime: 'automatic' } });
  const out = [];
  for (const m of code.matchAll(/^(?:import|export)\s+(.+?)\s+from\s+["']([^"']+)["'];?$/gms)) {
    const [, what, spec] = m;
    const id = (await server.pluginContainer.resolveId(spec, file, { ssr: true }))?.id?.split('?')[0];
    out.push({ file: relative(root, file), from: id && id.startsWith(SRC) ? aliasOf(id) : spec, names: namesOf(what), id });
  }
  return { imports: out, dynamic: await dynamicImports(code, file) };
}

/**
 * Dynamic imports a file writes (`lazy(() => import('./X'))`): they render in live mode too, so they are followed —
 * except a part loaded with `sampleOnly(() => import(...))`, which live mode never loads (review of 9e7203e).
 */
async function dynamicImports(code, file) {
  const out = [];
  for (const m of code.matchAll(/(sampleOnly\(\s*(?:async\s*)?\(\s*\)\s*=>\s*)?import\(\s*["']([^"']+)["']\s*\)/g)) {
    if (m[1]) continue;
    const id = (await server.pluginContainer.resolveId(m[2], file, { ssr: true }))?.id?.split('?')[0];
    if (id) out.push(id);
  }
  return out;
}

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let problems;
let checked;
try {
  const { releaseProblems, sampleImports } = await server.ssrLoadModule('/src/app/releaseCheck.ts');
  const screens = await server.ssrLoadModule(screensModule);
  const notAvailable = (await server.ssrLoadModule('/src/features/insights/NotAvailableYet.tsx')).default;
  const placeholderFile = resolve(SRC, 'features/insights/NotAvailableYet.tsx');
  const routes = [];
  for (const [list, table] of Object.entries(screens)) {
    if (!Array.isArray(table) || !list.endsWith('_ROUTES')) continue;
    for (const r of table) {
      const component = (await r.Component.load()).default;
      const page = [...server.moduleGraph.idToModuleMap.values()].find((m) => m.ssrModule && Object.values(m.ssrModule).includes(component));
      // Every app module the page reaches by static imports, re-exports and dynamic imports, across feature and portal
      // folders, up to the shared infrastructure; a sampleOnly() part is not followed (live mode never loads it).
      const imports = [];
      const seen = new Set();
      const walk = async (file) => {
        if (!file || seen.has(file) || !inside(file) || boundary(file)) return;
        seen.add(file);
        const own = await valueImports(file);
        imports.push(...own.imports);
        // The imports the file itself writes (Vite's module graph would also list what it reached at run time).
        for (const i of own.imports) await walk(i.id);
        for (const id of own.dynamic) await walk(id);
      };
      await walk(page?.file);
      // A page that wraps the placeholder shows it too.
      const placeholder = component !== notAvailable && imports.some((i) => i.id === placeholderFile);
      routes.push({ list, path: r.path, live: !!r.live, component: placeholder ? notAvailable : component, samples: r.live ? sampleImports(imports) : [] });
    }
  }
  checked = { routes: routes.length, live: routes.filter((r) => r.live).length, lists: new Set(routes.map((r) => r.list)).size };
  problems = releaseProblems(routes, notAvailable);
} finally {
  await server.close();
}

console.log(`[check:release] checked ${checked.routes} routes (${checked.live} live) in ${checked.lists} portals`);
if (problems.length) {
  console.error(`[check:release] ${problems.length} route(s) not ready for main:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('[check:release] every insights route is built and live, and no live page reads sample data');
