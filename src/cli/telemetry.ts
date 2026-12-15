import { telemetryEvent } from '../lib/telemetry.ts';
import { signedIn } from './auth.ts';
import { appUrl } from './model-client.ts';
import { cliVersion } from './update.ts';

// Expected user errors are not bugs; reporting them would bury real failures.
const expected = /^(Usage:|Unknown command:|Not signed in)/;

/**
 * Best-effort crash report to the app the user signed in to. Never throws and never
 * changes the CLI's exit code. Set ENILOOP_TELEMETRY=0 to opt out.
 */
export async function reportCliError(error: unknown, source: string) {
  if (process.env.ENILOOP_TELEMETRY === '0' || !signedIn()) return;
  const message = error instanceof Error ? error.message : String(error);
  if (expected.test(message)) return;
  const event = telemetryEvent({
    kind: 'cli-error',
    message,
    stack: error instanceof Error ? error.stack : undefined,
    route: `cli:${source}`,
    source: `eniloop ${cliVersion ?? 'dev'} ${process.version} ${process.platform}`,
    userAgent: `eniloop-cli/${cliVersion ?? 'dev'} (${process.platform}-${process.arch})`,
  });
  if (!event) return;
  try {
    await fetch(`${appUrl()}/api/telemetry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* Telemetry must never break the CLI. */ }
}

/** Keeps Node's crash behaviour for the paths `main` does not catch: print, report, exit 1. */
export function watchCliCrashes() {
  const crash = (error: unknown, source: string) => {
    console.error(error instanceof Error ? error.message : String(error));
    void reportCliError(error, source).finally(() => process.exit(1));
  };
  process.on('uncaughtException', error => crash(error, 'uncaught-exception'));
  process.on('unhandledRejection', reason => crash(reason, 'unhandled-rejection'));
}
