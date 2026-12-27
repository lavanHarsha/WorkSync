import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/*.integration.ts'],
    setupFiles: ['tests/integration/environment.ts'],
    fileParallelism: false,
    testTimeout: 25_000,
    hookTimeout: 25_000,
    restoreMocks: true,
  },
});
