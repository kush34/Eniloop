import pg from 'pg';
import { errorMessage } from './shared.ts';

/** Notified by the triggers in db/migrate-job-notify.sql when a coding job may have become claimable. */
export const JOB_CHANNEL = 'eniloop_jobs';

/**
 * Lets an idle job loop sleep until Postgres reports work. A notification is only a hint to claim again: if the
 * connection is down, the triggers are missing or a transaction-mode pooler drops LISTEN, wait() just times out.
 */
export function jobWaker(connectionString: string, retryMs = 5000) {
  let client: pg.Client | undefined, retry: ReturnType<typeof setTimeout> | undefined, wake: (() => void) | undefined;
  // Latched, so a notification that lands between an empty claim and wait() is not lost.
  let pending = false, closed = false, failing = false;
  const signal = () => { pending = true; wake?.(); };

  async function connect(): Promise<void> {
    const current = new pg.Client({ connectionString, keepAlive: true, connectionTimeoutMillis: 10000 });
    client = current;
    const drop = (error?: unknown) => {
      if (closed || client !== current) return;
      client = undefined;
      if (!failing) console.error(`Job notifications are unavailable, checking on a timer until they return: ${error ? errorMessage(error) : 'connection closed'}`);
      failing = true;
      void current.end().catch(() => {});
      retry = setTimeout(() => void connect(), retryMs);
    };
    // Without an 'error' listener a dropped connection would end the process.
    current.on('error', drop);
    current.on('end', () => drop());
    current.on('notification', signal);
    try {
      await current.connect();
      await current.query(`LISTEN ${JOB_CHANNEL}`);
      if (failing) console.log('Job notifications restored.');
      failing = false;
      signal(); // Jobs queued while nothing was listening sent no notification we could receive.
    } catch (error) { drop(error); }
  }
  void connect();

  return {
    /** Resolves on a notification, after ms, or once closed. */
    wait(ms: number): Promise<void> {
      return new Promise(resolve => {
        const done = () => { clearTimeout(timer); wake = undefined; pending = false; resolve(); };
        const timer = setTimeout(done, ms);
        wake = done;
        if (pending || closed) done();
      });
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      clearTimeout(retry);
      wake?.();
      await client?.end().catch(() => {});
    }
  };
}
