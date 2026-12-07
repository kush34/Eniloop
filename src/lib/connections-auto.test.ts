import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

test('automatically selects accessible repositories and preserves an existing selection', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const database = process.env.TEST_DATABASE_URL!;
  const admin = new pg.Pool({ connectionString: database });
  const schema = `connection_test_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const isolated = new URL(database);
  isolated.searchParams.set('options', `-csearch_path=${schema}`);
  process.env.DATABASE_URL = isolated.href;
  const previousKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  const pool = new pg.Pool({ connectionString: isolated.href });
  try {
    await pool.query(`CREATE TABLE repository_connections (
      github_user_id text PRIMARY KEY, github_login text NOT NULL, repository_id bigint NOT NULL,
      repository_name text NOT NULL, installation_id bigint NOT NULL, credential text NOT NULL,
      credential_expires_at timestamptz NOT NULL, updated_at timestamptz DEFAULT now()
    )`);
    const { ensureConnection, saveConnection } = await import('./connections.ts');
    const session = { userId: '123', user: 'test', token: 'token', expires: Date.now() + 60000 };
    const first = { id: 1, name: 'test/first', installation: 10 };
    const second = { id: 2, name: 'test/second', installation: 10 };
    assert.equal(await ensureConnection(session, []), undefined);
    assert.deepEqual(await ensureConnection(session, [first, second]), first);
    await saveConnection(session.userId, session.user, second, session.token, session.expires);
    assert.deepEqual(await ensureConnection(session, [first, second]), second);
    assert.deepEqual(await ensureConnection(session, [first]), first);
    const renamed = { ...first, name: 'test/renamed' };
    assert.deepEqual(await ensureConnection(session, [renamed]), renamed);
  } finally {
    process.env.DATABASE_URL = database;
    if (previousKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = previousKey;
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
