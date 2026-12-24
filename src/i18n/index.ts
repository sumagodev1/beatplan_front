/**
 * Minimal i18n for new screens (Phase 2+). Keys are flat dotted strings; `{name}` placeholders are
 * interpolated. English is the only bundle today; Hindi/Marathi bundles plug in via `registerMessages`.
 * Business nouns still go through tenant terminology (`useTerm`).
 */
import { en, type MessageKey } from './en';
import { DEFAULT_TERMINOLOGY } from '@/lib/terminology';
import { getOrgTimeZone } from '@/lib/time';

export type { MessageKey };
export type Messages = Record<MessageKey, string>;
export type Vars = Record<string, string | number>;

const bundles: Record<string, Partial<Messages>> = { en };
let locale = 'en';

export function registerMessages(lang: string, messages: Partial<Messages>) {
  bundles[lang] = { ...bundles[lang], ...messages };
}

export function setLocale(lang: string) {
  locale = bundles[lang] ? lang : 'en';
}

export function getLocale() {
  return locale;
}

/** Names joined in the person's language: "A, B and C". */
export function formatList(parts: readonly string[]): string {
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(parts);
}

export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** True when `key` is a known message (use before translating server-provided codes). */
export function hasMessage(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

/**
 * Tenant terminology placeholders available to every message (UI review H1): for each term key (`customer`,
 * `customers`, `beat`, `beats`, `territory`, `territories`, `employee`, `employees`, …) `{customer}` is the term in
 * lower case (mid-sentence) and `{Customer}` the term as the organization wrote it (titles, buttons). `useTerm()`
 * keeps them current; variables passed to `t()` win over them.
 */
let termVars: Vars = {};
export function setTermVars(terms: Record<string, unknown>) {
  const next: Vars = {};
  for (const [k, v] of Object.entries(terms)) {
    if (typeof v !== 'string' || !v) continue;
    next[k.charAt(0).toUpperCase() + k.slice(1)] = v;
    next[k] = v.toLocaleLowerCase();
  }
  termVars = next;
}
export const getTermVars = (): Readonly<Vars> => termVars;
setTermVars(DEFAULT_TERMINOLOGY);

/** Translate a message key (falls back to English, then to the key itself). */
export function t(key: MessageKey, vars?: Vars): string {
  const msg = bundles[locale]?.[key] ?? en[key] ?? key;
  return interpolate(msg, vars ? { ...termVars, ...vars } : termVars);
}

/**
 * Plural-aware translation: uses `<key>.<category>` (Intl.PluralRules of the locale: `one`, `other`, …) when that
 * message exists, else `<key>`. `{n}` is always available in the message.
 */
export function tn(key: MessageKey, n: number, vars?: Vars): string {
  let cat = 'other';
  try {
    cat = new Intl.PluralRules(locale).select(n);
  } catch {
    cat = n === 1 ? 'one' : 'other';
  }
  const k = `${key}.${cat}`;
  return t(hasMessage(k) ? k : key, { n, ...vars });
}

/** "1 min 05 s" / "45 s" style duration used by lockout and resend countdowns. */
export function fmtSeconds(total: number): string {
  const s = Math.max(0, Math.ceil(total));
  if (s < 60) return t('time.seconds', { s });
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? t('time.minutesSeconds', { m, s: String(r).padStart(2, '0') }) : t('time.minutes', { m });
}

const dateTimeFmts = new Map<string, Intl.DateTimeFormat>();
/** Date and time in the app's language (code review L6) — instead of `toLocaleString()` with the device locale. */
export function fmtDateTimeIn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const tag = `${getLocale()}-IN`;
  // In the organization's time zone (the browser's only when none is known), like every other instant on screen.
  const zone = getOrgTimeZone() ?? undefined;
  const key = `${tag}|${zone ?? ''}`;
  let f = dateTimeFmts.get(key);
  if (!f) dateTimeFmts.set(key, (f = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })));
  return f.format(d);
}
