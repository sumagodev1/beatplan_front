/**
 * Code patterns of the organization's numbering settings (employee ID, customer code, beat code): tokens {PREFIX}
 * {YYYY} {YY} {MM} {DD} {SEQ:n}, as the server's auto-numbering. Used for the live "next code" example in Settings
 * (UI review M16) and by the mock server.
 */
export type IdPatternSettings = { enabled: boolean; pattern: string; prefix: string | null; reset: 'NEVER' | 'YEARLY' | 'MONTHLY' };

/** `{SEQ:n}` is required; at most 64 characters. */
export const idPatternValid = (pattern: string) => Boolean(pattern) && pattern.length <= 64 && /\{SEQ:\d\}/.test(pattern);

/** The code a pattern gives for counter value `seq` on `day` (YYYY-MM-DD). */
export function formatIdPattern(pattern: string, prefix: string | null | undefined, seq: number, day: string): string {
  return pattern
    .replace(/\{PREFIX\}/g, prefix ?? '')
    .replace(/\{SEQ(?::(\d))?\}/g, (_, w: string | undefined) => String(seq).padStart(Number(w ?? 4), '0'))
    .replace(/\{YYYY\}/g, day.slice(0, 4))
    .replace(/\{YY\}/g, day.slice(2, 4))
    .replace(/\{MM\}/g, day.slice(5, 7))
    .replace(/\{DD\}/g, day.slice(8, 10));
}

/** Ready-made patterns offered next to the free-text field. */
export const ID_PATTERN_PRESETS = ['{PREFIX}{SEQ:4}', '{PREFIX}-{SEQ:4}', '{PREFIX}{YYYY}{SEQ:4}', '{PREFIX}-{YY}{MM}-{SEQ:3}'] as const;
