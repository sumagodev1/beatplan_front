/**
 * The settings of every test run. They are set explicitly, because Vite also reads the developer's `.env.local`: without
 * them a file with `VITE_API_MODE=live` sends the tests to a real server, and a Google key in it uses the owner's quota.
 */
export const MOCK_TEST_ENV = {
  VITE_API_MODE: 'mock',
  VITE_API_BASE_URL: '/api/v1',
  VITE_PROXY_TARGET: '',
  VITE_API_TIMEOUT_MS: '',
  VITE_API_MAX_RETRIES: '',
  VITE_CHUNK_TIMEOUT_MS: '',
  VITE_GOOGLE_MAPS_KEY: '',
  VITE_GOOGLE_MAPS_REGION: '',
};

/** Only for the opt-in Playwright project `live` (E2E_LIVE=1). */
export const liveTestEnv = (api: string) => ({ ...MOCK_TEST_ENV, VITE_API_MODE: 'live', VITE_PROXY_TARGET: api });
