# Sumago Beatplan — Dynamic Multi-Tenant SaaS (frontend UI/UX)

Frontend implementation of **Sumago Beatplan PRD v2.0**: a metadata-driven, multi-tenant workforce and field-force management platform. Each company configures its own industry blueprint, hierarchy, roles, permissions, entities, forms, workflows and approval rules without a separate custom application.

> **Status.** Phases 0–9 are merged and tagged. The web part of Phase 10 is built and reviewed; the tag `phase-10` marks its final version. Next: Phase 11 (Insights). A new developer starts with [docs/HANDOVER.md](docs/HANDOVER.md). In `live` mode the whole **Super Admin console** (`/sa/*`) and these organization portal screens run on the real `beatplan_back` API: users, user detail and access (with "Position in tree"), roles, role editor, access matrix, policies, effective policy, audit log, subscription, devices, sessions, profile, the Phase 5 **hierarchy** screens, the Phase 6 **Studio** (entities, forms, form submissions, workflows, approval rules and settings, masters, terminology, custom fields), **records** and the **approvals** inbox and delegations, the Phase 7 **organization setup**, **employees**, teams, the **import centre**, **territories**, **customers** and **beats**, the Phase 8 **planning** screens (beat plans and the plan builder, daily publish, targets, exceptions, absence replanning, issues, week closure, My plans, My targets) and, since Phase 9, **field work and monitoring**: live map and timeline, tracking alerts / compliance / access audit, attendance register and corrections, leave, visit monitor and visit detail, tasks, expense claims, policies and exports, the notification centre, bell and notification settings, the manager team views and the employee's own visits, tasks, attendance, leave and expenses. Phase 10 added file uploads in forms, records in the manager portal and own daily plans. Tenant terminology comes from the server for every signed-in user. The organization / manager / employee shell starts from the server (identity, permissions, branding, modules and menu); in live mode it never loads or stores sample data, and screens not yet on the API (dashboards, performance, reports, integrations, config history) show a neutral "This area is being connected" state. They move to the real API in Phases 11–13 (see `../docs/GAPS.md`). In `mock` mode (default) every screen still runs on the local sample workspace saved in `localStorage`. GPS, maps, push, payments and third-party integrations are simulated and labelled **Simulated** in the UI.

## Requirements

- Node.js 22 (CI uses Node 22; the build Mac uses 22.23.3; minimum 20.19) and npm (`package-lock.json`). This repository has no `.nvmrc`, so name the version: `nvm use 22.23.3`.
- For `live` mode: the backend running (`cd ../beatplan_back && npm run db:embedded` in one terminal, then `npm run prisma:migrate && npm run prisma:seed && npm run dev`).

## Run it

```bash
npm install
npm run dev              # http://localhost:5173
VITE_API_MODE=live VITE_API_BASE_URL=http://localhost:3000/api/v1 npx vite --port 5190   # with the local backend
npm run build            # type-check + production build
npm run preview
```

Quality checks (CI runs all of them, see `.github/workflows/ci.yml`):

```bash
npm run lint             # ESLint (flat config, typescript-eslint, react-hooks, react-refresh); warnings allowed
npm run typecheck        # tsc -b (app, tests, configs, e2e)
CI=true npm test         # Vitest unit + component tests (jsdom); CI=true also makes the contract tests compulsory
npm run test:coverage    # same, with v8 coverage of src/lib and src/api → coverage/
npm run test:e2e         # Playwright smoke + axe accessibility, desktop 1280×800 and tablet 768×1024
                         # first time: npx playwright install chromium
npm run test:e2e:night   # the same tests with the browser clock at Sunday 27 Dec 2026, 00:30 India time
# Optional live smoke against a running backend (credentials only from the environment, never the repo).
# Some live specs change data and do not undo it (planning moves, an approval rule): read e2e/README.md first.
E2E_LIVE=1 E2E_SA_EMAIL=superadmin@beatplan.local E2E_SA_PASSWORD='<password>' \
  E2E_API_URL=http://localhost:3000 npx playwright test --project=live
npm run gen:api          # OpenAPI → src/api/generated/schema.d.ts, authz seed → rbac-seed.ts, form engine → src/generated/form-engine/
npm run gen:api:check    # fails if the committed generated files differ from what gen:api would write
npm run format           # Prettier (config in .prettierrc.json; existing files are not reformatted yet)
```

The E2E run starts its own Vite dev server on port 5179 (`E2E_PORT`) and serves the production build on the next port (`E2E_PREVIEW_PORT`, tests in `e2e/preview/`). **Run only one E2E run per project folder at a time**: two runs share one Vite cache. A server that already answers on the port is never reused (it could be in live mode or hold old code): the run stops and says that the port is in use; stop that server or set `E2E_PORT`. It loads the sample data once, then opens every route in `src/app/screens.ts`. Review screenshots go to `test-results/ui-review/<project>/` and accessibility findings go to `test-results/a11y/`. Known accessibility issues are listed in [docs/A11Y_REPORT.md](docs/A11Y_REPORT.md).

API layer: `src/api/` is the typed HTTP client for the backend. The Super Admin console, sign-in, sessions and the organization portal's people-and-access screens use it in live mode; since Phase 6 also the Studio, records and approvals; since Phase 7 organization setup, people, imports, territories, customers and beats; since Phase 8 planning, targets, exceptions, replanning, issues and week closure; since Phase 9 field work and monitoring; dashboards, performance and reports follow in Phase 11. Copy `.env.example` to `.env.local` to configure it:

- `VITE_API_MODE=mock` (default) uses an in-browser mock server; `live` calls `VITE_API_BASE_URL`.
- It implements the standard envelope (`{success,data,meta}` and `{success:false,error}`) and the stable error codes.
- Every request carries `X-Request-Id`; mutating requests also carry `Idempotency-Key`.
- Bearer tokens refresh single-flight. Requests time out and retry with backoff when the error is retryable.
- Zod validation helpers are included.

Environment variables (`.env.example`): `VITE_API_MODE` (`mock` | `live`), `VITE_API_BASE_URL` (default `http://localhost:3000/api/v1`), `VITE_API_TIMEOUT_MS`, `VITE_API_MAX_RETRIES`, `VITE_CHUNK_TIMEOUT_MS` (how long the code of a screen may take to download before the screen offers "Try again"; default 30 s). `VITE_GOOGLE_MAPS_KEY`: the built-in Google Maps browser key of this build. It is used with sample data (`mock`), and in `live` mode while no key is saved on the server. The Super Admin saves keys there (Settings > Map keys, or the Maps tab of one organization): an organization's own key goes first, then the platform default, then the built-in key. No key at all, or a key that Google refuses, means the simulated map. For either key: in the Google Cloud console restrict it by HTTP referrer **and** to the Maps JavaScript API, and set a daily quota and a budget alert. The referrer restriction must be the site's address without a path (`https://app.example.com`, for development `http://localhost:5173`), because the app tells Google only the site and never the page (page addresses hold record ids). Every map that is opened counts towards the quota; tests and Playwright runs always work without the key. Google receives the map section shown, not the markers, names or routes: those are drawn in the browser. `VITE_GOOGLE_MAPS_REGION` (`IN`) makes Google draw borders and names as used in that country. When the key is refused, or the map does not load within 10 seconds, the simulated map is shown with a notice; after a network failure the next map that opens tries again. Not noticed by the app: refusals that Google shows only in its own window ("This page can't load Google Maps correctly"), possibly also a used-up quota; to test once with the real key and a daily quota of 1. If hosting sends a Content Security Policy, allow Google's map sources as listed in https://developers.google.com/maps/documentation/javascript/content-security-policy. Optional `VITE_PROXY_TARGET` (for example `http://localhost:3000`) makes the Vite dev server forward `/api` to that backend, so live mode can use `VITE_API_BASE_URL=/api/v1` without CORS set-up.

`npm run gen:api` also writes `src/api/generated/rbac-seed.ts` from `../beatplan_back/docs/authz-seed.json` (permission catalogue, role templates, menus, policy fields), so the mock answers with the server's keys and channels. It also copies the shared **form engine** (`../beatplan_back/packages/form-engine/src/index.ts` and `fixtures/*.json`, version 1.2.1) verbatim into `src/generated/form-engine/` (override the source with `FORM_ENGINE=path`); the web uses it only through `src/features/forms/engine.ts`, and `src/features/forms/conformance.test.ts` runs all 18 shared fixture files. Never edit the copy by hand — see `../docs/generated/FORM_ENGINE.md`. Optional `VITE_CACHE_DIR` gives a second dev server its own Vite cache.

Playwright variables (all optional): `E2E_PORT` (mock dev server, default 5179); `E2E_CLOCK` (a date and time with zone, for example `2026-12-27T00:30:00+05:30`: the browser clock starts there); `E2E_TZ` (the browser's time zone); for the opt-in `live` project `E2E_LIVE=1`, `E2E_API_URL` (backend, default `http://localhost:3000`), `E2E_SA_EMAIL` / `E2E_SA_PASSWORD` (a Super Admin account on that backend), `E2E_LIVE_PORT` (default 5182); `E2E_ORG_IDENTIFIER` / `E2E_ORG_PASSWORD` / `E2E_ORG_CODE` (an Org Admin, for the organization checks from Phase 4 on); `E2E_MANAGER_IDENTIFIER` / `E2E_MANAGER_PASSWORD` (optional manager account for the manager-portal part of the Phase 9 field-work spec; the password defaults to the Org Admin's). Without `E2E_LIVE=1` the live tests are skipped. Credentials come only from the environment, never from the repository.

After a backend contract change run `npm run gen:api`; the generated types in `src/api/generated/schema.d.ts` are committed, and the contract tests (`src/auth/contract.test.ts`, `src/features/platform/contract.test.ts`, `src/features/rbac/contract.test.ts`, `src/features/hierarchy/contract.test.ts`, `src/features/studio/contract.test.ts`, `src/features/planning/contract.test.ts`, `src/features/fieldwork/contract.test.ts` (zero tolerance, nested objects included), `src/api/generated/drift.test.ts`) check the hand-written schemas against `../beatplan_back/docs/openapi.json`. On a developer machine they are skipped when the backend checkout is not next to this repository; with **`CI=true`** (or `CI=1`) a missing backend spec **fails** them instead (`src/test/contractSpec.ts`), so a broken CI checkout can never turn the contract checks green by skipping. That is why a run without `CI=true` reports some skipped tests. The tests read the backend folder next to this one. If it is on another commit, point them to the right file with `OPENAPI_SPEC=/path/to/openapi.json` (`npm run gen:api` uses the same variable).

Test status at the end of Phase 10 (2026-12-24, `63cdfe1`): **2539 Vitest** tests pass (9 more run only in CI); the complete **Playwright** run has **856 passed, 0 failed**; `npm run gen:api:check` matches backend `db668e0`. The night run (`test:e2e:night`) was last done on `d31165b`: 830 passed, 10 skipped and 2 failed; the 2 failures were a mistake in one test, fixed in `f39db52`. It was not repeated after that. Only Chromium is used; Firefox and Safari are not tested. The 10 skipped planning tests need plans for the next week, which the sample data does not have.

**Dates.** "Today" is always the organization's day, never the UTC date or the browser's day. Tests use `orgToday(page)` from `e2e/helpers.ts`. The attendance totals count every day once: Worked + Absent + Leave + Off = Days. Date-time values are typed, saved and shown on the organization's clock (`orgInstantToInput` / `orgInputToInstant` in `src/lib/time.ts`).

**Typing a year.** While a person types a year, the browser first reports 0002, 0020 and so on. Fields in organization forms (`src/features/forms/TypedDateInput.tsx`) and filters kept in the page address (`src/components/ui/UrlDateFilter.tsx`) accept only complete dates; use these two for new fields of that kind. The shared `Input` does not do this: other date fields can still save an unfinished year. A server rule is planned for Phase 11 (`../docs/GAPS.md`).

New Phase 10 journeys: `e2e/p10-web.spec.ts`, `e2e/p10-own-plans.spec.ts`, `e2e/p10-entitlements-failsafe.spec.ts`, `e2e/chunk-recovery.spec.ts`, `e2e/load-recovery.spec.ts`, `e2e/preview/` (production build), `e2e/round3.spec.ts`, `e2e/attendance-totals.spec.ts`, `e2e/datetime-zone.spec.ts`, `e2e/date-keyboard.spec.ts`, `e2e/date-filter-typing.spec.ts`; opt-in live upload check: `e2e/live/uploads.live.spec.ts`.

End of Phase 9 (2026-12-22, `f800513`; full report `../docs/generated/PHASE9_TEST_REPORT.md`): `tsc -b` and lint clean (0 errors); **2404 Vitest** tests pass (9 skipped outside CI; `src/lib` + `src/api` coverage 95.5 % statements / 97.8 % lines); **765 Playwright** tests pass (53 skipped = the opt-in live project, 0 failed), including `e2e/p9-fieldwork.spec.ts` (field screens and journeys in every portal, axe-clean); the live field-work spec `e2e/live/fieldwork.live.spec.ts` passes **9/9** against the local DEMO backend; `npm run gen:api:check` matches backend `80324c8`. Every Phase 9 screen has component tests for its loading, empty, error and permission-denied states (`src/features/fieldwork/screenStates.test.tsx`).

End of Phase 8 (2026-12-21, final runs on `phase-08-planning` `7884188`): **1905 Vitest** tests pass (8 skipped outside CI); **713 Playwright** tests pass (44 skipped live / opt-in, 0 failed), including `e2e/p8-planning.spec.ts` (plans, builder, moves, monthly editor, waiting work, targets, exceptions, replanning, issues, week closure, with axe checks); the live planning spec `e2e/live/planning.live.spec.ts` passes **5/5** against the real backend; `npm run gen:api:check` matches backend `2c5ce05`. Every Phase 8 screen has component tests for its loading, empty, error and permission-denied states (`src/features/planning/screenStates.*.test.tsx`).

End of Phase 7 (2026-12-17, `c4d20c8`): 1574 Vitest tests pass (+7 contract checks that run only with `CI=true`); 641 Playwright tests pass (including axe accessibility checks at desktop and tablet width; opt-in live tests are skipped in the normal run); the live specs `e2e/live/*.live.spec.ts` (incl. the Phase 7 `orgsetup.live.spec.ts`: settings, modules, next codes, role history, notes, verification queue, boundaries) run against the real backend. API regenerated from backend `d7a8cff`. (End of Phase 6: 1214 Vitest, 583 Playwright, live 31. End of Phase 5: 883 Vitest, 537 Playwright, live 19/19.)

Example live run of the organization checks (credentials only from the environment, never the repo):

```bash
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' npx playwright test --project=live e2e/live/org.live.spec.ts
# Phase 5 hierarchy checks (DEMO trees from the backend seed; creates and deletes its own test node):
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' npx playwright test --project=live e2e/live/hierarchy.live.spec.ts
# Phase 6 checks (Asset entity + form + workflow + approval rule; masters for a create-only role, auto-numbering,
# manager terminology, approval level limit). Needs the Phase 6 migrations and a fresh seed on the backend:
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' npx playwright test --project=live e2e/live/asset.live.spec.ts e2e/live/audit6.live.spec.ts
# Phase 7 checks (organization setup, employees, imports, territories, customers, beats). Needs the Phase 7
# migrations and a fresh seed on the backend:
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' npx playwright test --project=live e2e/live/orgsetup.live.spec.ts

# Phase 8 planning (one worker). Changes data: reassigns two planned visits of a running week to another person
# (creating their draft weekly plan if missing) and uses a temporary approval rule `e2e_move_approval`, left inactive:
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' npx playwright test --project=live --workers=1 e2e/live/planning.live.spec.ts

# Phase 9 field work (one worker, read-only: opens every field screen, nothing is decided, created or exported).
# Needs the Phase 9 migrations and the DEMO seed (it adds a field day). The manager part runs when a manager account
# is given (DEMO manager: mobile 9876543211):
E2E_LIVE=1 E2E_API_URL=http://localhost:3000 E2E_ORG_CODE=DEMO E2E_ORG_IDENTIFIER=admin@demo.local \
  E2E_ORG_PASSWORD='<password>' E2E_MANAGER_IDENTIFIER=9876543211 E2E_MANAGER_PASSWORD='<password>' \
  npx playwright test --project=live --workers=1 e2e/live/fieldwork.live.spec.ts
```

## User guide

The "?" button in the top bar lists clickable guides for the open portal (Super Admin, Organization, Manager, Employee). A guide highlights the real buttons and fields step by step; the person types and saves, the guide itself never saves, sends or deletes anything.

- **Code**: `src/features/guide/`. Guides are data in `guides.ts`; texts are in `src/i18n/en.guide.ts` and use the organization's own terms.
- **Who sees what**: a guide is offered when its first screen is in the side menu and the person has the guide's permission. Read-only platform roles get none.
- **"Done"** is remembered in this browser only.
- **Every new screen or changed flow brings its guide along**, in the same change: add or change the guide, its texts and its walk in `e2e/user-guide.spec.ts`. `guide.test.ts` looks for every part in the files of its own screen (`SCREEN_FILES`) and fails when it is gone or there twice, so a renamed `data-testid` must be renamed in the guide too. It also refuses a fixed word for something an organization can rename: write `{task}`, not "task".

## Web changes for the phone app (Phase 10)

Rules: `../docs/generated/PHASE10_CONTRACT.md` §8 and §11.

- **Uploads in forms**: photos, files and signatures can be added on the web. Save waits until they are uploaded.
- **Readable answers**: visits, submissions and records show form answers as questions with words, pictures and file links (`src/features/studio/FormAnswers.tsx`). A person who may only read submissions sees them too.
- **Answers about a customer**: the answers of a visit's form keep the visit's customer; the submissions list names it and can show only the answers about one customer.
- **Claims and leave decisions**: a claim shows who decided it and the reason they gave; the person gets one notice per decision, with the reason.
- **Records for managers** (manager portal › Records), sorting on the server, and the setting "Available offline on the phone" per record type.
- **Own daily plans**: a badge, a filter for waiting plans, and approve or reject in the inbox or on the plan. The approver sees the stops.
- **Visit progress** reads "8 of 13 planned, 2 unplanned": planned and unplanned visits are counted apart.
- **App versions** (Super Admin): from which phone build the phone's own clock time is required.
- **Safer start**: when the code of a screen cannot be downloaded, the page says so and offers "Try again". When the list of modules cannot be read, the last good list stays in use.

## Field work and monitoring (Phase 9)

Screens live under `src/features/fieldwork/`; every response is checked with a Zod schema in `fieldwork/schemas.ts`, which the contract test compares with the backend's OpenAPI with no tolerance. In plain words (rules: `../docs/generated/PHASE9_CONTRACT.md`, guide: `../docs/generated/FIELD_EXECUTION_GUIDE.md`):

- **Live map and timeline** (`/org/tracking`, `/mgr/location`): who is where now (simulated map + keyboard list), why someone is not tracked, the day's route points, stops, distance and geofence events; **alerts**, **compliance** (`/org/tracking/compliance`) and the **location access audit**. Every look at someone's location is logged by the server.
- **Attendance** (`/org/attendance`, `/mgr/attendance`): register by month, today's view, day detail with events and flags, corrections (approve / reject, or file one on someone's behalf), CSV export. The web never marks attendance — that happens on the phone. **My attendance** (`/me/attendance`) shows the person's own month.
- **Leave** (`/org/leave`, `/mgr/leave`, `/me/leave`): requests with the server's actions, calendar, balances and ledger, adjustments; applying shows the server's preview (working days, balance after approval, planned visits).
- **Visits** (`/org/visits`, `/mgr/visits`, `/me/visits`): monitor with summary and filters; visit detail with the event trail, evidence, form, participants and carry-forward history.
- **Tasks** (`/org/tasks`, `/mgr/tasks`, `/me/tasks`): create for people or a team, filters from the workflow's states, detail with history, comments, reassign and the workflow buttons the server allows (incl. **Escalate**).
- **Expenses** (`/org/expenses`, `/mgr/expenses`, `/me/expenses`): claims review with item adjustments and policy warnings, approval, mark paid, payroll exports, **expense policies** (`/org/expenses/policies`) with versions and "Switch on".
- **Notifications**: the bell and the notification centre (in the reader's language), and **notification settings** (`/org/notifications/settings`): events, templates per channel and language with the server's preview, channels, delivery log.
- **Approvals inbox**: corrections, leave, unplanned visits, tasks and claims next to the Phase 6 entities, with period, amount, subject and facts in words.
- **Team today** (`/mgr/team`): the manager's people with attendance, location and visits, following the reporting tree.

## Planning, targets, exceptions (Phase 8)

Screens live under `src/features/planning/`; every response is checked with a Zod schema in `planning/schemas.ts`, which the contract test compares with the backend's OpenAPI. In plain words (rules: `../docs/generated/PHASE8_CONTRACT.md`, states: `../docs/generated/PLAN_AND_VISIT_STATE_MACHINES.md`):

- **Beat plans** (`/org/beat-plans`): monthly, weekly and daily plans by period, person and status; create a plan (within the planning horizon), submit, approve / reject, change requests, versions and history.
- **Plan builder** (`/org/beat-plans/:planId`, `/mgr/plan-builder/:planId`): calendar and map (lasso), drag or keyboard reordering, templates, repeats, copy, impact preview (capacity, working days, duplicates), one-step save. **Planned moves**: reassign or reschedule a still-planned visit or the rest of the plan, with an impact preview and approval when the organization requires it. A monthly plan opens the **commitments editor** (target measure + value, activities) compared with the target and the weekly plans.
- **Daily publish** (`/org/beat-plans/daily`): prepare and publish the day's plans; publishing creates the visits on the phones.
- **Targets** (`/org/targets`, `/mgr/targets`): cascade by node and person, workflow buttons from the server, achievement and gap; managers see their own share and below.
- **Exceptions centre**: missed, pending, absence, present-no-visit and planned moves with the server's actions (reschedule, reassign, carry forward, cancel, escalate, bulk), carry-forward history, and the **Waiting for a plan** tab (moved work that joins the person's next weekly plan).
- **Absence replanning**, **Issues** (boxes, SLA, escalation, comments) and **Week closure** (frozen weekly figures, close a week).
- **My plans** and **My targets** for employees.

## Organization setup, people, territory, customers, beats (Phase 7)

Screens live under `src/features/orgcore/` (portal routes in `src/portals/org/*` re-export them); every response is checked with a Zod schema in `orgcore/api.ts`. In plain words (details: `../docs/generated/ORG_SETUP_ENGINE.md`):

- **Settings**: localisation, planning horizon, numbering (employee ID, customer code, beat code) with presets and the server's next code, organization profile, **Modules** (`/org/settings/modules`: switch modules of the plan off / on with a reason, edit module settings), **Calendars** (shifts, weekly offs, holidays, CSV / Excel holiday import).
- **Employees** (`/org/employees`): list, create with custom fields, detail with profile, territories, team, calendar, history, devices and sign-in history, role history; **transfer** and **deactivate / exit** wizards with preview and hand-over of customers, visits, beats and records. **Departments & designations**, **Teams**.
- **Import centre** (`/org/imports`): download the template, upload CSV / XLSX, watch the background check, read the error report, commit or cancel; past jobs open from the history.
- **Territories**: map with boundaries (draw, type coordinates, import GeoJSON / KML with a dry run), geofences.
- **Customers**: server-paged list, create / edit with duplicate check (use existing or create with a reason), Customer 360 (profile, visits, assignments, timeline, notes), verification and duplicate queues, bulk reassign with preview, export, deactivate with an impact preview.
- **Beats**: ordered customers (drag and drop or move up / down buttons), preferred days, frequency, assignment to a person or team for dated periods; every change shows its impact first.

## Studio, records and approvals (Phase 6)

Plain-language description of the shared form engine: [`../docs/generated/FORM_ENGINE.md`](../docs/generated/FORM_ENGINE.md). Code: `src/features/studio/` (API client, records workspace, approvals), `src/features/forms/` (form builder / schema designer, renderer, engine wrapper), screens under `/org/studio/*`, `/org/records/:key`, `/org/approvals`.

- **Entities** (`/org/studio/entities`): define a business object (e.g. Asset) with its fields, form, workflow, edit policy and **auto-numbering** (pattern such as `AST-{YYYY}-{SEQ:5}`); save draft → publish (breaking changes and duplicate unique values are explained before publishing).
- **Form builder** (`/org/studio/forms`): drag-and-drop palette, inspector, plain-language condition builder (including "only for these roles" and "only on web / phone"), formula builder, live web and phone preview with the same engine the server uses. **Form submissions** (`/org/studio/submissions`): list, detail with the version that was filled, and "Fill form" for custom forms.
- **Workflow designer** (`/org/studio/workflows`): states and moves on a canvas (automatic top-to-bottom layout, minimap, full screen, keyboard), who may make each move, conditions, evidence (GPS, photo, signature, comment), side effects and state entry / exit actions.
- **Approval rules** (`/org/studio/approval-rules`): conditions (e.g. amount above 50,000), routing up the tree, to a role at an ancestor or to named people, steps up to the plan limit, ANY / ALL, SLA and reminders, **Rule tester**; a **Settings** tab for fallback approver roles.
- **Masters**, **Terminology** and **Custom fields** (`/org/studio/masters`, `/terminology`, `/custom-fields`). Form dropdowns read master values through `GET /masters/:key/values`, so anyone allowed to fill a form can use them.
- **Records** (`/org/records/:key`): list, search, filters, create / edit with the published form, locked fields and records explained, workflow moves with evidence, CSV import and export.
- **Approvals** (`/org/approvals`): one inbox (waiting for me, delegated, my requests, decided) with a **count badge** of requests waiting for you, the record shown read-only as submitted, approve / reject / return with a reason, bulk actions, and **delegations** (`/org/approvals/delegations`).

## Hierarchy (Phase 5)

Plain-language description of the engine: [`../docs/generated/HIERARCHY_ENGINE.md`](../docs/generated/HIERARCHY_ENGINE.md). Code: `src/features/hierarchy/` (API client, schemas, lazy tree loading, mock that mirrors the server rules), screens in `src/portals/org/`.

- **Hierarchy builder** (`/org/hierarchy`, reporting tree) and **Territories** (`/org/territories`, territory tree; also opens with `territory.node.view`): visual tree (React Flow) with zoom / pan, lazy loading by level (built for 50,000 nodes), search, breadcrumbs, keyboard outline. **Drag a node onto another node** to open the Move dialog prefilled with the new parent (same quota check, reason and server rules; the dialog is the keyboard path). Node drawer: details, people with roles and dates, move, deactivate, delete an empty leaf. Quota usage panel, unplaced people, level settings editor (**save draft → server preview → publish**), level activate / deactivate, tree history with **"view as of a date"**, integrity check and repair for organization-wide restructurers.
- **Node assignments** (`/org/hierarchy/assignments`): place, end and transfer people with dates (earlier dates only with `org.hierarchy.backdate`); dates follow the organization's calendar day.
- **Restructuring** (`/org/hierarchy/restructure`, shown only with `hierarchy.restructure.execute` at organization scope): wizard choose operation → parameters → impact preview from the server → reason → apply → result (add bottom level, insert middle level with grouping, collapse middle level, remove level with reassignment).
- **User detail** shows "Position in tree" instead of an editable "Reports to" (the manager is now worked out from the tree).
- Managers and other scoped viewers see only their part of the tree (search, deep links and breadcrumbs stay inside their scope).

## Roles, permissions and access (Phase 4)

- **Roles** (`/org/roles`): create from one of the server's templates, clone, edit permissions in a grouped matrix (each permission shows Web / Mobile / Both and a "Sensitive" badge), choose the data scope and, for team scopes, the depth (for example "direct reports only"). The editor shows the **calculated channel** (Web, Mobile or both) and the Org Admin confirms it in a dialog that explains the consequences; until then the role grants nothing. Also: deactivate (move holders to another role), delete when never used, version history and the list of people holding the role.
- **Sensitive permissions**: saving a role or a person's roles that adds sensitive permissions lists them and needs an explicit tick besides the reason.
- **Access matrix** (`/org/permissions`): every role against every permission.
- **People** (`/org/users`, user detail): give several roles (union of permissions and channels), see the scope each permission gives (`scopesByPermission`), position in the tree (since Phase 5), deactivate / reactivate (reason and version sent with every edit), export. The screens explain refusals from the server (no escalation beyond your own permissions or scope, never removing the last role manager).
- **Policies** (`/org/settings` → Policies and Effective policy tabs): seven sections built from the server's policy fields, organization values, role and employee overrides (with the switches that turn those layers off) and the **Effective policy** viewer showing where each value comes from.
- **Audit log** (`/org/audit`): filters and CSV export (export needs its own permission).
- **Menus and pages come from the server**: the portals a person can open come only from `/auth/me` permissions (no role-name mapping); in live mode the sidebar comes only from `GET /me/navigation`; a direct link to a page the person may not use shows the permission-denied state. `/auth/me` is read again on window focus, every 60 s while the tab is visible and after a 403, so another admin's change shows up without signing out.

## Super Admin console (Phase 3)

All `/sa` screens call the real API in live mode: dashboard (with filters), organizations (search, filters, CSV export), onboarding wizard, organization detail (overview, status, subscription, payments, entitlements, quotas and alerts, usage, branding, domains, configuration versions with rollback, support access, users / devices / audit / hierarchy views), plan catalogue, subscriptions and renewal reminders, jobs, quotas, usage and licence report (CSV), platform users and roles, system settings, app versions and maintenance windows (reason required), audit log and security events (CSV export), own sessions, Blueprint Studio shell. Write buttons appear only for `SUPER_ADMIN`; `PLATFORM_VIEWER` and `PLATFORM_SUPPORT` get read-only views. In live mode the Super Admin shell never reads the browser sample data and hides "Load sample data" / "Clear all data".

Organization portal (Phase 3): menus follow the organization's enabled modules; `/org/subscription` shows plan, limits and quota alerts; `/org/users` creates users within the plan limits; the login page shows the organization's branding.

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
  api/              typed HTTP client (envelope, ApiError, idempotency, refresh, retry, mock server); generated/ = OpenAPI types + rbac-seed.ts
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
  auth/             realms, guards, authorization refresh (authzWatch), in-browser mock backend
  features/         feature components shared between portals (rbac/: role editor parts, user access, sensitive confirmation, policy screens)
  portals/          sa · org · manager · employee · mobile · public screens
```

Key rules:

- **One write path.** Every change goes through `mutateWs()` (tenant workspace) or `mutatePlatform()`. These block writes for suspended, expired or archived tenants and during read-only support sessions. They also append immutable audit entries, and they bump the config version with a snapshot for metadata changes, which drives diff and rollback.
- **Engines throw, the UI explains.** Engine rules such as quota exceeded, invalid move or missing comment throw errors. The change is rolled back and the error is shown as a toast.
- **Terminology everywhere.** Labels come from tenant terminology. For example, FMCG says *Outlet / Route plan* and Pharma says *Doctor / Call*.
- **Menus are permission-driven.** In live mode the sidebar comes from the server (`GET /me/navigation`). In mock mode `src/app/nav.ts` declares the permission behind each menu item, and the same function filters the sidebar and the permission "menu preview".

See [docs/SCREEN_CHECKLIST.md](docs/SCREEN_CHECKLIST.md) for the PRD-to-screen mapping.

## Known limitations

- **Maps.** Maps are drawn by `SimulatedMap` on a neutral SVG canvas. The PRD leaves the maps provider as an open decision and rules out public OSM tiles for production.
- **Report titles.** The 33 standard report titles are mapped from PRD module scope. They should be confirmed against Functional Summary v1.2; the UI flags this.
- **Prices.** Plan prices are illustrative placeholders.
- **Exports.** XLSX and PDF exports, message sending, webhook delivery and device wipe are simulated. CSV downloads are real.
- **Mobile app.** `/m` is a responsive web prototype of the React Native app, not a native build. The language chosen in the app is saved, but the app's own labels are not translated (notification templates are multi-language). Plans are created and submitted in the web portals; the phone executes them.
- **Localization.** The organization's date format is used by the Phase 8 planning screens and plan approval titles; older screens still use one shared date format.
- **Bulk import** reads CSV; Excel files need to be saved as CSV first.
- **Drag and drop** in the form designer and beat-plan sequencing also has move-up/down buttons for touch screens; the task board's drag between columns needs a mouse (status can be changed from the task drawer).
