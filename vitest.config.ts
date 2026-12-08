import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

// Integration tests connect to the local Postgres as the admin role, whose
// password `npm run setup` wrote to .env. Unit tests get no env at all.
const dotenv = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'integration',
          include: ['**/test/**/*.int.test.ts'],
          exclude: ['**/node_modules/**'],
          environment: 'node',
          env: dotenv,
          testTimeout: 180_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
