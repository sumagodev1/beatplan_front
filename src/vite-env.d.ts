/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend base URL, e.g. http://localhost:3000/api/v1 (default: /api/v1). */
  readonly VITE_API_BASE_URL?: string;
  /** `mock` (default) uses the in-browser mock server; `live` calls the backend. */
  readonly VITE_API_MODE?: 'mock' | 'live';
  readonly VITE_API_TIMEOUT_MS?: string;
  readonly VITE_API_MAX_RETRIES?: string;
  /** Google Maps browser key (restricted to this website and the Maps JavaScript API). Empty: simulated map. */
  readonly VITE_GOOGLE_MAPS_KEY?: string;
  /** Country code for Google Maps (borders and names as used there), e.g. IN. */
  readonly VITE_GOOGLE_MAPS_REGION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
