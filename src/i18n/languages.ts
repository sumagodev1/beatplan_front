import type { components } from '@/api/generated/schema';

/** A language the platform supports (the backend's `OrgSettings.languages` enum — generated contract type). */
export type PlatformLanguage = components['schemas']['OrgSettings']['languages'][number];
/**
 * The platform's languages, in display order (UI review M14: one list instead of one per screen). Typed against the
 * generated contract so a language added or removed on the server breaks the build here; which of them an
 * organization uses is its `languages` setting.
 */
const ALL: Record<PlatformLanguage, true> = { en: true, hi: true, mr: true };
export const PLATFORM_LANGUAGES = Object.keys(ALL) as PlatformLanguage[];
