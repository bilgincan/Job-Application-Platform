import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/globalSetup.ts'],
    setupFiles: ['./test/setup.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'], // startup only (connect + listen)
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      // The build fails if coverage drops below these
      thresholds: { lines: 60, statements: 60, functions: 60, branches: 60 },
    },
  },
});
