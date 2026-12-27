import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import './scripts/test-temp';
export default defineConfig({
  plugins: [react()],
  // Backend .env must not turn a production frontend build into a development React bundle.
  envDir: false,
  server: { proxy: { '/api': 'http://127.0.0.1:4000' } },
  build: { outDir: 'dist/web' },
  test: {
    include: ['tests/**/*.test.{ts,tsx,mjs}'],
    // Node's test runner owns these proof guards; mandatory pg:proof:test runs them.
    exclude: ['tests/postgresql-proof-hash.test.mjs'],
    testTimeout: 60000,
    hookTimeout: 180000,
    fileParallelism: false,
  },
});
