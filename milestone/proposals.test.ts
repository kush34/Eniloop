import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { captureProposal, parseProposalManifest, PROPOSAL_MANIFEST, saveProposal, validateTestCode } from './proposals.ts';
import { WORKSPACE } from './checkout.ts';
import { fakePool, type Handler } from './test-support.ts';
import type { CommandSandbox, FileSandbox } from './shared.ts';

const job = { id: 5, lease_token: 'lease' };
const manifest = (value: object) => JSON.stringify({ path: 'tests/a.test.ts', command: 'npx vitest run tests/a.test.ts', rationale: 'Covers it.', ...value });
const parsed = (value: object) => parseProposalManifest(manifest(value));

test('manifest accepts a normal test path, command and rationale', () => {
  assert.deepEqual(parsed({}), { proposal: { path: 'tests/a.test.ts', command: 'npx vitest run tests/a.test.ts', rationale: 'Covers it.' } });
  assert.deepEqual(parseProposalManifest('{"path":"a_test.py","command":" pytest a_test.py "}'), { proposal: { path: 'a_test.py', command: 'pytest a_test.py', rationale: '' } });
});

test('manifest rejects unsafe paths, bad commands and oversized fields', () => {
  for (const path of ['/etc/passwd', '../x.test.ts', 'a/../b.test.ts', 'a//b.test.ts', './a.test.ts', '.git/hooks/x', 'a/', 'a\\b', "a'b.test.ts", 'a b.test.ts', '', 'a'.repeat(301), 5]) {
    assert.ok('error' in parsed({ path }), `path ${String(path)}`);
  }
  assert.ok('error' in parsed({ command: '' }));
  assert.ok('error' in parsed({ command: 'a\nb' }));
  assert.ok('error' in parsed({ command: 'x'.repeat(501) }));
  assert.ok('error' in parsed({ command: 7 }));
  assert.ok('error' in parsed({ rationale: 'x'.repeat(1001) }));
  assert.ok('error' in parseProposalManifest('not json'));
  assert.ok('error' in parseProposalManifest('[]'));
  assert.ok('proposal' in parsed({ path: '.github/x.test.ts' }));
});

test('test code must be non-empty, text and at most 16000 bytes', () => {
  assert.equal(validateTestCode('test("a", () => {});'), undefined);
  assert.match(validateTestCode(' \n') ?? '', /empty/);
  assert.match(validateTestCode('a\0b') ?? '', /not text/);
  assert.match(validateTestCode('é'.repeat(8001)) ?? '', /larger/);
});

function database(latest: object | undefined, leased = true) {
  const queries: { sql: string; values: unknown[] }[] = [];
  const handler: Handler = (sql, values) => {
    queries.push({ sql, values });
    if (sql.includes('FROM jobs')) return leased ? { rows: [{ run_id: '9' }] } : { rows: [] };
    if (sql.includes('FROM regression_proposals')) return { rows: latest ? [latest] : [] };
    return {};
  };
  return { pool: fakePool(handler), queries };
}
const version = { path: 'tests/a.test.ts', code: 'test()', command: 'run', rationale: 'why' };
const row = (extra: object = {}) => ({ version: 2, test_path: 'tests/a.test.ts', test_code: 'test()', test_command: 'run', ...extra });

test('saveProposal assigns version 1, then the next number, inside one locked transaction', async () => {
  const first = database(undefined);
  assert.equal(await saveProposal(first.pool, job, version), 1);
  assert.deepEqual(first.queries.map(q => q.sql.split(' ')[0]), ['BEGIN', 'SELECT', 'SELECT', 'INSERT', 'COMMIT']);
  assert.match(first.queries[1].sql, /FOR UPDATE/);
  assert.deepEqual(first.queries[3].values, ['9', 1, 'tests/a.test.ts', 'test()', 'run', 'why']);
  const next = database(row({ test_code: 'old' }));
  assert.equal(await saveProposal(next.pool, job, version), 3);
  assert.equal(next.queries[3].values[1], 3);
});

test('saveProposal skips an unchanged proposal but not a changed command or path', async () => {
  const same = database(row());
  assert.equal(await saveProposal(same.pool, job, version), null);
  assert.ok(!same.queries.some(q => q.sql.startsWith('INSERT')));
  assert.equal(await saveProposal(database(row({ test_command: 'other' })).pool, job, version), 3);
  assert.equal(await saveProposal(database(row({ test_path: 'other' })).pool, job, version), 3);
});

test('saveProposal fails and rolls back when the lease is lost', async () => {
  const lost = database(undefined, false);
  await assert.rejects(saveProposal(lost.pool, job, version), /Job lease lost/);
  assert.equal(lost.queries.at(-1)?.sql, 'ROLLBACK');
  assert.ok(!lost.queries.some(q => q.sql.startsWith('INSERT')));
});

function workspace(files: Record<string, string>) {
  const commands: string[] = [];
  const sandbox: CommandSandbox & FileSandbox = {
    commands: { run: async command => {
      commands.push(command);
      if (command.startsWith('rm -f')) { delete files[PROPOSAL_MANIFEST]; return { exitCode: 0, stdout: '' }; }
      const name = command.match(/\[ -f '?([^' ]+)'? \]/)?.[1] ?? '';
      return { exitCode: 0, stdout: name in files ? String(Buffer.byteLength(files[name])) : '-1' };
    } },
    files: { write: async () => {}, read: async path => { if (!(path in files)) throw new Error('missing'); return files[path]; } }
  };
  return { sandbox, files, commands };
}
const events = () => { const log: [string, string][] = []; return { log, event: async (kind: string, message: string) => { log.push([kind, message]); } }; };

test('capture saves the manifest, removes it and logs the version', async () => {
  const w = workspace({ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'test()' });
  const { pool, queries } = database(undefined);
  const { log, event } = events();
  await captureProposal(w.sandbox, pool, job, event);
  assert.deepEqual(log, [['proposal', 'Proposal v1: tests/a.test.ts']]);
  assert.ok(queries.some(q => q.sql.startsWith('INSERT')));
  assert.ok(!(PROPOSAL_MANIFEST in w.files));
});

test('capture does nothing without a manifest and does not repeat an unchanged version', async () => {
  const none = events();
  await captureProposal(workspace({}).sandbox, database(undefined).pool, job, none.event);
  assert.deepEqual(none.log, []);
  const w = workspace({ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'test()' });
  const same = events();
  await captureProposal(w.sandbox, database(row({ test_command: 'npx vitest run tests/a.test.ts' })).pool, job, same.event);
  assert.deepEqual(same.log, []);
});

test('capture reports invalid manifests and missing or oversized tests without failing', async () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ [PROPOSAL_MANIFEST]: manifest({ path: '../x' }) }, /normalized/],
    [{ [PROPOSAL_MANIFEST]: 'nope' }, /not valid JSON/],
    [{ [PROPOSAL_MANIFEST]: 'x'.repeat(4001) }, /too large/],
    [{ [PROPOSAL_MANIFEST]: manifest({}) }, /does not exist/],
    [{ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'x'.repeat(16001) }, /larger/],
    [{ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'a\0b' }, /not text/]
  ];
  for (const [files, pattern] of cases) {
    const { pool, queries } = database(undefined);
    const { log, event } = events();
    await captureProposal(workspace(files).sandbox, pool, job, event);
    assert.equal(log.length, 1);
    assert.equal(log[0][0], 'progress');
    assert.match(log[0][1], pattern);
    assert.ok(!queries.some(q => q.sql.startsWith('INSERT')));
  }
});

test('capture lets a lost lease propagate', async () => {
  const w = workspace({ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'test()' });
  await assert.rejects(captureProposal(w.sandbox, database(undefined, false).pool, job, events().event), /Job lease lost/);
});
