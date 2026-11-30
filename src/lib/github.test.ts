import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';
import { equal, getSession, putSession, deleteSession } from './github.ts';

test('encrypted sessions survive reads, expire, and can be revoked', async (t) => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  const rows = new Map<string, { data: string; expires: number }>();
  t.mock.method(pg.Pool.prototype, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('expires_at <= now()')) return { rows: [] };
    const id = params[0] as string;
    if (sql.startsWith('INSERT')) rows.set(id, { data: params[1] as string, expires: params[2] as number });
    if (sql.startsWith('DELETE')) rows.delete(id);
    const row = rows.get(id);
    return { rows: sql.startsWith('SELECT') && row && row.expires > Date.now() ? [row] : [] };
  }) as typeof pg.Pool.prototype.query);
  assert.ok(equal('abc', 'abc')); assert.ok(!equal('abc', 'abd')); assert.ok(!equal(null, 'a'));
  await putSession('test', { token: 'secret', expires: Date.now() + 10000 });
  assert.equal((await getSession('test'))?.token, 'secret');
  assert.ok(!JSON.stringify([...rows]).includes('secret'));
  await deleteSession('test'); assert.equal(await getSession('test'), null);
  await putSession('test', { expires: Date.now() - 1 }); assert.equal(await getSession('test'), null);
});
