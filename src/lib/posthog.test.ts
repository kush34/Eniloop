import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';

test('PostHog routes only to the linked repository even when another is selected', async () => {
  const { postHogRepository, postHogScope } = await import('./posthog.ts');
  const rag = { id: 1, installation: 5, name: 'kush34/rag' };
  const eniloop = { id: 2, installation: 5, name: 'kush34/Eniloop' };
  const binding = { host: 'https://us.posthog.com', projectId: '269985', repositoryId: eniloop.id };
  assert.equal(postHogRepository(binding, [rag, eniloop]), eniloop);
  assert.equal(postHogRepository(binding, [rag]), undefined);
  assert.equal(postHogRepository({ ...binding, repositoryId: null }, [rag, eniloop]), undefined);
  assert.notEqual(postHogScope(binding), postHogScope({ ...binding, repositoryId: rag.id }));
  assert.notEqual(postHogScope(binding), postHogScope({ ...binding, projectId: '123' }));
});

const database = process.env.TEST_DATABASE_URL;
test('PostHog connections are encrypted, isolated per user, replaceable and removable', { skip: !database }, async () => {
  process.env.DATABASE_URL = database;
  process.env.CREDENTIAL_ENCRYPTION_KEY = '12'.repeat(32);
  const { bindPostHogRepository, savePostHogConnection, getPostHogConnection, deletePostHogConnection } = await import('./posthog.ts');
  const pool = new pg.Pool({ connectionString: database });
  const user = `posthog-test-${crypto.randomUUID()}`;
  const connection = { host: 'https://us.posthog.com', projectId: '123', apiKey: 'phx-secret', repositoryId: 2 };
  try {
    await savePostHogConnection(user, connection);
    assert.deepEqual(await getPostHogConnection(user), connection);
    assert.equal(await getPostHogConnection(`${user}-other`), undefined);
    const stored = await pool.query('SELECT credential FROM posthog_connections WHERE github_user_id=$1', [user]);
    assert.notEqual(stored.rows[0].credential, connection.apiKey);
    await savePostHogConnection(user, { ...connection, apiKey: 'replacement' });
    assert.equal((await getPostHogConnection(user))?.apiKey, 'replacement');
    await pool.query('UPDATE posthog_connections SET repository_id=NULL WHERE github_user_id=$1', [user]);
    assert.equal((await getPostHogConnection(user))?.repositoryId, null);
    assert.equal(await bindPostHogRepository(user, connection.host, '999', 1), false);
    assert.equal(await bindPostHogRepository(user, connection.host, connection.projectId, 2), true);
    assert.equal(await bindPostHogRepository(user, connection.host, connection.projectId, 1), false);
    assert.deepEqual(await getPostHogConnection(user), { ...connection, apiKey: 'replacement' });
    await deletePostHogConnection(user);
    assert.equal(await getPostHogConnection(user), undefined);
  } finally {
    await pool.query('DELETE FROM posthog_connections WHERE github_user_id=$1', [user]);
    await pool.end();
  }
});
