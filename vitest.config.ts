import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@nova/security': path.resolve(ROOT_DIR, 'packages/security/src/index.ts'),
      '@nova/observability': path.resolve(ROOT_DIR, 'packages/observability/src/index.ts'),
      '@nova/redis': path.resolve(ROOT_DIR, 'packages/redis/src/index.ts'),
      '@nova/database': path.resolve(ROOT_DIR, 'packages/database/src/index.ts'),
      '@nova/providers': path.resolve(ROOT_DIR, 'packages/providers/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
