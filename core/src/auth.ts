// Two kinds of access. The web app sits behind Cloudflare Access, and the Worker
// checks Access's signed header itself too. Machines (runner, phone bridge, MCP
// clients) use tokens made in the admin panel, stored only as a hash.

import type { Ctx } from './ctx';
import type { Env } from './env';
import { all, first, run, Tx } from './db';
import { newId, randomToken, sha256Hex, UserError } from './util';

/* ---------------- Cloudflare Access ---------------- */

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
let jwksCache: { at: number; team: string; keys: Jwk[] } | null = null;

const b64url = (s: string): Uint8Array => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};

async function keysFor(team: string, refresh = false): Promise<Jwk[]> {
  if (!refresh && jwksCache && jwksCache.team === team && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Could not load Access keys (${res.status})`);
  const body = await res.json() as { keys: Jwk[] };
  jwksCache = { at: Date.now(), team, keys: body.keys };
  return body.keys;
}

export interface Identity { email: string | null; dev: boolean }

/** Returns who is signed in, or null when the request did not come through Access. */
export async function checkAccess(req: Request, env: Env): Promise<Identity | null> {
  if (env.DEV_NO_AUTH === '1') return { email: 'local developer', dev: true };
  const team = env.ACCESS_TEAM_DOMAIN?.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = env.ACCESS_AUD;
  if (!team || !aud) return null;
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64url(parts[0]))) as { kid: string; alg: string };
    const payload = JSON.parse(new TextDecoder().decode(b64url(parts[1]))) as { aud: string | string[]; exp: number; iss: string; email?: string };
    if (header.alg !== 'RS256') return null;
    let jwk = (await keysFor(team)).find(k => k.kid === header.kid);
    if (!jwk) jwk = (await keysFor(team, true)).find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.exp * 1000 < Date.now()) return null;
    if (payload.iss !== `https://${team}`) return null;
    return { email: payload.email ?? null, dev: false };
  } catch {
    return null;
  }
}

/* ---------------- machine tokens ---------------- */

export type MachineKind = 'runner' | 'bridge' | 'mcp';
export const MACHINE_KINDS: MachineKind[] = ['runner', 'bridge', 'mcp'];

export interface TokenRow { id: string; name: string; kind: MachineKind; created_at: number; last_used_at: number | null; revoked_at: number | null }

export async function createMachineToken(ctx: Ctx, name: string, kind: string): Promise<{ token: string; record: TokenRow }> {
  const n = (name ?? '').trim();
  if (!n) throw new UserError('Give the token a name, so you know which machine uses it.');
  if (!MACHINE_KINDS.includes(kind as MachineKind)) throw new UserError('Choose what uses the token: runner, bridge or mcp.');
  const token = randomToken(`lo_${kind}_`);
  const id = newId();
  await new Tx(ctx)
    .run('INSERT INTO machine_tokens (id, name, kind, token_hash, created_at) VALUES (?, ?, ?, ?, ?)', id, n, kind, await sha256Hex(token), ctx.now())
    .event('token.created', { id, name: n, kind })
    .commit();
  return { token, record: (await first<TokenRow>(ctx, 'SELECT id, name, kind, created_at, last_used_at, revoked_at FROM machine_tokens WHERE id = ?', id))! };
}

export async function listMachineTokens(ctx: Ctx): Promise<TokenRow[]> {
  return all<TokenRow>(ctx, 'SELECT id, name, kind, created_at, last_used_at, revoked_at FROM machine_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC');
}

export async function revokeMachineToken(ctx: Ctx, id: string): Promise<void> {
  const t = await first<TokenRow>(ctx, 'SELECT * FROM machine_tokens WHERE id = ? AND revoked_at IS NULL', id);
  if (!t) throw new UserError('That token does not exist.', 404);
  await new Tx(ctx)
    .run('UPDATE machine_tokens SET revoked_at = ? WHERE id = ?', ctx.now(), id)
    .event('token.revoked', { id, name: t.name, kind: t.kind })
    .commit();
}

/** Checks `Authorization: Bearer <token>` for one of the allowed kinds. */
export async function checkMachineToken(ctx: Ctx, authorization: string | null, kinds: MachineKind[]): Promise<TokenRow | null> {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');
  if (!m) return null;
  const hash = await sha256Hex(m[1]);
  const t = await first<TokenRow>(ctx, 'SELECT id, name, kind, created_at, last_used_at, revoked_at FROM machine_tokens WHERE token_hash = ? AND revoked_at IS NULL', hash);
  if (!t || !kinds.includes(t.kind)) return null;
  if (!t.last_used_at || ctx.now() - t.last_used_at > 60_000) await run(ctx, 'UPDATE machine_tokens SET last_used_at = ? WHERE id = ?', ctx.now(), t.id);
  return t;
}
