import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/globalSetup.js'],
    setupFiles: ['./test/setup.js'],
    testTimeout: 20000,
    hookTimeout: 60000,
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      exclude: ['src/index.js'], // startup only (connect + listen)
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      // The build fails if coverage drops below these
      thresholds: { lines: 60, statements: 60, functions: 60, branches: 60 },
    },
  },
});
