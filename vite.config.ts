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
  server: { port: 5173 },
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
