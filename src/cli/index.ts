#!/usr/bin/env node
import nextEnv from '@next/env';
import { createInterface } from 'node:readline/promises';
import { runLocalAgent } from './agent.ts';
import { remoteCommand } from './remote.ts';
import { ensurePresence, installBackground, installPresence, machineId, runPresence, uninstallBackground, uninstallPresence } from './presence.ts';
import { homedir } from 'node:os';
import { parse } from 'node:path';
import { startThreadsMcp } from './threads-mcp.ts';
import { loadSettings, saveSettings, validRemoteUrl } from './settings.ts';
import { modes, type Mode } from './modes.ts';
import { modelContextLength, topModels } from './models.ts';
import { signInRefused, login, logout, signedIn, status } from './auth.ts';
import { appClientId, appUrl, createModelClient, DEFAULT_APP_URL, modelSource } from './model-client.ts';
import { assertCanUpdate, availableUpdate, cliVersion, installLatest, RESTART_FOR_UPDATE, shellEnv } from './update.ts';
import { reportCliError, watchCliCrashes } from './telemetry.ts';
import { spawn } from 'node:child_process';
import { findBun } from './bun-runtime.ts';
import { fileURLToPath } from 'node:url';

const help = `Eniloop CLI

Usage:
  eniloop                    Start an interactive session
  eniloop presence install  Enable background machine presence
  eniloop serve on           Control this folder from the web with no terminal open
  eniloop serve off          Stop background control
  eniloop serve              Run background control here until you stop it
  eniloop remote <command>   Control online CLI instances
  eniloop threads-mcp        Serve Threads MCP over standard input/output
  eniloop update             Install the latest version
  eniloop --version          Show the installed version
  eniloop login [app-url]    Sign in with GitHub to your Eniloop web app
  eniloop status             Show the signed-in GitHub account
  eniloop logout             Remove local sign-in credentials
  eniloop settings           Show saved CLI defaults
  eniloop settings set <mode|model|remote-url|auto-collapse> <value>  Save a default
  eniloop settings reset     Clear saved defaults
  eniloop models             List available models
  eniloop ask <prompt>       Ask a model
  eniloop agent [--mode auto|plan|supervised] <task>
                             Run a local coding agent (initial default: supervised)
  eniloop --help             Show this help

Signed in, the CLI uses your web app's models and needs no other setup.

Environment (optional):
  ENILOOP_URL                Web app origin when none is saved (default: ${DEFAULT_APP_URL})
  SIE_BASE_URL               Connect to a SIE server directly, without the web app
  SIE_CODE_MODEL             Default model
  SIE_API_KEY                SIE API key for a direct connection
  ENILOOP_TELEMETRY=0        Do not send crash reports to your Eniloop app
`;

const exitCode = (child: ReturnType<typeof spawn>) => new Promise<number>((resolve, reject) => { child.on('error', reject); child.on('exit', code => resolve(code ?? 1)); });

/** The UI has closed: install, then start again. A failed install restarts the current version and reports why. */
async function updateAndRestart() {
  process.stdout.write('Updating Eniloop…\n');
  let failure = '';
  try { await installLatest(); }
  catch (error) { failure = `${error instanceof Error ? error.message : 'Update failed.'} Run eniloop update to see why.`; }
  // A fresh launcher, so the new files are the ones that run.
  return exitCode(spawn(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...shellEnv, ENILOOP_RESUME: '1', ENILOOP_UPDATE_ERROR: failure } }));
}

async function main(args: string[]) {
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h') {
    process.stdout.write(help);
    return;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${cliVersion ?? 'dev (source checkout)'}\n`);
    return;
  }
  if (command === 'update') {
    if (rest.length) throw new Error('Usage: eniloop update');
    await assertCanUpdate();
    const latest = await availableUpdate();
    if (!latest) { process.stdout.write(`Eniloop ${cliVersion} is up to date.\n`); return; }
    await installLatest();
    process.stdout.write(`Updated Eniloop to ${latest}. Running sessions use it after they restart; /update does that from inside one.\n`);
    return;
  }
  if (command && ['login', 'logout', 'status'].includes(command)) {
    if (rest.length > (command === 'login' ? 1 : 0)) throw new Error(command === 'login' ? 'Usage: eniloop login [app-url]' : `Usage: eniloop ${command}`);
    nextEnv.loadEnvConfig(process.cwd(), true);
    if (command === 'login') {
      const given = rest[0]?.replace(/\/+$/, '');
      const url = given ?? appUrl();
      if (!validRemoteUrl(url)) throw new Error('Use an HTTPS origin, such as https://eniloop.example.com, or a localhost HTTP origin.');
      const clientId = await appClientId(url);
      if (!clientId) throw new Error(`Could not sign in through ${url}. The app is unreachable or does not support CLI sign-in yet.`);
      await login(clientId, url, await machineId());
      saveSettings({ ...loadSettings(), remoteUrl: url });
      try { await installPresence(fileURLToPath(import.meta.url)); process.stdout.write('Background machine presence enabled.\n'); }
      catch { process.stderr.write('Could not start background presence. Run eniloop presence install to retry.\n'); }
    }
    else if (command === 'logout') { await uninstallBackground(); await uninstallPresence(); await logout(); }
    else {
      const url = appUrl();
      if (!validRemoteUrl(url)) throw new Error('The app URL must be an HTTPS origin or localhost HTTP origin.');
      await status(url);
    }
    return;
  }
  if (command === 'presence') {
    if (rest.length !== 1 || !['install', 'run'].includes(rest[0])) throw new Error('Usage: eniloop presence install');
    if (rest[0] === 'install') { await installPresence(fileURLToPath(import.meta.url)); process.stdout.write('Background machine presence enabled.\n'); }
    else await runPresence();
    return;
  }
  if (command === 'serve') {
    if (rest.length > 1 || (rest.length && !['on', 'off'].includes(rest[0]))) throw new Error('Usage: eniloop serve [on|off]');
    if (rest[0] === 'off') { await uninstallBackground(); process.stdout.write('Background control is off.\n'); return; }
    if (!signedIn()) throw new Error('Run eniloop login first, then try again.');
    // Threads started from the web can run commands here, so it has to be a folder you chose.
    const folder = process.cwd();
    if (folder === homedir() || folder === parse(folder).root) throw new Error('Open a project folder first, then run this again.');
    if (rest[0] === 'on') {
      await installBackground(fileURLToPath(import.meta.url), folder);
      process.stdout.write(`Background control is on for ${folder}.\nIf Eniloop is open there, it takes over once you close it. Turn it off with eniloop serve off.\n`);
      return;
    }
  }
  if (command === 'remote') {
    nextEnv.loadEnvConfig(process.cwd(), true);
    await remoteCommand(rest); return;
  }
  if (command === 'threads-mcp') {
    if (rest.length) throw new Error('Usage: eniloop threads-mcp');
    nextEnv.loadEnvConfig(process.cwd(), true);
    startThreadsMcp(); return;
  }
  if (command === 'settings') {
    if (!rest.length) { const saved = loadSettings(); process.stdout.write(`${JSON.stringify({ ...saved, autoCollapse: saved.autoCollapse ?? true }, null, 2)}\n`); return; }
    if (rest.length === 1 && rest[0] === 'reset') { saveSettings({}); process.stdout.write('CLI defaults cleared.\n'); return; }
    if (rest.length === 3 && rest[0] === 'set') {
      const [, key, value] = rest;
      if (key === 'mode' && modes.includes(value as Mode)) saveSettings({ ...loadSettings(), mode: value as Mode });
      else if (key === 'model' && value.trim()) saveSettings({ ...loadSettings(), model: value.trim() });
      else if (key === 'remote-url' && validRemoteUrl(value)) saveSettings({ ...loadSettings(), remoteUrl: value });
      else if (key === 'auto-collapse' && ['on', 'off'].includes(value)) saveSettings({ ...loadSettings(), autoCollapse: value === 'on' });
      else throw new Error('Use settings set mode <supervised|auto|plan>, settings set model <model>, settings set remote-url <https-origin>, or settings set auto-collapse <on|off>.');
      process.stdout.write(`Saved ${key}: ${value}\n`); return;
    }
    throw new Error('Usage: eniloop settings [set <mode|model|remote-url|auto-collapse> <value>|reset]');
  }
  if (command && !['models', 'ask', 'agent', 'serve'].includes(command)) throw new Error(`Unknown command: ${command}. Run eniloop --help.`);
  if (command === 'models' && rest.length) throw new Error('Usage: eniloop models');
  const settings = loadSettings();
  let mode = settings.mode ?? 'supervised';
  if (command === 'agent' && rest[0] === '--mode') {
    const selectedMode = rest[1];
    rest.splice(0, 2);
    if (!modes.includes(selectedMode as Mode)) throw new Error('Use --mode auto, plan, or supervised.');
    mode = selectedMode as Mode;
  }
  const prompt = rest.join(' ').trim();
  if (command === 'agent' && !prompt) throw new Error('Usage: eniloop agent [--mode auto|plan|supervised] <task>');
  if (command === 'ask' && !prompt) throw new Error('Usage: eniloop ask <prompt>');
  nextEnv.loadEnvConfig(process.cwd(), true);
  const source = modelSource();
  const client = createModelClient(source);
  if (command === 'models') {
    for (const item of topModels(await client.listModels())) process.stdout.write(`${item.name}\n`);
    return;
  }
  // Through the web app, a project .env does not pick the model: the app may not serve it.
  const model = settings.model ?? ((source.kind === 'app' ? shellEnv : process.env).SIE_CODE_MODEL?.trim() || await client.defaultModel?.());
  if (!model) throw new Error(source.kind === 'app'
    ? 'Your Eniloop app has no model that can run this right now. Try again shortly, or pick one with eniloop settings set model <model>.'
    : 'Set SIE_CODE_MODEL to a generation model or save one with eniloop settings set model <model>.');
  if (!command || command === 'serve') {
    if (!command && signedIn()) {
      try { await ensurePresence(fileURLToPath(import.meta.url)); }
      catch { process.stderr.write('Background presence is unavailable. Run eniloop presence install to retry.\n'); }
    }
    const bun = findBun();
    const child = spawn(bun, [...(process.env.ENILOOP_CLI_WATCH === '1' ? ['--watch'] : []), fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './interactive-entry.ts' : './interactive-entry.js', import.meta.url)), model, ...(command === 'serve' ? ['--headless'] : [])], { stdio: 'inherit', env: { ...process.env, ENILOOP_SHELL_ENV: JSON.stringify(shellEnv) } });
    // A service manager stops the launcher; pass that on so the session can disconnect cleanly.
    if (command === 'serve') for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => child.kill(signal));
    let code = await exitCode(child);
    if (code === RESTART_FOR_UPDATE) code = await updateAndRestart();
    if (code) process.exitCode = code;
    return;
  }
  if (command === 'agent') {
    const promptUser = async (question: string, kind?: 'text' | 'confirm') => {
      if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error('Interactive input is unavailable.');
      const reader = createInterface({ input: process.stdin, output: process.stderr });
      try { const answer = await reader.question(`${question}${kind === 'confirm' ? ' [Y/n]' : ''}\n> `); return kind === 'confirm' && !answer.trim() ? 'yes' : answer; }
      finally { reader.close(); }
    };
    // Optional metadata: without it the agent uses the smallest context budget.
    const modelInfo = client.listModels().catch(() => []);
    const answer = await runLocalAgent({ client, model, getContextLength: async id => modelContextLength(await modelInfo, id), prompt, mode, promptUser, onCommand: command => { process.stderr.write(`$ ${command}\n`); } });
    process.stdout.write(`${answer}\n`);
    return;
  }
  const reply = await client.chatCompletions({ model, messages: [{ role: 'user', content: prompt }] });
  const answer = reply.choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer) throw new Error('The model returned an empty response.');
  process.stdout.write(`${answer}\n`);
}

// main() reports its own failures; this covers crashes outside it, such as a failed spawn.
watchCliCrashes();
main(process.argv.slice(2)).catch(async error => {
  const message = error instanceof Error ? error.message : 'CLI failed.';
  console.error(process.env.ENILOOP_CLI_WATCH === '1' ? message.replaceAll('eniloop login', 'npm run cli -- login') : message);
  // For the background service, exit 0 means stay stopped: a refused sign-in will not fix itself.
  process.exitCode = process.argv[2] === 'serve' && signInRefused(error) ? 0 : 1;
  await reportCliError(error, 'main');
});
