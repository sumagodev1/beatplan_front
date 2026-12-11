import type { ModuleKey, Plan } from '@/types';

export const MODULE_LABEL: Record<ModuleKey, string> = {
  CORE_USERS: 'Core users & roles',
  BEAT_PLANS: 'Beat plans',
  VISITS: 'Visits',
  ATTENDANCE: 'Attendance & leave',
  GPS_LIVE: 'GPS live tracking',
  TASKS: 'Tasks & activities',
  STANDARD_REPORTS: 'Standard reports',
  DYNAMIC_FORMS: 'Dynamic forms',
  EXPENSES: 'Expense claims',
  DYNAMIC_ENTITIES: 'Unlimited dynamic entities',
  DYNAMIC_WORKFLOWS: 'Unlimited dynamic workflows',
  REPORT_BUILDER: 'Dynamic Report Builder',
  WEBHOOKS_API: 'Webhooks & API hub',
  CUSTOM_DOMAIN: 'Custom white-label domain',
  SSO_SECURITY: 'SSO & advanced security',
  ERP_ADAPTERS: 'ERP adapters',
  DEDICATED_SLA: 'Dedicated SLA',
};

const STARTER: ModuleKey[] = ['CORE_USERS', 'BEAT_PLANS', 'VISITS', 'ATTENDANCE'];
const GROWTH: ModuleKey[] = [...STARTER, 'GPS_LIVE', 'TASKS', 'STANDARD_REPORTS', 'DYNAMIC_FORMS', 'EXPENSES'];
const PRO: ModuleKey[] = [...GROWTH, 'DYNAMIC_ENTITIES', 'DYNAMIC_WORKFLOWS', 'REPORT_BUILDER', 'WEBHOOKS_API'];
const ENT: ModuleKey[] = [...PRO, 'CUSTOM_DOMAIN', 'SSO_SECURITY', 'ERP_ADAPTERS', 'DEDICATED_SLA'];

/** Subscription & licensing tiers (PRD §3.3). Prices are illustrative placeholders. */
export const PLANS: Plan[] = [
  {
    id: 'STARTER',
    name: 'Starter',
    segment: 'Small businesses',
    description: 'Core users, beat plans, visits, attendance, basic hierarchy quotas.',
    priceMonthly: 299,
    priceAnnual: 2990,
    modules: STARTER,
    highlights: ['Core users & roles', 'Beat plans & visits', 'Attendance', 'Basic hierarchy quotas (3 levels)'],
    defaults: { maxUsers: 50, storageGb: 10, apiCallsPerMonth: 0, maxEntities: 2, maxWorkflows: 2, maxHierarchyLevels: 3 },
    isActive: true,
  },
  {
    id: 'GROWTH',
    name: 'Growth',
    segment: 'SMEs & distributors',
    description: 'Starter + GPS live tracking, tasks, standard reports, dynamic forms, expense claims.',
    priceMonthly: 499,
    priceAnnual: 4990,
    modules: GROWTH,
    highlights: ['Everything in Starter', 'GPS live tracking', 'Tasks', 'Standard reports', 'Dynamic forms', 'Expense claims'],
    defaults: { maxUsers: 250, storageGb: 50, apiCallsPerMonth: 50000, maxEntities: 5, maxWorkflows: 5, maxHierarchyLevels: 4 },
    isActive: true,
  },
  {
    id: 'PROFESSIONAL',
    name: 'Professional',
    segment: 'Medium organizations',
    description: 'Growth + unlimited dynamic entities/workflows, Dynamic Report Builder, webhooks/API hub, higher quotas.',
    priceMonthly: 799,
    priceAnnual: 7990,
    modules: PRO,
    highlights: ['Everything in Growth', 'Unlimited dynamic entities & workflows', 'Dynamic Report Builder', 'Webhooks & API hub', 'Higher quotas'],
    defaults: { maxUsers: 1000, storageGb: 250, apiCallsPerMonth: 500000, maxEntities: null, maxWorkflows: null, maxHierarchyLevels: 6 },
    isActive: true,
  },
  {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    segment: 'Large enterprises',
    description: 'Professional + custom white-label domains, SSO/advanced security, ERP adapters, dedicated SLA & unlimited quotas.',
    priceMonthly: 1199,
    priceAnnual: 11990,
    modules: ENT,
    highlights: ['Everything in Professional', 'Custom white-label domains', 'SSO & advanced security', 'ERP adapters', 'Dedicated SLA', 'Unlimited quotas'],
    defaults: { maxUsers: null, storageGb: 2000, apiCallsPerMonth: 5000000, maxEntities: null, maxWorkflows: null, maxHierarchyLevels: 10 },
    isActive: true,
  },
];

export function planById(id: string): Plan {
  return PLANS.find((p) => p.id === id) ?? PLANS[0];
}
