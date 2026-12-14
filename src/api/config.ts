/** Runtime API configuration from Vite env (see .env.example). */
export type ApiMode = 'mock' | 'live';

export interface ApiConfig {
  baseUrl: string;
  mode: ApiMode;
  timeoutMs: number;
  maxRetries: number;
}

type EnvLike = Record<string, string | boolean | undefined>;

export function readApiConfig(env: EnvLike = import.meta.env as unknown as EnvLike): ApiConfig {
  const raw = String(env.VITE_API_MODE ?? '')
    .trim()
    .toLowerCase();
  const mode: ApiMode = raw === 'live' ? 'live' : 'mock';
  const baseUrl =
    String(env.VITE_API_BASE_URL ?? '')
      .trim()
      .replace(/\/+$/, '') || '/api/v1';
  const timeoutMs = positiveInt(env.VITE_API_TIMEOUT_MS) ?? 15000;
  const retries = env.VITE_API_MAX_RETRIES;
  const maxRetries = retries === '0' ? 0 : (positiveInt(retries) ?? 2);
  return { baseUrl, mode, timeoutMs, maxRetries };
}

function positiveInt(v: unknown): number | undefined {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n > 0 ? n : undefined;
}
