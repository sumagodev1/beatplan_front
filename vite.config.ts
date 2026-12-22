import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Separate dep-optimizer caches let several dev servers run side by side (VITE_CACHE_DIR).
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  // VITE_PROXY_TARGET (e.g. http://localhost:3000) proxies /api to a real backend, so live mode can use
  // VITE_API_BASE_URL=/api/v1 from any dev port without CORS (used by the opt-in `live` Playwright project).
  server: {
    port: 5173,
    proxy: process.env.VITE_PROXY_TARGET
      ? { '/api': { target: process.env.VITE_PROXY_TARGET, changeOrigin: true }, '/ws': { target: process.env.VITE_PROXY_TARGET, changeOrigin: true, ws: true } }
      : undefined,
  },
  build: {
    rolldownOptions: {
      output: {
        // Portal screens are already lazy-loaded per route (src/app/screens.ts). Split the long-lived
        // framework code out of the entry chunk so it caches across deploys and stays < 500 kB.
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 20 },
            { name: 'router', test: /[\\/]node_modules[\\/]react-router[\\/]/, priority: 15 },
          ],
        },
      },
    },
  },
});
