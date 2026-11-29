import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './worker.js';

const host = 'https://puzzle-stats.robinluiz.fr';
const origin = 'https://puzzle.robinluiz.fr';
const access = { ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: 'traffic-dashboard', ACCESS_EMAIL: 'owner@example.com' };
const rsa = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const [signer, stranger] = await Promise.all([1, 2].map(() => crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])));
const jwks = JSON.stringify({ keys: [{ ...await crypto.subtle.exportKey('jwk', signer.publicKey), kid: 'key-1' }] });
const encode = value => Buffer.from(value).toString('base64url');
// A token as Cloudflare Access signs them for the owner, unless `claims` or `key` say otherwise.
async function token(claims = {}, key = signer) {
  const payload = { iss: access.ACCESS_TEAM_DOMAIN, aud: [access.ACCESS_AUD], email: access.ACCESS_EMAIL, exp: Math.floor(Date.now() / 1000) + 600, ...claims };
  const body = encode(JSON.stringify({ alg: 'RS256', kid: 'key-1' })) + '.' + encode(JSON.stringify(payload));
  return body + '.' + encode(new Uint8Array(await crypto.subtle.sign(rsa.name, key.privateKey, Buffer.from(body))));
}
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const env = { ...access, WRITES: { limit: () => ({ success: true }) }, DB: { prepare(sql) {
    const stmt = db.prepare(sql);
    return { run: () => stmt.run(), bind: (...args) => ({ run: () => stmt.run(...args), first: () => stmt.get(...args) }) };
  } } };
  const send = (path, init) => worker.fetch(new Request(host + path, init), env);
  const move = (id, from = origin) => send('/move', {method:'POST', headers:{Origin:from,'Content-Length':String(id.length)}, body:id});
  return {db, env, send, move};
}

test('only a valid browser move is stored, repeated moves do not double count', async t => {
  const {db, env, move} = fixture(t);
  const id = crypto.randomUUID();
  assert.equal((await move(id, 'https://elsewhere.test')).status, 403);
  assert.equal((await move('x'.repeat(36))).status, 400);
  for (let i = 0; i < 2; i++) {
    const result = await move(id);
    assert.equal(result.status, 204);
    assert.equal(result.headers.get('Access-Control-Allow-Origin'), origin);
  }
  env.WRITES.limit = () => ({success:false});
  assert.equal((await move(crypto.randomUUID())).status, 429);
  assert.equal(db.prepare('SELECT count(*) AS n FROM players').get().n, 1);
});

test('private rolling counts exclude idle browsers and pruning preserves recent players', async t => {
  const {db, env, send} = fixture(t);
  t.mock.method(globalThis, 'fetch', async url => url === access.ACCESS_TEAM_DOMAIN + '/cdn-cgi/access/certs' ? new Response(jwks) : new Response(null, { status: 404 }));
  const get = async (...forged) => send('/', {headers:{'Cf-Access-Jwt-Assertion': await token(...forged)}});
  assert.equal((await send('/')).status, 403);
  assert.equal((await get({}, stranger)).status, 403);
  assert.equal((await get({ email: 'someone@example.com' })).status, 403);
  assert.equal((await get({ aud: ['another-application'] })).status, 403);
  assert.equal((await get({ iss: 'https://other.cloudflareaccess.com' })).status, 403);
  assert.equal((await get({ exp: Math.floor(Date.now() / 1000) - 1 })).status, 403);
  const day = 86400;
  for (const age of [10, 121, day + 10, 7*day + 10, 30*day + 10]) {
    db.prepare('INSERT INTO players VALUES (?, unixepoch() - ?)').run(crypto.randomUUID(), age);
  }
  const response = await get();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(Array.from((await response.text()).matchAll(/<dd>(\d+)<\/dd>/g), m => +m[1]), [1, 2, 3, 4]);
  await worker.scheduled(null, env);
  assert.equal(db.prepare('SELECT count(*) AS n FROM players').get().n, 4);
  delete env.ACCESS_AUD;
  assert.equal((await get()).status, 403);
});
