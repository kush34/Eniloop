import { handleCallback } from '@vercel/queue';
import pg from 'pg';
import { continueQueuedRun } from '../../../../worker/runtime/worker.ts';

export const maxDuration = 300;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

const handleMessage = handleCallback<{ runId: string }>(async message => {
  if (process.env.WORKER_MODE === 'external') return;
  if (typeof message?.runId !== 'string' || !/^[1-9]\d{0,17}$/.test(message.runId)) return;
  if (await continueQueuedRun(pool, message.runId)) throw new Error('Run is waiting for its next worker.');
}, { retry: () => ({ afterSeconds: 15 }) });

export function POST(request: Request) {
  return handleMessage(request);
}
