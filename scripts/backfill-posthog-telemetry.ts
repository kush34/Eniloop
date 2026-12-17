import nextEnv from '@next/env';
import pg from 'pg';
import { forwardTelemetry, telemetryPostHogClient } from '../src/lib/posthog-telemetry.ts';
import { telemetryEvent } from '../src/lib/telemetry.ts';

nextEnv.loadEnvConfig(process.cwd());
const database = process.env.DATABASE_URL;
const client = telemetryPostHogClient();
if (!database || !client) throw new Error('DATABASE_URL and POSTHOG_PROJECT_TOKEN are required.');
const pool = new pg.Pool({ connectionString: database, max: 1 });
let last = '0', attempted = 0, captureFailed = false;
client.on('error', () => { captureFailed = true; });
try {
  for (;;) {
    const result = await pool.query('SELECT id::text, kind, message, stack, route, source, digest, created_at FROM telemetry_events WHERE id > $1 ORDER BY id LIMIT 100', [last]);
    if (!result.rows.length) break;
    for (const row of result.rows) {
      const event = telemetryEvent(row);
      if (!event) throw new Error(`Invalid telemetry record ${row.id}.`);
      await forwardTelemetry({ ...event, id: row.id, createdAt: row.created_at }, client);
      if (captureFailed) throw new Error(`PostHog did not accept a telemetry record. Stopped after ${attempted} submissions.`);
      last = row.id; attempted++;
    }
  }
  console.log(`Submitted ${attempted} stored telemetry records. Verify them in PostHog Error tracking.`);
} finally {
  await client.shutdown(3000);
  await pool.end();
}
