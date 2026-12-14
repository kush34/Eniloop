import type { Pool } from './shared.ts';

export type AgentMode = 'auto' | 'plan' | 'supervised';
type Lease = { id: number | string; run_id: number | string; lease_token: string };

export async function agentMode(pool: Pool, runId: number | string): Promise<AgentMode> {
  const result = await pool.query<{ mode: AgentMode }>('SELECT mode FROM agent_run_controls WHERE run_id=$1', [runId]);
  return result.rows[0]?.mode ?? 'auto';
}

/** Fence decisions to the current job lease and the exact command being approved. */
export async function commandDecision(pool: Pool, job: Lease, callId: string, command: string): Promise<'run' | 'skip' | 'pause'> {
  if (!callId || callId.length > 200 || !command.trim() || command.length > 16000) throw new Error('Sandbox command is too long or invalid.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{ mode: AgentMode; pending_call_id: string | null; pending_command: string | null; decision: string | null }>(`SELECT c.mode,c.pending_call_id,c.pending_command,c.decision FROM agent_run_controls c
      JOIN jobs j ON j.run_id=c.run_id WHERE c.run_id=$1 AND j.id=$2 AND j.lease_token=$3 AND j.lease_until > now() AND j.finished_at IS NULL FOR UPDATE OF c`, [job.run_id, job.id, job.lease_token]);
    if (!result.rowCount) throw new Error('Job lease or agent controls are unavailable.');
    const state = result.rows[0];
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
