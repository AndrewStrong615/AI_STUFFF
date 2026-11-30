import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    // Guard rail: the automated suite must never touch real Claude.
    env: { JARVIS_TEST: '1' },
  },
});
