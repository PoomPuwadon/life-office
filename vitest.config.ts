import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig(async () => {
  const migrations = await readD1Migrations(here('./generated/migrations'));
  return {
    plugins: [
      cloudflareTest({
        main: './core/src/web.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // Tests never call a paid model: every call goes to the fake provider.
          bindings: { TEST_MIGRATIONS: migrations, FAKE_PROVIDER: '1', DEV_NO_AUTH: '1', MACHINE_URL: 'https://machine.test' },
        },
      }),
    ],
    resolve: {
      alias: {
        '@life/registry': here('./generated/registry.test.ts'),
        '@life/core': here('./core/src/contract.ts'),
      },
    },
    test: {
      include: ['core/test/**/*.test.ts'],
      setupFiles: ['./core/test/setup.ts'],
      testTimeout: 30_000,
    },
  };
});
