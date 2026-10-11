import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig(async () => {
  const migrations = await readD1Migrations(here('./generated/migrations'));
  // Test-only upload buckets for fixture units, on top of the ones in wrangler.jsonc.
  const testBuckets = JSON.parse(readFileSync(here('./core/test/fixtures/r2.json'), 'utf8')) as { binding: string; bucket_name: string }[];
  return {
    plugins: [
      cloudflareTest({
        main: './core/src/web.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // Tests never call a paid model: every call goes to the fake provider.
          bindings: { TEST_MIGRATIONS: migrations, FAKE_PROVIDER: '1', DEV_NO_AUTH: '1', MACHINE_URL: 'https://machine.test', FILE_LINK_SECRET: 'test-only-secret' },
          r2Buckets: Object.fromEntries(testBuckets.map(b => [b.binding, b.bucket_name])),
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
      // Each department keeps its own tests in its folder, so they go with it.
      include: ['core/test/**/*.test.ts', 'departments/*/test/**/*.test.ts'],
      setupFiles: ['./core/test/setup.ts'],
      testTimeout: 30_000,
    },
  };
});
