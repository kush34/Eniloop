import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { captureProposal, parseProposalManifest, PROPOSAL_MANIFEST, saveProposal, validateTestCode } from '../feedback/proposals.ts';
import { WORKSPACE } from '../sandbox/checkout.ts';
import { fakePool, type Handler } from './test-support.ts';
import type { CommandSandbox, FileSandbox } from '../runtime/shared.ts';

const job = { id: 5, lease_token: 'lease' };
const manifest = (value: object) => JSON.stringify({ rule_title: 'Cover it', rule_instructions: 'Always cover it.', path: 'tests/a.test.ts', command: 'npx vitest run tests/a.test.ts', rationale: 'Covers it.', ...value });
const parsed = (value: object) => parseProposalManifest(manifest(value));

test('manifest accepts a normal test path, command and rationale', () => {
  assert.deepEqual(parsed({}), { proposal: { ruleTitle: 'Cover it', ruleInstructions: 'Always cover it.', path: 'tests/a.test.ts', command: 'npx vitest run tests/a.test.ts', rationale: 'Covers it.' } });
  assert.deepEqual(parseProposalManifest('{"rule_title":"T","rule_instructions":"I","path":"a_test.py","command":" pytest a_test.py "}'), { proposal: { ruleTitle: 'T', ruleInstructions: 'I', path: 'a_test.py', command: 'pytest a_test.py', rationale: '' } });
});

test('manifest without a test is a rule-only proposal, but a half test is rejected', () => {
  assert.deepEqual(parseProposalManifest('{"rule_title":" T ","rule_instructions":" I ","rationale":"r"}'), { proposal: { ruleTitle: 'T', ruleInstructions: 'I', rationale: 'r' } });
  assert.deepEqual(parseProposalManifest('{"rule_title":"T","rule_instructions":"I","path":null,"command":null}'), { proposal: { ruleTitle: 'T', ruleInstructions: 'I', rationale: '' } });
  assert.match(('error' in parsed({ command: undefined }) && (parsed({ command: undefined }) as { error: string }).error) || '', /both a test path and a test command/);
  assert.ok('error' in parsed({ path: undefined }));
});

test('manifest requires a bounded rule title and instructions', () => {
  for (const rule_title of [undefined, '', '  ', 'a\nb', 'x'.repeat(121), 3]) assert.ok('error' in parsed({ rule_title }), `title ${String(rule_title)}`);
  for (const rule_instructions of [undefined, '', ' ', 'x'.repeat(4001), 3]) assert.ok('error' in parsed({ rule_instructions }), `instructions ${String(rule_instructions)}`);
  assert.ok('proposal' in parsed({ rule_title: 'x'.repeat(120), rule_instructions: 'x'.repeat(4000) }));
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
const version = { ruleTitle: 'Cover it', ruleInstructions: 'Always cover it.', path: 'tests/a.test.ts', code: 'test()', command: 'run', rationale: 'why' };
const row = (extra: object = {}) => ({ version: 2, rule_title: 'Cover it', rule_instructions: 'Always cover it.', test_path: 'tests/a.test.ts', test_code: 'test()', test_command: 'run', rationale: 'why', expected_failure: null, ...extra });

test('saveProposal assigns version 1, then the next number, inside one locked transaction', async () => {
  const first = database(undefined);
  assert.equal(await saveProposal(first.pool, job, version), 1);
  assert.deepEqual(first.queries.map(q => q.sql.split(' ')[0]), ['BEGIN', 'SELECT', 'SELECT', 'SELECT', 'INSERT', 'COMMIT']);
  assert.match(first.queries[1].sql, /FOR UPDATE/);
  assert.deepEqual(first.queries[4].values, ['9', 1, 'Cover it', 'Always cover it.', 'tests/a.test.ts', 'test()', 'run', 'why', null]);
  const next = database(row({ test_code: 'old' }));
  assert.equal(await saveProposal(next.pool, job, version), 3);
  assert.equal(next.queries[4].values[1], 3);
});

test('saveProposal skips an unchanged proposal but not a changed command or path', async () => {
  const same = database(row());
  assert.equal(await saveProposal(same.pool, job, version), null);
  assert.ok(!same.queries.some(q => q.sql.startsWith('INSERT')));
  assert.equal(await saveProposal(database(row({ test_command: 'other' })).pool, job, version), 3);
  assert.equal(await saveProposal(database(row({ test_path: 'other' })).pool, job, version), 3);
  assert.equal(await saveProposal(database(row({ rule_title: 'Other' })).pool, job, version), 3);
  assert.equal(await saveProposal(database(row({ rule_instructions: 'Other' })).pool, job, version), 3);
});

test('saveProposal stores a rule-only version with null test fields and dedupes it', async () => {
  const ruleOnly = { ruleTitle: 'Cover it', ruleInstructions: 'Always cover it.', rationale: 'why' };
  const first = database(row());
  assert.equal(await saveProposal(first.pool, job, ruleOnly), 3);
  assert.deepEqual(first.queries[4].values, ['9', 3, 'Cover it', 'Always cover it.', null, null, null, 'why', null]);
  const same = database(row({ test_path: null, test_code: null, test_command: null }));
  assert.equal(await saveProposal(same.pool, job, ruleOnly), null);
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
  assert.deepEqual(log, [['proposal', 'Proposal v1: Cover it (test tests/a.test.ts)']]);
  assert.ok(queries.some(q => q.sql.startsWith('INSERT')));
  assert.ok(!(PROPOSAL_MANIFEST in w.files));
});

test('capture saves a rule-only proposal without reading any test file', async () => {
  const w = workspace({ [PROPOSAL_MANIFEST]: JSON.stringify({ rule_title: 'Style', rule_instructions: 'Use tabs.' }) });
  const { pool, queries } = database(undefined);
  const { log, event } = events();
  await captureProposal(w.sandbox, pool, job, event);
  assert.deepEqual(log, [['proposal', 'Proposal v1: Style (rule only)']]);
  assert.deepEqual(queries.find(q => q.sql.startsWith('INSERT'))?.values.slice(4), [null, null, null, '', null]);
  assert.ok(!w.commands.some(c => c.includes('wc -c < \'')));
});

test('capture does nothing without a manifest and does not repeat an unchanged version', async () => {
  const none = events();
  await captureProposal(workspace({}).sandbox, database(undefined).pool, job, none.event);
  assert.deepEqual(none.log, []);
  const w = workspace({ [PROPOSAL_MANIFEST]: manifest({}), [`${WORKSPACE}/tests/a.test.ts`]: 'test()' });
  const same = events();
  await captureProposal(w.sandbox, database(row({ test_command: 'npx vitest run tests/a.test.ts', rationale: 'Covers it.' })).pool, job, same.event);
  assert.deepEqual(same.log, []);
});

test('capture reports invalid manifests and missing or oversized tests without failing', async () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ [PROPOSAL_MANIFEST]: manifest({ path: '../x' }) }, /normalized/],
    [{ [PROPOSAL_MANIFEST]: 'nope' }, /not valid JSON/],
    [{ [PROPOSAL_MANIFEST]: manifest({ rule_title: '' }) }, /rule_title/],
    [{ [PROPOSAL_MANIFEST]: 'x'.repeat(16001) }, /too large/],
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
