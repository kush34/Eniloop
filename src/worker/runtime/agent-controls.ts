import { limit } from '../limits.ts';
import type { Db, IssueSnapshot, Pool } from './shared.ts';

export type AgentMode = 'auto' | 'plan' | 'supervised';
type Lease = { id: number | string; run_id: number | string; lease_token: string; issue_snapshot?: IssueSnapshot };

async function cappedMode(db: Db, mode: AgentMode, issue?: IssueSnapshot): Promise<AgentMode> {
  if (!issue?._eniloo_parent_run) return mode;
  const result = await db.query<{ status: string; mode: AgentMode | null }>(`SELECT r.status,c.mode FROM runs r LEFT JOIN agent_run_controls c ON c.run_id=r.id WHERE r.id=$1`, [issue._eniloo_parent_run]);
  if (!result.rowCount || ['stopped', 'failed'].includes(result.rows[0].status)) return 'plan';
  const values = [mode, issue._eniloo_parent_ceiling ?? 'plan', result.rows[0].mode ?? 'auto'];
  return values.includes('plan') ? 'plan' : values.includes('supervised') ? 'supervised' : 'auto';
}

export async function agentMode(pool: Pool, runId: number | string, issue?: IssueSnapshot): Promise<AgentMode> {
  const result = await pool.query<{ mode: AgentMode }>('SELECT mode FROM agent_run_controls WHERE run_id=$1', [runId]);
  return cappedMode(pool, result.rows[0]?.mode ?? 'auto', issue);
}

/** Fence decisions to the current job lease and the exact command being approved. */
export async function commandDecision(pool: Pool, job: Lease, callId: string, command: string): Promise<'run' | 'skip' | 'pause'> {
  if (!callId || callId.length > limit('ENILOO_CALL_ID_MAX_CHARS', 200) || !command.trim()) throw new Error('Sandbox command or call ID is invalid.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{ mode: AgentMode; pending_call_id: string | null; pending_command: string | null; decision: string | null }>(`SELECT c.mode,c.pending_call_id,c.pending_command,c.decision FROM agent_run_controls c
      JOIN jobs j ON j.run_id=c.run_id WHERE c.run_id=$1 AND j.id=$2 AND j.lease_token=$3 AND j.lease_until > now() AND j.finished_at IS NULL FOR UPDATE OF c`, [job.run_id, job.id, job.lease_token]);
    if (!result.rowCount) throw new Error('Job lease or agent controls are unavailable.');
    const state = result.rows[0];
    state.mode = await cappedMode(client, state.mode, job.issue_snapshot);
    let decision: 'run' | 'skip' | 'pause';
    if (state.pending_call_id) {
      if (state.pending_call_id !== callId || state.pending_command !== command) throw new Error('Pending command does not match the agent checkpoint.');
      if (!state.decision) decision = 'pause';
      else {
        decision = state.decision === 'approve' && state.mode !== 'plan' ? 'run' : 'skip';
        await client.query('UPDATE agent_run_controls SET pending_call_id=NULL,pending_command=NULL,decision=NULL WHERE run_id=$1', [job.run_id]);
      }
    } else if (state.mode === 'plan') decision = 'skip';
    else if (state.mode === 'supervised') {
      await client.query('UPDATE agent_run_controls SET pending_call_id=$2,pending_command=$3,decision=NULL WHERE run_id=$1', [job.run_id, callId, command]);
      decision = 'pause';
    } else decision = 'run';
    await client.query('COMMIT');
    return decision;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
