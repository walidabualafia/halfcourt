import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { makeServer } from '../server.js';
import { evaluate } from '../docs/engine.js';

test('API matches browser calculations and only serves intended files', async (t) => {
  const server = makeServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (body, type = 'application/json') =>
    fetch(base + '/api/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': type },
      body,
    });
  const data = await (await fetch(base + '/example.json')).json();
  const res = await post(JSON.stringify(data));
  assert.deepEqual(await res.json(), evaluate(data));
  for (const path of ['/', '/index.html', '/app.css', '/app.js', '/engine.js', '/healthz'])
    assert.equal((await fetch(base + path)).status, 200);
  for (const path of ['/.env', '/infra/deploy.yml', '/server.js', '/.git/config'])
    assert.equal((await fetch(base + path)).status, 404);
  assert.equal((await post('not-json')).status, 400);
  assert.equal((await post('{}')).status, 422);
  assert.equal((await post('{}', 'text/plain')).status, 415);
  assert.equal((await post('x'.repeat(65537))).status, 413);
});
