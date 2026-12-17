import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
test('PostHog connections are encrypted, isolated per user, replaceable and removable', { skip: !database }, async () => {
  process.env.DATABASE_URL = database;
  process.env.CREDENTIAL_ENCRYPTION_KEY = '12'.repeat(32);
  const { savePostHogConnection, getPostHogConnection, deletePostHogConnection } = await import('./posthog.ts');
  const pool = new pg.Pool({ connectionString: database });
  const user = `posthog-test-${crypto.randomUUID()}`;
  const connection = { host: 'https://us.posthog.com', projectId: '123', apiKey: 'phx-secret' };
  try {
    await savePostHogConnection(user, connection);
    assert.deepEqual(await getPostHogConnection(user), connection);
    assert.equal(await getPostHogConnection(`${user}-other`), undefined);
    const stored = await pool.query('SELECT credential FROM posthog_connections WHERE github_user_id=$1', [user]);
    assert.notEqual(stored.rows[0].credential, connection.apiKey);
    await savePostHogConnection(user, { ...connection, apiKey: 'replacement' });
    assert.equal((await getPostHogConnection(user))?.apiKey, 'replacement');
    await deletePostHogConnection(user);
    assert.equal(await getPostHogConnection(user), undefined);
  } finally {
    await pool.query('DELETE FROM posthog_connections WHERE github_user_id=$1', [user]);
    await pool.end();
  }
});
