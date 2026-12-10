import { randomUUID } from 'node:crypto';
import { createAgentSandbox } from '../sandbox/dependencies.ts';
import { checkout, WORKSPACE } from '../sandbox/checkout.ts';
import { chooseReplayCommits, classifyCase, classifyReplay, loadCommitInputs, type CaseName, type CaseResult, type Target } from './replay.ts';
import { CLAIM_GATE, errorField, errorMessage, type Db, type IssueSnapshot, type Pool, type Sandbox } from '../runtime/shared.ts';

type Request = { id: string; run_id: string; version: number; requested_by: string; lease_token: string; repository: string; issue_snapshot: IssueSnapshot; test_path: string; test_code: string; test_command: string; expected_failure: string | null };
type Case = { name: CaseName; result: CaseResult; sha: string | null; exitCode: number | null; output: string; started: Date; finished: Date };

export async function claimReplay(db: Db): Promise<Request | undefined> {
  const token = randomUUID();
  const result = await db.query<Request>(`WITH candidate AS (
    SELECT id FROM proposal_replay_requests WHERE completed_at IS NULL AND available_at <= now() AND (lease_until IS NULL OR lease_until < now()) AND ${CLAIM_GATE} ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
  ), claimed AS (UPDATE proposal_replay_requests SET lease_token=$1, lease_until=now()+interval '20 minutes', attempts=attempts+1 WHERE id=(SELECT id FROM candidate) RETURNING *)
  SELECT claimed.*, r.repository, r.issue_snapshot, p.test_path, p.test_code, p.test_command, p.expected_failure
  FROM claimed JOIN runs r ON r.id=claimed.run_id JOIN regression_proposals p ON p.run_id=claimed.run_id AND p.version=claimed.version`, [token]);
  return result.rows[0];
}

export async function processReplay(pool: Pool, request: Request, credential: (request: Request) => Promise<string>, runtime: { create(): Promise<Sandbox>; checkout: typeof checkout } = {
  create: () => createAgentSandbox({ timeoutMs: 600000 }), checkout
}): Promise<void> {
  const inputs = await loadCommitInputs(pool, request.run_id);
  const chosen = inputs ? chooseReplayCommits(inputs.inputs) : { buggy: null, fixed: null };
  let token: string | undefined, credentialError = '';
  try { token = await credential(request); } catch (error) { credentialError = errorMessage(error); }
  const runCase = async (name: CaseName, target: Target | null): Promise<Case> => {
    const started = new Date();
    let result: CaseResult = 'inconclusive', exitCode: number | null = null, output: string;
    if (!target) output = `The ${name} commit or patch is unknown.`;
    else if (!token) { result = 'setup_failed'; output = credentialError || 'Repository credentials unavailable.'; }
    else {
      let sandbox: Sandbox | undefined;
      try {
        sandbox = await runtime.create();
        await runtime.checkout(sandbox, request.repository, target.sha, token);
        if (target.patchEventId !== null) {
          const patch = await pool.query<{ message: string }>("SELECT message FROM run_events WHERE id=$1 AND run_id=$2 AND kind='diff'", [target.patchEventId, request.run_id]);
          if (!patch.rows[0]) throw new Error('Recorded patch is unavailable.');
          await sandbox.files.write('/tmp/eniloo-replay.patch', patch.rows[0].message);
          await sandbox.commands.run('git apply --binary /tmp/eniloo-replay.patch', { cwd: WORKSPACE, timeoutMs: 30000 });
        }
        // The manifest validator restricts the path; additionally reject symlink escapes.
        const file = `${WORKSPACE}/${request.test_path}`;
        await sandbox.commands.run(`mkdir -p "$(dirname '${file}')" && test "$(realpath -m '${file}')" = '${file}'`, { timeoutMs: 30000 });
        await sandbox.files.write(file, request.test_code);
        try {
          const command = await sandbox.commands.run(request.test_command, { cwd: WORKSPACE, timeoutMs: 120000 });
          exitCode = command.exitCode; output = `${command.stdout}\n${command.stderr ?? ''}`;
        } catch (error) {
          const code = errorField(error, 'exitCode');
          exitCode = typeof code === 'number' ? code : null;
          output = `${String(errorField(error, 'stdout') ?? '')}\n${String(errorField(error, 'stderr') ?? '')}`;
        }
        result = classifyCase(name, { kind: 'ran', exitCode, output }, request.test_path, request.expected_failure ?? undefined);
      } catch (error) { result = 'setup_failed'; output = errorMessage(error) || 'Sandbox setup failed.'; }
      finally { if (sandbox) await sandbox.kill().catch(() => {}); }
    }
    return { name, result, sha: target?.sha ?? null, exitCode, output: output.replaceAll('\0', '').slice(0, 16000), started, finished: new Date() };
  };
  const cases = [await runCase('buggy', chosen.buggy), await runCase('fixed', chosen.fixed)];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock the run before the request, matching the decision path's lock order.
    await client.query('SELECT id FROM runs WHERE id=$1 FOR UPDATE', [request.run_id]);
    const claimed = await client.query("UPDATE proposal_replay_requests SET completed_at=now(), lease_token=NULL, lease_until=NULL WHERE id=$1 AND lease_token=$2 AND lease_until>now() AND completed_at IS NULL RETURNING id", [request.id, request.lease_token]);
    if (!claimed.rowCount) throw new Error('Replay lease lost.');
    const replay = await client.query<{ id: string }>(`INSERT INTO proposal_replays (run_id,version,result,buggy_ref,fixed_ref,requested_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [request.run_id, request.version, classifyReplay(cases[0].result, cases[1].result), chosen.buggy?.ref ?? null, chosen.fixed?.ref ?? null, request.requested_by]);
    for (const item of cases) await client.query(`INSERT INTO proposal_replay_cases (replay_id,case_name,result,command,commit_sha,exit_code,output,started_at,finished_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [replay.rows[0].id, item.name, item.result, request.test_command, item.sha, item.exitCode, item.output, item.started, item.finished]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
}
