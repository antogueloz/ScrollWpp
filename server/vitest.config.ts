import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup-env.ts'],
    environment: 'node',
    // Los tests crean su propia BD SQLite temporal
    pool: 'forks',
    testTimeout: 30000,
  },
});
