// Worker "life-office-machine": machine endpoints on their own address, not
// behind the login. Every request needs a token made in the admin panel.

import { Hono } from 'hono';
import { machineRouter } from './api/machine';
import type { Env } from './env';

const app = new Hono<{ Bindings: Env }>();
app.route('/', machineRouter());

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
