import { defineConfig } from 'vite';

// Benchmarks are slower than unit tests and print a report instead of asserting targets.
// Run with `npm run bench`.
export default defineConfig({
  test: {
    include: ['src/benchmarks/**/*.bench.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    reporters: ['verbose'],
  },
} as never);
