import { WORKSPACE } from '../sandbox/checkout.ts';
import { errorMessage, isRecord, type CommandSandbox, type FileSandbox, type Pool } from '../runtime/shared.ts';

// The agent saves this manifest outside the repository; the worker validates it before storing a version.
export const PROPOSAL_MANIFEST = '/tmp/eniloo-proposal.json';
// Room for a 4000 character rule plus escaping, a test path, a command and a rationale.
const MAX_MANIFEST_BYTES = 16000;
const MAX_TEST_BYTES = 16000;

// Every proposal has a rule; the test (path and command together) only exists for bug feedback.
export type Proposal = { ruleTitle: string; ruleInstructions: string; path?: string; command?: string; expectedFailure?: string; rationale: string };
export type ProposalVersion = Proposal & { code?: string };

export function parseProposalManifest(text: string): { proposal: Proposal } | { error: string } {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { error: 'The manifest is not valid JSON.' }; }
  if (!isRecord(value)) return { error: 'The manifest must be a JSON object.' };
  const { rule_title: title, rule_instructions: instructions, path = null, command = null, expected_failure: expectedFailure = null, rationale = '' } = value;
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || /[\r\n\0]/.test(title)) return { error: 'rule_title must be one non-empty line of at most 120 characters.' };
  if (typeof instructions !== 'string' || !instructions.trim() || instructions.trim().length > 4000 || instructions.includes('\0')) return { error: 'rule_instructions must be non-empty text of at most 4000 characters.' };
  if (typeof rationale !== 'string' || rationale.length > 1000 || rationale.includes('\0')) return { error: 'The rationale must be text of at most 1000 characters.' };
  const rule = { ruleTitle: title.trim(), ruleInstructions: instructions.trim(), rationale: rationale.trim() };
  if (path === null && command === null && expectedFailure === null) return { proposal: rule };
  if (path === null || command === null) return { error: 'Give both a test path and a test command, or neither for a rule-only proposal.' };
  if (typeof path !== 'string' || !path || path.length > 300 || path.startsWith('/') || path.includes('\\') || !/^[\w.@+\-/]+$/.test(path)) return { error: 'The test path must be a repository-relative path of at most 300 characters.' };
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..') || parts[0] === '.git') return { error: 'The test path must be normalized and inside the repository, not under .git.' };
  if (typeof command !== 'string' || !command.trim() || command.length > 500 || /[\r\n\0]/.test(command)) return { error: 'The test command must be one non-empty line of at most 500 characters.' };
  if (expectedFailure !== null && (typeof expectedFailure !== 'string' || !expectedFailure.trim() || expectedFailure.length > 500 || /[\r\n\0]/.test(expectedFailure))) return { error: 'expected_failure must be one non-empty line of at most 500 characters.' };
  return { proposal: { ...rule, path, command: command.trim(), ...(typeof expectedFailure === 'string' ? { expectedFailure: expectedFailure.trim() } : {}) } };
}

export function validateTestCode(code: string): string | undefined {
  if (!code.trim()) return 'The test file is empty.';
  if (Buffer.byteLength(code) > MAX_TEST_BYTES) return 'The test file is larger than 16000 bytes.';
  if (code.includes('\0')) return 'The test file is not text.';
}

// Insert-only. The job row lock serializes concurrent writers, so versions stay consecutive.
// Returns the new version, or null when the latest version already has the same content.
export async function saveProposal(pool: Pool, job: { id: number | string; lease_token: string }, proposal: ProposalVersion): Promise<number | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query<{ run_id: string }>('SELECT run_id FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL FOR UPDATE', [job.id, job.lease_token]);
    if (!claimed.rowCount) throw new Error('Job lease lost.');
    const runId = claimed.rows[0].run_id;
    await client.query('SELECT id FROM runs WHERE id=$1 FOR UPDATE', [runId]);
    const latest = await client.query<{ version: number; rule_title: string | null; rule_instructions: string | null; test_path: string | null; test_code: string | null; test_command: string | null; expected_failure: string | null; rationale: string }>('SELECT version, rule_title, rule_instructions, test_path, test_code, test_command, expected_failure, rationale FROM regression_proposals WHERE run_id=$1 ORDER BY version DESC LIMIT 1', [runId]);
    const last = latest.rows[0];
    const [path, code, command] = [proposal.path ?? null, proposal.code ?? null, proposal.command ?? null];
    if (last && last.rule_title === proposal.ruleTitle && last.rule_instructions === proposal.ruleInstructions && last.test_path === path && last.test_code === code && last.test_command === command && (last.expected_failure ?? null) === (proposal.expectedFailure ?? null) && (last.rationale ?? '') === proposal.rationale) {
      await client.query('COMMIT');
      return null;
    }
    const version = (last?.version ?? 0) + 1;
    await client.query('INSERT INTO regression_proposals (run_id, version, rule_title, rule_instructions, test_path, test_code, test_command, rationale, expected_failure) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [runId, version, proposal.ruleTitle, proposal.ruleInstructions, path, code, command, proposal.rationale, proposal.expectedFailure ?? null]);
    await client.query('COMMIT');
    return version;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

// Reads the agent's manifest and test file from the workspace and stores a new version when they changed.
// A missing manifest does nothing and an invalid one is reported; neither fails the run.
export async function captureProposal(
  sandbox: CommandSandbox & FileSandbox, pool: Pool, job: { id: number | string; lease_token: string },
  event: (kind: string, message: string) => Promise<void>, timeoutMs = 30000
): Promise<void> {
  const reject = (reason: string) => event('progress', `Proposal not saved: ${reason}`);
  try {
    const probe = await sandbox.commands.run(`if [ -f ${PROPOSAL_MANIFEST} ]; then wc -c < ${PROPOSAL_MANIFEST}; else echo -1; fi`, { cwd: WORKSPACE, timeoutMs });
    const size = Number(probe.stdout.trim());
    if (!(size >= 0)) return;
    const manifest = size > MAX_MANIFEST_BYTES ? undefined : await sandbox.files.read(PROPOSAL_MANIFEST);
    await sandbox.commands.run(`rm -f ${PROPOSAL_MANIFEST}`, { cwd: WORKSPACE, timeoutMs });
    if (manifest === undefined) return void await reject('The manifest is too large.');
    const parsed = parseProposalManifest(manifest);
    if ('error' in parsed) return void await reject(parsed.error);
    const { proposal } = parsed;
    let code: string | undefined;
    if (proposal.path) {
      // The path is restricted to a safe character set, so it is safe to quote here.
      const file = `${WORKSPACE}/${proposal.path}`;
      const found = await sandbox.commands.run(`if [ -f '${file}' ] && [ ! -L '${file}' ]; then wc -c < '${file}'; else echo -1; fi`, { cwd: WORKSPACE, timeoutMs });
      const bytes = Number(found.stdout.trim());
      if (!(bytes >= 0)) return void await reject(`${proposal.path} does not exist in the repository.`);
      if (bytes > MAX_TEST_BYTES) return void await reject('The test file is larger than 16000 bytes.');
      code = await sandbox.files.read(file);
      const problem = validateTestCode(code);
      if (problem) return void await reject(problem);
    }
    const version = await saveProposal(pool, job, { ...proposal, code });
    if (version !== null) await event('proposal', `Proposal v${version}: ${proposal.ruleTitle}${proposal.path ? ` (test ${proposal.path})` : ' (rule only)'}`);
  } catch (error) {
    const message = errorMessage(error);
    if (message === 'Job lease lost.') throw error;
    await reject(message);
  }
}
