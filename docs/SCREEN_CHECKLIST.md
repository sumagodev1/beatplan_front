# Sumago Beatplan — screen checklist (web admin)

Maps every PRD v2.0 module, portal screen and dynamic engine to the route that implements it in this web app. The route table is `src/app/screens.ts`; `e2e/routes.spec.ts` opens every route in it.

"API" means the screen runs on the real `beatplan_back` API in live mode (`live: true` in the route table, and the whole Super Admin console). "Sample" means it still reads the browser sample workspace; in live mode it shows a neutral "This area is being connected" state until its phase (dashboards, performance, reports and integrations: Phases 11–13). The phone app is the separate Expo project `beatplan_mobileapp`; `/m` here is only a web prototype of it.

## 13 functional modules

| PRD module | Routes | Data |
|---|---|---|
| M1 Super Admin & tenant management | `/sa`, `/sa/tenants`, `/sa/tenants/new`, `/sa/tenants/:tenantId`, `/sa/quotas`, `/sa/subscriptions`, `/sa/usage`, `/sa/plans`, `/sa/branding`, `/sa/users`, `/sa/audit`, `/sa/settings`, `/sa/security`, `/sa/banners`, `/sa/app-versions`, `/sa/support`, `/sa/jobs` | API |
| M2 Organization configuration | `/org/settings` (profile, localisation, numbering, policies and effective policy), `/org/settings/modules`, `/org/settings/calendars`, `/org/subscription`, `/org/studio/terminology`, `/org/studio/masters`, `/org/studio/custom-fields` | API |
| M2 configuration history | `/org/config-history` | Sample |
| M3 Employees, roles and devices | `/org/employees`, `/org/employees/import`, `/org/employees/:employeeId`, `/org/users`, `/org/users/:userId`, `/org/departments`, `/org/teams`, `/org/imports`, `/org/roles`, `/org/roles/:roleId`, `/org/permissions`, `/org/devices`, `/org/hierarchy`, `/org/hierarchy/assignments`, `/org/hierarchy/restructure` | API |
| M4 Territories, customers and dynamic entities | `/org/territories`, `/org/territories/map`, `/org/territories/geofences`, `/org/customers`, `/org/customers/verification`, `/org/customers/duplicates`, `/org/customers/:customerId`, `/org/beats`, `/org/beats/:beatId`, `/org/studio/entities`, `/org/records/:entityKey`, `/mgr/records`, `/mgr/records/:entityKey` | API |
| M5 Beat plans | `/org/beat-plans`, `/org/beat-plans/daily`, `/org/beat-plans/:planId`, `/org/week-closure`, `/org/targets`, `/org/exceptions`, `/org/exceptions/replanning`, `/org/exceptions/replanning/:eventId`, `/org/issues`, `/org/issues/:issueId`, `/mgr/beat-plans`, `/mgr/plan-builder`, `/mgr/plan-builder/:planId`, `/mgr/daily-plans`, `/mgr/targets`, `/mgr/exceptions`, `/mgr/replanning`, `/mgr/replanning/:eventId`, `/mgr/issues`, `/mgr/issues/:issueId`, `/mgr/week-closure`, `/me/beat-plan`, `/me/beat-plan/:planId`, `/me/targets` | API |
| M6 GPS and live tracking | `/org/tracking` (live map, timeline, alerts), `/org/tracking/compliance` (compliance, location access audit), `/mgr/team`, `/mgr/location` | API |
| M7 Attendance and leave | `/org/attendance`, `/org/leave`, `/mgr/attendance`, `/mgr/leave`, `/me/attendance`, `/me/leave` | API |
| M8 Visits | `/org/visits`, `/org/visits/:id`, `/mgr/visits`, `/mgr/visits/:id`, `/me/visits`, `/me/visits/:id` | API |
| M9 Tasks | `/org/tasks`, `/mgr/tasks`, `/me/tasks` | API |
| M10 Insights, KPIs and reports | `/org`, `/org/reports`, `/org/reports/view/:reportCode`, `/org/reports/builder`, `/mgr`, `/mgr/performance`, `/mgr/reports`, `/me` | Sample (Phase 11) |
| M11 Notifications | `/org/notifications`, `/org/notifications/settings` (events, templates per channel and language, channels, delivery log), `/mgr/notifications`, `/me/notifications`, the bell in every portal | API |
| M12 Industry blueprints | `/sa/blueprints`, `/sa/blueprints/:code`, the blueprint step of `/sa/tenants/new` | API |
| M13 Expenses and claims | `/org/expenses`, `/org/expenses/policies`, `/mgr/expenses`, `/me/expenses` | API |

Cross-cutting:

- **Approvals:** `/org/approvals`, `/org/approvals/delegations` and `/mgr/approvals` (API).
- **Form submissions:** `/org/studio/submissions` (API).
- **Audit:** `/org/audit` and `/sa/audit` (API).
- **Profiles:** `/org/profile`, `/mgr/profile` and `/me/profile` (API).
- **Webhooks and API hub:** `/org/integrations` (Sample, Phase 13).

## Six dynamic engines

The rules of every engine live on the server. The web reads their definitions and results through the API and checks each answer with a Zod schema.

| Engine | Web code | Screens |
|---|---|---|
| Dynamic entities | `src/features/studio/` (entity builder, records workspace) | `/org/studio/entities`, `/org/records/:entityKey`, `/mgr/records/:entityKey` (menu items generated per entity) |
| Dynamic forms | `src/features/forms/` (builder, renderer, uploads), the shared engine copied into `src/generated/form-engine/` | `/org/studio/forms`, `/org/studio/submissions`, and every form shown in records, visits, customers, employees and approvals. Answers are shown by `src/features/studio/FormAnswers.tsx` |
| Dynamic workflows | `src/features/studio/WorkflowBuilder.tsx` | `/org/studio/workflows`; used by records, tasks, visits, claims and plans |
| Dynamic hierarchy | `src/features/hierarchy/` | `/org/hierarchy`, `/org/hierarchy/assignments`, `/org/hierarchy/restructure`, `/org/territories`; quotas in `/sa/quotas` |
| Dynamic RBAC and data scope | `src/features/rbac/`, menus from `GET /me/navigation` | `/org/roles`, `/org/roles/:roleId`, `/org/permissions`, `/org/users/:userId`, route guards in every portal |
| Dynamic approvals and rules | `src/features/approvals/`, `src/features/studio/` (rules) | `/org/studio/approval-rules` (conditions, routing, steps, SLA, rule tester, settings), approvals inboxes, delegations |

## Portals

| Portal | Base route | Routes in `screens.ts` |
|---|---|---|
| Super Admin | `/sa` | 19 (all on the API) |
| Organization Admin | `/org` | 68 (62 on the API) |
| Manager | `/mgr` | 27 (24 on the API) |
| Employee web | `/me` | 12 (11 on the API) |
| Phone prototype (web, in a device frame) | `/m` | 22 screens in `src/portals/mobile/MobileApp.tsx`; the real phone app is `beatplan_mobileapp` |
| Public | `/`, `/login`, `/sa/login` | portal hub, organization sign-in, Super Admin sign-in |
