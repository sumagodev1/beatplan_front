import { create } from 'zustand';
import type { TermKey, Terminology } from '@/types';

/**
 * Tenant terminology from the server (PHASE6_CONTRACT §11.9.2, `GET /me/terminology?lang=`), loaded by the shell for
 * the signed-in person (src/features/studio/terminologySync) and read by `useTerm`. `configVersion` is the
 * organization's configuration version: the shell polls and replaces the terms only when it moved. null = not loaded
 * (the workspace terminology stays in use).
 */
export interface ServerTerms {
  tenantId: string;
  language: string;
  version: number;
  configVersion: number;
  /** Catalogue key (customer, beat_plan, …) → label in `language`. */
  terms: Record<string, string>;
}

export const useServerTerms = create<{ data: ServerTerms | null }>(() => ({ data: null }));

/** Catalogue keys (server, snake_case) of the web's terminology keys. */
const SERVER_KEY: Partial<Record<TermKey, string>> = {
  customer: 'customer',
  customers: 'customers',
  visit: 'visit',
  visits: 'visits',
  beat: 'beat',
  beats: 'beats',
  beatPlan: 'beat_plan',
  employee: 'employee',
  employees: 'employees',
  territory: 'territory',
  territories: 'territories',
  task: 'task',
  tasks: 'tasks',
  order: 'order',
  manager: 'manager',
  claim: 'claim',
  claims: 'claims',
  taxId: 'tax_id',
};

/**
 * UI fallback only (code review L2): used when the server catalogue has no plural key for a term; the server's
 * `labels` win whenever they exist (GAPS: plural keys in the terminology catalogue).
 * English plural of a term the catalogue has only in the singular ("Beat Plan" → "Beat Plans", "Delivery" → "Deliveries"). */
export function pluralEn(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

/**
 * The web's terminology with the server's effective terms on top. Keys the catalogue has only in the singular
 * (beat plans, orders) follow their singular: an English plural, the singular itself in other languages.
 */
export function applyServerTerms(base: Terminology, s: Pick<ServerTerms, 'terms' | 'language'>): Terminology {
  const out: Terminology = { ...base };
  for (const [k, sk] of Object.entries(SERVER_KEY) as [TermKey, string][]) {
    const v = s.terms[sk];
    if (typeof v === 'string' && v.trim()) out[k] = v;
  }
  const many = (w: string) => (s.language === 'en' ? pluralEn(w) : w);
  if (s.terms.beat_plan) out.beatPlans = many(out.beatPlan);
  if (s.terms.order) out.orders = many(out.order);
  return out;
}
