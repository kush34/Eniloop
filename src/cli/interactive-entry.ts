import { claimFolder } from './folder-lock.ts';
import { interactiveSession } from './interactive.ts';
import { createModelClient, modelSource } from './model-client.ts';
import { watchCliCrashes } from './telemetry.ts';
import { RESTART_FOR_UPDATE } from './update.ts';

watchCliCrashes();
const model = process.argv[2];
if (!model) throw new Error('No model was selected.');
const headless = process.argv.includes('--headless');
let release = claimFolder(headless ? 'background' : 'terminal');
if (!release && !headless) {
  console.error('Background control is using this folder, so you can chat with it from the web. To use it here, run eniloop serve off first.');
  process.exit(1);
}
if (!release) console.log(`Eniloop is open in ${process.cwd()}. Background control starts after you close it.`);
while (!release) {
  await new Promise(resolve => setTimeout(resolve, 5000));
  release = claimFolder('background');
}
process.on('exit', release);
const client = createModelClient(modelSource());
const restart = await interactiveSession(client, model, { headless });
// The interactive UI owns this process. Pending model requests cannot be aborted,
// so leave only after terminal cleanup and cancellation of active commands.
process.exit(restart ? RESTART_FOR_UPDATE : process.exitCode ?? 0);
