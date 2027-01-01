import { latinDigits, numberLocaleOf } from '@/lib/numberLocale';
import { tenantAuth } from './index';

/** The number locale of the organization of the signed-in person (`/auth/me` formats); India's while nobody is signed in or none is set. */
export function orgNumberLocale(): string {
  const f = tenantAuth.getState().user?.tenant.formats;
  const own = latinDigits(numberLocaleOf(f?.locale, f?.language));
  try {
    return own ? Intl.getCanonicalLocales(own)[0]! : 'en-IN';
  } catch {
    return 'en-IN'; // not a locale: a figure never breaks the page
  }
}
