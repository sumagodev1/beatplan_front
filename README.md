# Sumago Beatplan — Dynamic Multi-Tenant SaaS (frontend UI/UX)

Frontend implementation of **Sumago Beatplan PRD v2.0**: a metadata-driven, multi-tenant workforce and field-force management platform. Each company configures its own industry blueprint, hierarchy, roles, permissions, entities, forms, workflows and approval rules without a separate custom application.

> **Status (end of Phase 2, 2026-12-14).** Sign-in and sessions are real: in `live` mode the web app signs in against `beatplan_back` (organization login, Super Admin login, password reset, session refresh, own sessions, Org Admin **Devices** and **Sessions**). The portal screens themselves (org, manager, employee, Super Admin catalogues) still run on a local sample workspace saved in the browser's `localStorage`; they move to the real API from Phase 3 on (see `../docs/GAPS.md`, "Web portals on real backend data"). GPS, maps, push, payments and third-party integrations are simulated and labelled **Simulated** in the UI.

## Requirements

- Node.js 22 (CI uses Node 22; minimum 20.19) and npm (`package-lock.json`).
- For `live` mode: the backend running (`cd ../beatplan_back && npm run db:embedded` in one terminal, then `npm run prisma:migrate && npm run prisma:seed && npm run dev`).

## Run it

```bash
npm install
npm run dev              # http://localhost:5173
npm run build            # type-check + production build
npm run preview
```

Quality checks (CI runs all of them, see `.github/workflows/ci.yml`):

```bash
npm run lint             # ESLint (flat config, typescript-eslint, react-hooks, react-refresh); warnings allowed
npm run typecheck        # tsc -b (app, tests, configs, e2e)
npm test                 # Vitest unit + component tests (jsdom)
npm run test:coverage    # same, with v8 coverage of src/lib and src/api → coverage/
npm run test:e2e         # Playwright smoke + axe accessibility, desktop 1280×800 and tablet 768×1024
                         # first time: npx playwright install chromium
npm run gen:api          # OpenAPI → src/api/generated/schema.d.ts (no-op until ../beatplan_back/docs/openapi.json exists)
npm run format           # Prettier (config in .prettierrc.json; existing files are not reformatted yet)
```

The E2E run starts its own Vite dev server on port 5179. It loads the sample data once, then opens every route in `src/app/screens.ts`. Review screenshots go to `test-results/ui-review/<project>/` and accessibility findings go to `test-results/a11y/`. Known accessibility issues are listed in [docs/A11Y_REPORT.md](docs/A11Y_REPORT.md).

API layer: `src/api/` is the typed HTTP client for the backend. The sign-in, session and device screens use it; the other portal screens do not yet. Copy `.env.example` to `.env.local` to configure it:

- `VITE_API_MODE=mock` (default) uses an in-browser mock server; `live` calls `VITE_API_BASE_URL`.
- It implements the standard envelope (`{success,data,meta}` and `{success:false,error}`) and the stable error codes.
- Every request carries `X-Request-Id`; mutating requests also carry `Idempotency-Key`.
- Bearer tokens refresh single-flight. Requests time out and retry with backoff when the error is retryable.
- Zod validation helpers are included.

Environment variables (`.env.example`): `VITE_API_MODE` (`mock` | `live`), `VITE_API_BASE_URL` (default `http://localhost:3000/api/v1`), `VITE_API_TIMEOUT_MS`, `VITE_API_MAX_RETRIES`.

Test status at the end of Phase 2 (2026-12-14): 245 Vitest tests and 271 Playwright tests (including axe accessibility checks) pass.

## Sign-in and sessions (Phase 2)

- `/login` organization sign-in (org code or work e-mail -> password or OTP), `/login/:orgCode` direct link, `/login/forgot`.
- `/sa/login` Super Admin sign-in, `/sa/forgot-password`, `/sa/reset-password?token=...`.
- `/sa/*` needs a platform session; `/org`, `/mgr`, `/me` need a tenant session with the WEB channel. Deep links return after sign-in.
- Code: `src/auth` (realms, guards, schemas, mock backend), `src/i18n`, `src/features/security`.
- Org Admin `/org/devices`: list devices, revoke (optionally with remote wipe) and reactivate a revoked device, plus the organization's active sessions with revoke. Super Admin sees and ends own platform sessions at `/sa/security`; employees see and end their own sessions in Profile.
- `VITE_API_MODE=live`: the same screens call `beatplan_back` (seed data gives the same dev credentials as below).
- `VITE_API_MODE=mock` (default): the in-browser mock answers the Phase 2 contract and the sample-data hub/persona flow still opens portals without signing in. Dev credentials: org `DEMO`, `admin@demo.local` / `9876543212` (org admin), `9876543211` (manager), `9876543210` (field employee, mobile only), password `Demo@1234`, OTP `123456`; platform `superadmin@beatplan.local` / `ChangeMe!2026`.

## Theme

The default look is **deep teal** (brand `#0F5C57`, hero `#0A3C39`, page `#F2F6F6`, text `#0F1F1E`), shared with the mobile app (`src/lib/theme.ts`, `src/index.css`). An organization's own brand colour still overrides it; the other shades are derived from that colour with contrast checks so text stays readable (WCAG AA).

## Portals

| Portal | URL | Who |
|---|---|---|
| Portal hub | `/` | Pick a portal, organization and persona |
| Web sign-in | `/login` | Organization code → mobile/email → OTP (demo OTP `123456`) |
| Super Admin | `/sa` | Sumago platform team |
| Organization Admin | `/org` | Tenant administrator |
| Manager | `/mgr` | Managers — data limited to their reporting subtree |
| Employee | `/me` | Employees |
| Mobile app prototype | `/m` | White-label field app shown in a device frame. It is a web prototype, **not** a native React Native build |

The top bar of every tenant portal has:

- an **organization switcher**, which changes the tenant workspace;
- a **persona switcher**, which acts as another user so you can watch menus, actions and visible data change with roles and data scope;
- a **portal switcher**;
- **notifications**.

### Data: empty start or sample data

The app **starts empty**: no organizations, users or activity — only the product itself (plan catalogue, industry blueprints, app-version policy, system settings) and one Super Admin account. Begin in the Super Admin portal with **Onboard tenant**; the Org Admin, Manager, Employee and mobile portals open for that organization afterwards.

Two buttons on the hub page (and in every portal's account menu) switch between modes:

- **Clear all data**: wipe this browser and start empty again.
- **Load sample data**: twelve ready-made sample organizations with generated activity. They cover every lifecycle status (Trial, Active, Suspended, Expired, Archived) and the industry blueprints: FMCG, Pharma, Engineering services, Dealer & distribution, Manufacturing quality, Agri-inputs, BFSI, Security and Surveys.

## Architecture

```
src/
  types/            domain model (platform, config metadata, operations, system)
  api/              typed HTTP client (envelope, ApiError, idempotency, refresh, retry, mock server) — used by sign-in, sessions and devices
  test/             Vitest setup and fixtures built from the real seed generators
  lib/              engines: hierarchy (closure table, back-traversal, quotas, restructure ops),
                    rbac (permission union, data scopes), approvals (JSONLogic rules, levels,
                    ANY/ALL, SLA, delegation), forms (visibility, validation, JSON Schema),
                    policy cascade, KPI engine, GPS simulation, config versioning & rollback
  data/             blueprints, plans, permissions catalogue, report catalogue, seed generators
  store/            zustand stores: platform, per-tenant workspaces (mutateWs), session, toasts
  hooks/            useTenant, useWorkspace, useMe, usePerms, useScope, useTerm, personas
  components/ui     design-system primitives (buttons, tables, dialogs, drawers, tabs, forms)
  components/charts recharts wrappers (fixed series order, tooltips, table view)
  components/domain SimulatedMap, DynamicForm (photo, signature, geo, QR…), approval route
  components/layout portal shell (sidebar, top bar, banners, guards)
  app/              navigation config (permission-gated, terminology-aware) and route table
  features/         feature components shared between portals
  portals/          sa · org · manager · employee · mobile · public screens
```

Key rules:

- **One write path.** Every change goes through `mutateWs()` (tenant workspace) or `mutatePlatform()`. These block writes for suspended, expired or archived tenants and during read-only support sessions. They also append immutable audit entries, and they bump the config version with a snapshot for metadata changes, which drives diff and rollback.
- **Engines throw, the UI explains.** Engine rules such as quota exceeded, invalid move or missing comment throw errors. The change is rolled back and the error is shown as a toast.
- **Terminology everywhere.** Labels come from tenant terminology. For example, FMCG says *Outlet / Route plan* and Pharma says *Doctor / Call*.
- **Menus are permission-driven.** `src/app/nav.ts` declares the permission behind each menu item. The same function filters the live sidebar and the permission "menu preview".

See [docs/SCREEN_CHECKLIST.md](docs/SCREEN_CHECKLIST.md) for the PRD-to-screen mapping.

## Known limitations

- **Maps.** Maps are drawn by `SimulatedMap` on a neutral SVG canvas. The PRD leaves the maps provider as an open decision and rules out public OSM tiles for production.
- **Report titles.** The 33 standard report titles are mapped from PRD module scope. They should be confirmed against Functional Summary v1.2; the UI flags this.
- **Prices.** Plan prices are illustrative placeholders.
- **Exports.** XLSX and PDF exports, message sending, webhook delivery and device wipe are simulated. CSV downloads are real.
- **Mobile app.** `/m` is a responsive web prototype of the React Native app, not a native build. The language chosen in the app is saved, but the app's own labels are not translated (notification templates are multi-language). Plans are created and submitted in the web portals; the phone executes them.
- **Localization.** The organization's date-format setting is saved and previewed in Settings, but screens use one shared date format.
- **Bulk import** reads CSV; Excel files need to be saved as CSV first.
- **Drag and drop** in the form designer and beat-plan sequencing also has move-up/down buttons for touch screens; the task board's drag between columns needs a mouse (status can be changed from the task drawer).
