# Sumago Beatplan — PRD v2.0 screen checklist

Maps every PRD functional module, portal screen and dynamic engine to the route that implements it in this frontend prototype.

## 13 functional modules

| PRD module | Where it lives |
|---|---|
| M1 Super Admin & Tenant Mgmt | `/sa`, `/sa/tenants`, `/sa/tenants/new`, `/sa/tenants/:id`, `/sa/quotas`, `/sa/subscriptions`, `/sa/plans`, `/sa/branding`, `/sa/users`, `/sa/audit`, `/sa/settings`, `/sa/banners`, `/sa/app-versions`, `/sa/support` |
| M2 Organization Configuration | `/org/settings` (profile, localization, terminology, policies + effective policy viewer, calendar, offices, plan limits), `/org/config-history` |
| M3 Employee, Role & Device Mgmt | `/org/employees`, `/org/employees/import`, `/org/employees/:id`, `/org/roles`, `/org/permissions`, `/org/devices`, `/org/hierarchy*` |
| M4 Territory & Dynamic Entity (Customer) Mgmt | `/org/territories`, `/org/territories/map`, `/org/customers`, `/org/customers/:id`, `/org/records/:entityKey`, `/org/studio/entities` |
| M5 Beat Plan Management | `/org/beat-plans`, `/org/beat-plans/:id`, `/mgr/beat-plans`, `/me/beat-plan`, mobile `/m/beat` |
| M6 GPS & Live Location Tracking | `/org/tracking`, `/mgr/team`, `/mgr/location`, mobile `/m/map` |
| M7 Attendance Management | `/org/attendance`, `/mgr/attendance`, `/me/attendance`, `/me/leave`, mobile attendance |
| M8 Visit Management | `/org/visits`, `/mgr/visits`, `/me/visits`, mobile visit execution |
| M9 Task & Activity Management | `/org/tasks`, `/mgr/tasks`, `/me/tasks`, mobile tasks |
| M10 Insights, KPI Engine & Dynamic Reports | `/org`, `/org/reports`, `/org/reports/view/:code` (33 reports), `/org/reports/builder`, `/mgr`, `/mgr/performance`, `/mgr/reports`, `/me` |
| M11 Notifications & Alerts | `/org/notifications` (center, events & multi-language templates, channels, push, quiet hours), bell menus in every portal |
| M12 Dynamic Industry Blueprints | `/sa/blueprints`, `/sa/blueprints/:code`, wizard step in `/sa/tenants/new` |
| M13 Expense & Claims Management | `/org/expenses`, `/me/expenses`, mobile expenses |

Cross-cutting: unified approvals `/org/approvals`, `/mgr/approvals`, mobile approvals; webhooks & API hub `/org/integrations`; immutable audit `/org/audit`, `/sa/audit`.

## Six dynamic engines

| Engine | Logic | Screens |
|---|---|---|
| Dynamic Entity Engine | `src/lib/forms.ts` (JSON Schema), entity metadata in the workspace | `/org/studio/entities`, `/org/records/:entityKey` (records rendered from metadata; menu items generated per entity) |
| Dynamic Form & UI Builder | `src/lib/forms.ts`, `src/components/domain/DynamicForm.tsx` | `/org/studio/forms` (drag-and-drop, conditional visibility, preview, publish) and every form renderer (visits, customer onboarding, mobile) |
| Dynamic Workflow Engine | workflow metadata (`WorkflowDef`) | `/org/studio/workflows` (visual designer, role-guarded transitions, evidence, simulator); used by tasks and entity records |
| Dynamic Hierarchy Engine | `src/lib/hierarchy.ts` (closure, back-traversal, quotas, restructure ops) | `/org/hierarchy`, `/org/hierarchy/assignments`, `/org/hierarchy/restructure`, quotas set in `/sa/quotas` |
| Dynamic RBAC & Scope Engine | `src/lib/rbac.ts`, `src/app/nav.ts` | `/org/roles`, `/org/permissions` (matrix + live menu/action preview), persona switcher in every portal, route guards |
| Dynamic Approval & Rule Engine | `src/lib/approvals.ts`, `src/lib/jsonlogic.ts` | `/org/studio/approval-rules` (conditions, levels, ANY/ALL, SLA/escalation, delegation, route tester), approvals inboxes |

## Portals

| Portal | Base route | Screens |
|---|---|---|
| Super Admin | `/sa` | 16 routes (15 required screens + blueprint editor) |
| Organization Admin | `/org` | 33 routes (30 required screens + employee detail, report view, dynamic records) |
| Manager | `/mgr` | 10 |
| Employee web | `/me` | 8 |
| Mobile app (web prototype in a device frame) | `/m` | 18 required screens + version gate |
| Public | `/`, `/login` | portal hub, organization-code web sign-in |
