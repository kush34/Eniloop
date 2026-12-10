import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer, same } from '../runtime/server.ts';
test('state comparison and transport configuration', () => {
  assert.equal(same('abc', 'abc'), true);
  assert.equal(same('abc', 'abd'), false);
  assert.equal(same('abc', null), false);
  assert.throws(() => createServer({ baseUrl: 'http://example.com', clientId: 'client', clientSecret: 'secret', appSlug: 'app' }), /HTTPS/);
});
test('login initiates OAuth with state and callback', async () => {
  const server = createServer({ baseUrl: 'http://localhost:3000', clientId: 'client', clientSecret: 'secret', appSlug: 'app' });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/login`, { redirect: 'manual' });
    const location = response.headers.get('location'), cookie = response.headers.get('set-cookie');
    assert.ok(location && cookie);
    const target = new URL(location);
    assert.equal(target.hostname, 'github.com');
    assert.equal(target.searchParams.get('client_id'), 'client');
    assert.equal(target.searchParams.get('redirect_uri'), 'http://localhost:3000/callback');
    assert.ok(target.searchParams.get('state'));
    assert.match(cookie, /HttpOnly; SameSite=Lax/);
  } finally { server.close(); }
});
