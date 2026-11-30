import { spawn } from 'node:child_process';
import nextEnv from '@next/env';
import { checkModels } from '../milestone/check-models.mjs';

const mode = process.argv[2];
if (!['dev', 'start'].includes(mode)) throw new Error('Expected dev or start.');
nextEnv.loadEnvConfig(process.cwd(), mode === 'dev');
try { await checkModels(); } catch (error) { console.error(`Startup failed: ${error.message}`); process.exit(1); }

const processes = [
  spawn(process.execPath, ['node_modules/next/dist/bin/next', mode], { stdio: 'inherit' }),
  spawn(process.execPath, ['milestone/worker.mjs'], { stdio: 'inherit' })
];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of processes) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of processes) {
  child.on('error', error => { console.error('Unable to start application process:', error.message); stop(1); });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`Application process exited (${signal || code}); stopping the other process.`);
      stop(code || 1);
    }
  });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
