import pg from 'pg';
import { scaleWorkerPool } from './worker-scaling.ts';

const { DATABASE_URL, ENILOO_WORKER_POOL_RESOURCE } = process.env;
if (!DATABASE_URL || !ENILOO_WORKER_POOL_RESOURCE) throw new Error('DATABASE_URL and ENILOO_WORKER_POOL_RESOURCE are required.');
const pool = new pg.Pool({ connectionString: DATABASE_URL });
try {
  await scaleWorkerPool(pool, ENILOO_WORKER_POOL_RESOURCE, Number(process.env.WORKER_MAX_INSTANCES || '4'));
} finally {
  await pool.end();
}
