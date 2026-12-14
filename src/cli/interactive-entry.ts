import { SIEClient } from '@superlinked/sie-sdk';
import { interactiveSession } from './interactive.ts';
import { playLaunchAnimation } from './launch-animation.ts';

const model = process.argv[2];
const base = process.env.SIE_BASE_URL?.trim();
if (!base || !model) throw new Error('SIE_BASE_URL and SIE_CODE_MODEL are required.');
const client = new SIEClient(base, { apiKey: process.env.SIE_API_KEY, timeoutMs: 60000, waitForCapacity: false });
if (await playLaunchAnimation()) {
  await interactiveSession(client, model);
  // The interactive UI owns this process. Pending SDK requests cannot be aborted,
  // so leave only after terminal cleanup and cancellation of active commands.
  process.exit(0);
} else process.exitCode = 130;
