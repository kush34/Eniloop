import { DRAIN_LOCK_ID, type DbClient, type Pool } from './shared.ts';

type Fetch = typeof fetch;
const LOCK_ID = 1162762572;
const POLL_MS = 5000;

type WorkerPool = { generation?: string; observedGeneration?: string; reconciling?: boolean; terminalCondition?: { state?: string }; scaling?: { scalingMode?: string; manualInstanceCount?: number } };
export type ScaleOptions = {
  /** False while this worker cannot start coding jobs (for example SIE is down): do not add idle capacity. */
  grow?: boolean;
  /** How long to hold claims while Cloud Run removes instances. */
  drainTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

// Keep the current capacity while work is active: Cloud Run chooses which
// instance to terminate, so shrinking a busy pool can interrupt a task.
export function desiredWorkers(current: number, jobs: number, otherWork: number, maximum: number, grow = true): number {
  if (jobs === 0 && otherWork === 0) return 1;
  return grow ? Math.max(current, Math.min(maximum, Math.max(1, jobs))) : current;
}

async function pendingWork(client: DbClient) {
  const work = await client.query<{ jobs: string; other_work: string }>(`SELECT
    (SELECT count(*) FROM jobs JOIN runs ON runs.id=jobs.run_id
     WHERE jobs.finished_at IS NULL AND (runs.status IN ('queued', 'inspecting') OR jobs.lease_until > now())) AS jobs,
    ((SELECT count(*) FROM github_deliveries WHERE completed_at IS NULL) +
     (SELECT count(*) FROM proposal_replay_requests WHERE completed_at IS NULL)) AS other_work`);
  return { jobs: Number(work.rows[0].jobs), otherWork: Number(work.rows[0].other_work) };
}

export async function scaleWorkerPool(pool: Pool, resource: string, maximum: number, request: Fetch = fetch, options: ScaleOptions = {}): Promise<void> {
  if (!/^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/workerPools\/[a-z][a-z0-9-]*$/.test(resource)) throw new Error('Invalid Cloud Run worker pool resource.');
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 100) throw new Error('WORKER_MAX_INSTANCES must be between 1 and 100.');
  const { grow = true, drainTimeoutMs = 300000, sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)) } = options;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Transaction-scoped locks also work through transaction-pooling proxies, and a crashed scaler releases them with its connection.
    const lock = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS locked', [LOCK_ID]);
    if (!lock.rows[0]?.locked) return;
    const work = await pendingWork(client);
    const tokenResponse = await request('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5000) });
    if (!tokenResponse.ok) throw new Error(`Metadata token request failed (${tokenResponse.status}).`);
    const token = (await tokenResponse.json() as { access_token?: unknown }).access_token;
    if (typeof token !== 'string' || !token) throw new Error('Metadata server returned no access token.');
    const url = `https://run.googleapis.com/v2/${resource}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const lookup = async () => {
      const response = await request(url, { headers, signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`Cloud Run worker pool lookup failed (${response.status}).`);
      return await response.json() as WorkerPool;
    };
    const before = await lookup();
    const current = before.scaling?.manualInstanceCount;
    if (before.scaling?.scalingMode !== 'MANUAL' || !Number.isSafeInteger(current) || !current || current < 1) throw new Error('Worker pool must use manual scaling with at least one instance.');
    const target = desiredWorkers(current, work.jobs, work.otherWork, maximum, grow);
    if (target === current) return;
    const resize = async () => {
      const updated = await request(`${url}?update_mask=scaling.manualInstanceCount`, { method: 'PATCH', headers, body: JSON.stringify({ scaling: { manualInstanceCount: target } }), signal: AbortSignal.timeout(10000) });
      if (!updated.ok) throw new Error(`Cloud Run worker pool scaling failed (${updated.status}).`);
      console.log(`Worker pool scaling from ${current} to ${target} instances.`);
    };
    if (target > current) return await resize();

    // Cloud Run picks which instance to stop, so no worker may claim work while it does. Taking the lock first
    // and counting afterwards means a claim that beat the lock is seen, and a later claim is refused.
    const drain = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS locked', [DRAIN_LOCK_ID]);
    if (!drain.rows[0]?.locked) return;
    const recount = await pendingWork(client);
    if (recount.jobs > 0 || recount.otherWork > 0) return;
    await resize();
    const started = Date.now();
    for (;;) {
      const state = await lookup();
      const settled = state.observedGeneration === state.generation && !state.reconciling && state.terminalCondition?.state === 'CONDITION_SUCCEEDED' && state.scaling?.manualInstanceCount === target;
      // A resize bumps the generation; without one, give Cloud Run a moment to start before trusting the settled state.
      if (settled && (state.generation !== before.generation || Date.now() - started >= 30000)) return;
      if (Date.now() - started >= drainTimeoutMs) throw new Error('Cloud Run did not finish resizing the worker pool; claims resume.');
      await sleep(POLL_MS);
      await client.query('SELECT 1'); // Keep the transaction, and the lock, from idling out.
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
