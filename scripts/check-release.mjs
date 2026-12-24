#!/usr/bin/env node
/**
 * Phase 11 release check (PHASE11_CONTRACT §9, v2.1): nothing goes to `main` while a route still loads
 * `NotAvailableYet`, an insights route is not `live`, or a `live` page reads the browser's sample data. Run by module Z
 * before the merge; not part of `npm test`, because it is red on purpose during the phase.
 *
 * The real route table (src/app/screens.ts) is imported through Vite, and every route's component is loaded with its
 * own loader (`lazyRetry(...).load()`): the check looks at what the route really shows, never at the text of the file.
 * A page's own modules (the files of its feature or portal folder it imports) are compiled and their value imports
 * compared with the sample-data sources (src/app/releaseCheck.ts).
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

/** `src/features/<name>/` or `src/portals/<name>/` (or the file's own folder): the page's own code. */
function ownFolder(file) {
  const rel = relative(resolve(root, 'src'), file).split(sep);
  return resolve(root, 'src', ...rel.slice(0, rel[0] === 'features' || rel[0] === 'portals' ? 2 : rel.length - 1)) + sep;
}

/** Value imports of a TS / TSX file after compiling (type-only and unused imports are gone). */
async function valueImports(file) {
  const { code } = await transformWithOxc(readFileSync(file, 'utf8'), file, { lang: file.endsWith('x') ? 'tsx' : 'ts', jsx: { runtime: 'automatic' } });
  const out = [];
  for (const m of code.matchAll(/^import\s+(.+?)\s+from\s+["']([^"']+)["'];?$/gms)) {
    const [, what, from] = m;
    const names = [];
    const braces = /\{([^}]*)\}/.exec(what);
    if (braces)
      for (const part of braces[1].split(','))
        if (part.trim())
          names.push(
            part
              .trim()
              .split(/\s+as\s+/)[0]
              .trim(),
          );
    if (/^[A-Za-z_$][\w$]*/.test(what)) names.push('default');
    if (/\*\s*as\s/.test(what)) names.push('*');
    out.push({ file: relative(root, file), from, names });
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
try {
  const { releaseProblems, sampleImports } = await server.ssrLoadModule('/src/app/releaseCheck.ts');
  const screens = await server.ssrLoadModule(screensModule);
  const notAvailable = (await server.ssrLoadModule('/src/features/insights/NotAvailableYet.tsx')).default;
  const routes = [];
  for (const [list, table] of Object.entries(screens)) {
    if (!Array.isArray(table) || !list.endsWith('_ROUTES')) continue;
    for (const r of table) {
      const component = (await r.Component.load()).default;
      const page = [...server.moduleGraph.idToModuleMap.values()].find((m) => m.ssrModule && Object.values(m.ssrModule).includes(component));
      const imports = [];
      if (page?.file) {
        const own = ownFolder(page.file);
        const seen = new Set();
        const walk = async (m) => {
          if (!m?.file || seen.has(m.file) || !m.file.startsWith(own) || !/\.(ts|tsx)$/.test(m.file)) return;
          seen.add(m.file);
          imports.push(...(await valueImports(m.file)));
          for (const c of m.ssrImportedModules ?? m.importedModules) await walk(c);
        };
        await walk(page);
      }
      routes.push({ list, path: r.path, live: !!r.live, component, samples: r.live ? sampleImports(imports) : [] });
    }
  }
  problems = releaseProblems(routes, notAvailable);
} finally {
  await server.close();
}

if (problems.length) {
  console.error(`[check:release] ${problems.length} route(s) not ready for main:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('[check:release] every insights route is built and live, and no live page reads sample data');
