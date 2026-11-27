import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './worker.js';

const host = 'https://puzzle-stats.robinluiz.fr';
const origin = 'https://puzzle.robinluiz.fr';
const password = 'local-test-only';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const env = { DASHBOARD_PASSWORD: password, WRITES: { limit: () => ({ success: true }) }, DB: { prepare(sql) {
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
  const get = pw => send('/', {headers:{Authorization:'Basic ' + btoa('robin:' + pw)}});
  assert.equal((await send('/')).status, 401);
  assert.equal((await get('wrong')).status, 401);
  const day = 86400;
  for (const age of [10, 121, day + 10, 7*day + 10, 30*day + 10]) {
    db.prepare('INSERT INTO players VALUES (?, unixepoch() - ?)').run(crypto.randomUUID(), age);
  }
  const response = await get(password);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(Array.from((await response.text()).matchAll(/<dd>(\d+)<\/dd>/g), m => +m[1]), [1, 2, 3, 4]);
  await worker.scheduled(null, env);
  assert.equal(db.prepare('SELECT count(*) AS n FROM players').get().n, 4);
  delete env.DASHBOARD_PASSWORD;
  assert.equal((await get(password)).status, 401);
});
