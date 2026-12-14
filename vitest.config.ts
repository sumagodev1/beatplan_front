import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      css: false,
      restoreMocks: true,
      coverage: {
        provider: 'v8',
        reporter: ['text-summary', 'text', 'html', 'json-summary'],
        reportsDirectory: './coverage',
        include: ['src/lib/**/*.{ts,tsx}', 'src/api/**/*.ts'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/lib/icons.tsx', 'src/api/generated/**'],
        // BUILD_GUIDE M.1: ≥ 80% line coverage on engines; keep a margin above that.
        thresholds: { lines: 90, statements: 90, functions: 90, branches: 80 },
      },
    },
  }),
);
