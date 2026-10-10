// Worker "life-office": the web app behind Cloudflare Access. Serves the clients,
// the API (/api) and the demo sandbox (/demo/api), runs the once-a-minute tick
// and consumes the engine, work and uploads queues.

import { Hono } from 'hono';
import { apiRouter } from './api/web';
import { handleBucketEvent } from './buckets';
import { makeCtx } from './ctx';
import { tick } from './cron';
import { getState } from './db';
import { handleEngine } from './engine';
import type { BucketEvent, EngineMsg, Env, WorkMsg } from './env';
import { runJob } from './jobs/run';

export { Engine } from './engine-do';

const app = new Hono<{ Bindings: Env }>();
app.route('/api', apiRouter('live'));
app.route('/demo/api', apiRouter('demo'));
app.all('*', async c => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : new Response('Not found', { status: 404 })));

export default {
  fetch: app.fetch,

  async scheduled(_event: ScheduledController, env: Env, ectx: ExecutionContext): Promise<void> {
    const waitUntil = (p: Promise<unknown>) => ectx.waitUntil(p);
    await tick(makeCtx(env, 'live', { waitUntil }));
    if (env.DEMO_DB) {
      const demo = makeCtx(env, 'demo', { waitUntil });
      const seen = Number(await getState(demo, 'demo_seen').catch(() => null) ?? 0);
      if (Date.now() - seen < 10 * 60_000) await tick(demo);
    }
  },

  async queue(batch: MessageBatch<EngineMsg | WorkMsg | BucketEvent>, env: Env, ectx: ExecutionContext): Promise<void> {
    const waitUntil = (p: Promise<unknown>) => ectx.waitUntil(p);
    for (const msg of batch.messages) {
      const body = msg.body;
      try {
        if ('object' in body && 'bucket' in body) {
          // R2 events carry no source: upload buckets are always live data.
          await handleBucketEvent(makeCtx(env, 'live', { waitUntil }), body);
          msg.ack();
          continue;
        }
        const ctx = makeCtx(env, body.source, { waitUntil });
        if ('job' in body && !('t' in body)) await runJob(ctx, body.job);
        // The Engine object is the engine's single writer; the queue only carries messages to it.
        else if (env.ENGINE) await env.ENGINE.get(env.ENGINE.idFromName(body.source)).send(body as EngineMsg);
        else await handleEngine(ctx, body as EngineMsg);
        msg.ack();
      } catch (e) {
        console.error(`queue ${batch.queue} message failed`, e);
        msg.retry({ delaySeconds: Math.min(60, 5 * (msg.attempts ?? 1)) });
      }
    }
  },
} satisfies ExportedHandler<Env, EngineMsg | WorkMsg | BucketEvent>;
