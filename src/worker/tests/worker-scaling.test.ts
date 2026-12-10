import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { desiredWorkers, scaleWorkerPool } from '../runtime/worker-scaling.ts';
import { fakePool } from './test-support.ts';

test('pool scales up for queued and active jobs, and shrinks only when all work is idle', () => {
  assert.equal(desiredWorkers(1, 4, 0, 4), 4);
  assert.equal(desiredWorkers(1, 9, 0, 4), 4);
  assert.equal(desiredWorkers(4, 1, 0, 4), 4);
  assert.equal(desiredWorkers(4, 0, 1, 4), 4);
  assert.equal(desiredWorkers(4, 0, 0, 4), 0);
  assert.equal(desiredWorkers(2, 4, 0, 4, false), 2);
  assert.equal(desiredWorkers(3, 0, 0, 4, false), 0);
  assert.equal(desiredWorkers(0, 0, 1, 4), 1);
  assert.equal(desiredWorkers(0, 2, 0, 4), 2);
});

test('one elected worker updates Cloud Run and releases the lock', async () => {
  const queries: string[] = [], requests: { url: string; init?: RequestInit }[] = [];
  const db = fakePool(sql => {
    queries.push(sql);
    if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ locked: true }] };
    if (sql.includes('SELECT count(*)')) return { rows: [{ jobs: '4', other_work: '0' }] };
    return {};
  });
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.includes('metadata.google.internal')) return Response.json({ access_token: 'test-token' });
    if (init?.method === 'PATCH') return Response.json({});
    return Response.json({ scaling: { scalingMode: 'MANUAL', manualInstanceCount: 1 } });
  };
  await scaleWorkerPool(db, 'projects/eniloop/locations/asia-south1/workerPools/worker', 4, request);
  assert.equal(requests.length, 3);
  assert.deepEqual(JSON.parse(String(requests[2].init?.body)), { scaling: { manualInstanceCount: 4 } });
  assert.equal(queries.at(-1), 'ROLLBACK');
});

test('worker skips scaling when another instance holds the lock', async () => {
  const db = fakePool(() => ({ rows: [{ locked: false }] }));
  await scaleWorkerPool(db, 'projects/eniloop/locations/asia-south1/workerPools/worker', 4, async () => { throw new Error('Unexpected request'); });
});

test('scaler starts a pool at zero for pending work', async () => {
  const db = fakePool(sql => sql.includes('pg_try_advisory_xact_lock')
    ? { rows: [{ locked: true }] }
    : { rows: [{ jobs: '0', other_work: '1' }] });
  let target: number | undefined;
  const request: typeof fetch = async (input, init) => {
    if (String(input).includes('metadata.google.internal')) return Response.json({ access_token: 'test-token' });
    if (init?.method === 'PATCH') { target = JSON.parse(String(init.body)).scaling.manualInstanceCount; return Response.json({}); }
    return Response.json({ scaling: { scalingMode: 'MANUAL' } });
  };
  await scaleWorkerPool(db, 'projects/eniloop/locations/asia-south1/workerPools/worker', 4, request);
  assert.equal(target, 1);
});

const resource = 'projects/eniloop/locations/asia-south1/workerPools/worker';
// A fake Cloud Run: the pool starts at 4 instances and reports `reconciling` for the first `slow` lookups after a resize.
function shrinkFixture(options: { busyAfterLock?: boolean; lockHeld?: boolean; slow?: number } = {}) {
  const queries: string[] = [], calls: string[] = [];
  let generation = 5, count = 4, slow = 0, counts = 0;
  const db = fakePool(sql => {
    queries.push(sql);
    if (sql.includes('pg_try_advisory_xact_lock')) {
      const drain = queries.filter(item => item.includes('pg_try_advisory_xact_lock')).length === 2;
      return { rows: [{ locked: drain ? !options.lockHeld : true }] };
    }
    if (sql.includes('SELECT count(*)')) return { rows: [{ jobs: String(++counts === 2 && options.busyAfterLock ? 1 : 0), other_work: '0' }] };
    return {};
  });
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('metadata.google.internal')) return Response.json({ access_token: 'test-token' });
    if (init?.method === 'PATCH') { calls.push('PATCH'); generation++; count = JSON.parse(String(init.body)).scaling.manualInstanceCount; slow = options.slow ?? 0; return Response.json({}); }
    calls.push('GET');
    const reconciling = slow-- > 0;
    return Response.json({ generation: String(generation), observedGeneration: String(reconciling ? generation - 1 : generation), reconciling, terminalCondition: { state: 'CONDITION_SUCCEEDED' }, scaling: { scalingMode: 'MANUAL', manualInstanceCount: count } });
  };
  const sleeps: number[] = [];
  const run = (more: Parameters<typeof scaleWorkerPool>[4] = {}) => scaleWorkerPool(db, resource, 4, request, { sleep: async ms => { sleeps.push(ms); }, ...more });
  return { run, queries, calls, sleeps };
}

test('scale-down holds the drain lock until Cloud Run has finished resizing', async () => {
  const fixture = shrinkFixture({ slow: 2 });
  await fixture.run();
  assert.deepEqual(fixture.calls, ['GET', 'PATCH', 'GET', 'GET', 'GET']);
  assert.equal(fixture.sleeps.length, 2);
  assert.equal(fixture.queries.filter(sql => sql === 'SELECT 1').length, 2);
  assert.equal(fixture.queries.at(-1), 'ROLLBACK');
});

test('scale-down does nothing when work arrives before the drain lock or another scaler holds it', async () => {
  const busy = shrinkFixture({ busyAfterLock: true });
  await busy.run();
  assert.deepEqual(busy.calls, ['GET']);
  const held = shrinkFixture({ lockHeld: true });
  await held.run();
  assert.deepEqual(held.calls, ['GET']);
});

test('scale-down gives up after the timeout and still releases the lock', async () => {
  const stuck = shrinkFixture({ slow: 1000 });
  await assert.rejects(stuck.run({ drainTimeoutMs: 0 }), /did not finish resizing/);
  assert.equal(stuck.queries.at(-1), 'ROLLBACK');
});

test('a worker that cannot run coding jobs does not add capacity', async () => {
  const queries: string[] = [];
  const db = fakePool(sql => {
    queries.push(sql);
    if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ locked: true }] };
    return { rows: [{ jobs: '4', other_work: '0' }] };
  });
  const calls: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('metadata.google.internal')) return Response.json({ access_token: 'test-token' });
    calls.push(init?.method ?? 'GET');
    return Response.json({ scaling: { scalingMode: 'MANUAL', manualInstanceCount: 1 } });
  };
  await scaleWorkerPool(db, resource, 4, request, { grow: false });
  assert.deepEqual(calls, ['GET']);
});
