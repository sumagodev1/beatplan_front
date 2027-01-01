import type { TermKey, Terminology } from '@/types';

export const DEFAULT_TERMINOLOGY: Terminology = {
  customer: 'Customer',
  customers: 'Customers',
  visit: 'Visit',
  visits: 'Visits',
  beat: 'Beat',
  beats: 'Beats',
  beatPlan: 'Beat Plan',
  beatPlans: 'Beat Plans',
  employee: 'Employee',
  employees: 'Employees',
  territory: 'Territory',
  territories: 'Territories',
  task: 'Task',
  tasks: 'Tasks',
  order: 'Order',
  orders: 'Orders',
  manager: 'Manager',
  claim: 'Claim',
  claims: 'Claims',
  taxId: 'Tax ID',
};

export const TERM_LABELS: Record<TermKey, string> = {
  customer: 'Customer (singular)',
  customers: 'Customers (plural)',
  visit: 'Visit (singular)',
  visits: 'Visits (plural)',
  beat: 'Beat / route (singular)',
  beats: 'Beats (plural)',
  beatPlan: 'Beat plan (singular)',
  beatPlans: 'Beat plans (plural)',
  employee: 'Employee (singular)',
  employees: 'Employees (plural)',
  territory: 'Territory (singular)',
  territories: 'Territories (plural)',
  task: 'Task (singular)',
  tasks: 'Tasks (plural)',
  order: 'Order (singular)',
  orders: 'Orders (plural)',
  manager: 'Manager',
  claim: 'Expense claim (singular)',
  claims: 'Expense claims (plural)',
  taxId: 'Tax ID (customer field)',
};

type Words = { en?: string | null; hi?: string | null; mr?: string | null } | null | undefined;

/**
 * The word the screens show for a term, in the server's order (PHASE6_CONTRACT §11.9.2, P11-B225): the organization's
 * own word in the language, its English word, the platform's word in the language, the platform's English word, the
 * key. An empty text is no word.
 */
export function wordOf(own: Words, platform: Words, lang: 'en' | 'hi' | 'mr', key: string): string {
  return [own?.[lang], own?.en, platform?.[lang], platform?.en].map((w) => w?.trim()).find(Boolean) ?? key;
}

/** Merge blueprint terminology over defaults, deriving plurals/compounds that the blueprint left out. */
export function buildTerminology(partial: Partial<Terminology>): Terminology {
  const t: Terminology = { ...DEFAULT_TERMINOLOGY, ...partial };
  if (partial.customer && !partial.customers) t.customers = partial.customer + 's';
  if (partial.visit && !partial.visits) t.visits = partial.visit + 's';
  if (partial.beat && !partial.beats) t.beats = partial.beat + 's';
  if (partial.beat && !partial.beatPlan) t.beatPlan = `${partial.beat} Plan`;
  if (partial.beat && !partial.beatPlans) t.beatPlans = `${partial.beat} Plans`;
  return t;
}

/** Replace {{term.customer}} style placeholders in templates. */
export function injectTerms(text: string, terms: Terminology): string {
  return text.replace(/\{\{\s*term\.([a-zA-Z]+)\s*\}\}/g, (_, k: string) => terms[k as TermKey] ?? k);
}
