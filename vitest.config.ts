import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { cambridgeIndex } from './scripts/cambridge/index-plugin.mjs';

/**
 * Fast by default, deep on demand.
 *
 * Property tests default to 100 iterations so the suite returns in seconds
 * during development. CI and pre-release runs set FC_RUNS=10000 for the full
 * mathematical sweep. Same tests either way — only the sample size changes.
 */
export default defineConfig({
  // The build-time catalog index Today's cards import (catalogIndex.ts).
  plugins: [cambridgeIndex()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@data': fileURLToPath(new URL('./data', import.meta.url)),
    },
  },
  test: {
    // Component tests (.tsx) + actions.test.ts (uses host DOM helpers) run in jsdom;
    // pure logic .test.ts suites stay on fast node so perf tests are unencumbered.
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/actions.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          include: ['src/**/*.test.tsx', 'src/**/actions.test.ts'],
          environment: 'jsdom',
        },
      },
    ],
    setupFiles: ['./src/test/setup.ts'],
    // Perf assertions are timing-sensitive; keep worker count modest so a
    // saturated CPU cannot produce a false failure.
    maxConcurrency: 4,
    reporters: process.env.CI ? ['default'] : ['dot'],
    testTimeout: 60_000,
  },
});
