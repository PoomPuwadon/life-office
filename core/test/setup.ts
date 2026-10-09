import { applyD1Migrations, env } from 'cloudflare:test';

const e = env as unknown as { DB: D1Database; DEMO_DB: D1Database; TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
await applyD1Migrations(e.DB, e.TEST_MIGRATIONS);
await applyD1Migrations(e.DEMO_DB, e.TEST_MIGRATIONS);
