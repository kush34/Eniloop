import { interactiveSession } from './interactive.ts';
import { playLaunchAnimation } from './launch-animation.ts';
import { createModelClient, modelSource } from './model-client.ts';
import { watchCliCrashes } from './telemetry.ts';
import { RESTART_FOR_UPDATE } from './update.ts';

watchCliCrashes();
const model = process.argv[2];
if (!model) throw new Error('No model was selected.');
const client = createModelClient(modelSource());
if (process.env.ENILOOP_RESUME || await playLaunchAnimation()) {
  const restart = await interactiveSession(client, model);
  // The interactive UI owns this process. Pending model requests cannot be aborted,
  // so leave only after terminal cleanup and cancellation of active commands.
  process.exit(restart ? RESTART_FOR_UPDATE : 0);
} else process.exitCode = 130;
