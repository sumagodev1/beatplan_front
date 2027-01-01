/**
 * Number locale of an organization (code review M9): its own `locale` when set, else its language; undefined = not known.
 * A language without a region (`en`, `hi`, `mr`) is the one of India: 6,00,000 as on cards, in reports and in notices of
 * the server, never 600,000. Never chosen from the currency.
 */
export function numberLocaleOf(locale: string | null | undefined, language: string | null | undefined): string | undefined {
  const own = locale || language;
  if (!own) return undefined;
  return ['en', 'hi', 'mr'].includes(own) ? `${own}-IN` : own;
}
/** Figures have the same digits on every screen (0–9, as reports, cards and files write them), also in Marathi. */
export const latinDigits = (locale: string | undefined): string | undefined => (locale && !locale.includes('-u-') ? `${locale}-u-nu-latn` : locale);
