import { spawn, spawnSync } from 'node:child_process';
import nextEnv from '@next/env';
import { checkModels } from '../src/worker/agent/check-models.ts';

const mode = process.argv[2];
if (!['dev', 'start'].includes(mode)) throw new Error('Expected dev or start.');
nextEnv.loadEnvConfig(process.cwd(), mode === 'dev');
if (mode === 'dev') {
  const database = spawnSync('docker', ['compose', '-f', 'docker/docker-compose.yml', '-f', 'docker/docker-compose.local.yml', 'up', '-d', '--wait', 'db'], { stdio: 'inherit' });
  if (database.error || database.status !== 0) {
    console.error('Unable to start the development database. Ensure Docker is running.', database.error?.message || '');
    process.exit(1);
  }
  const password = encodeURIComponent(process.env.POSTGRES_PASSWORD || 'eniloo');
  process.env.DATABASE_URL = `postgresql://eniloo:${password}@127.0.0.1:55432/eniloo`;
}
try { await checkModels(); } catch (error) { console.error(`Startup failed: ${error.message}`); process.exit(1); }

const processes = [
  spawn(process.execPath, ['node_modules/next/dist/bin/next', mode], { stdio: 'inherit' }),
  spawn(process.execPath, ['src/worker/runtime/worker.ts'], { stdio: 'inherit' })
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
