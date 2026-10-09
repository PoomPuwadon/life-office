// Makes a VAPID key pair for Web Push with Node's built-in crypto, and prints
// the commands to store it as Worker secrets. The keys are printed only to your
// terminal; nothing is written to disk.
// Usage: node scripts/vapid-keys.ts

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

console.log('Store these as secrets of the web Worker (paste each value when asked):\n');
console.log('  npx wrangler secret put VAPID_PUBLIC_KEY -c wrangler.jsonc');
console.log(`    ${b64url(pub)}\n`);
console.log('  npx wrangler secret put VAPID_PRIVATE_KEY -c wrangler.jsonc');
console.log(`    ${jwk.d}\n`);
console.log('  npx wrangler secret put VAPID_SUBJECT -c wrangler.jsonc');
console.log('    mailto:<an address of yours>\n');
console.log('Keep the private key secret. Changing the keys later means every device has to subscribe again.');
