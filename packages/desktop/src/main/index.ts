import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { AgentHost } from './host.ts';
import type { Mode, Result } from '../shared/types.ts';

let win: BrowserWindow | undefined;
let host: AgentHost | undefined;

function allowedExternal(raw: string) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
}

function send(channel: string, payload: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 940, minHeight: 600,
    show: false, backgroundColor: '#111112', title: 'Eniloop', autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => { win = undefined; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (allowedExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win?.webContents.getURL()) return;
    event.preventDefault();
    if (allowedExternal(url)) void shell.openExternal(url);
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

const text = (value: unknown, name: string) => {
  if (typeof value !== 'string') throw new Error(`Invalid ${name}.`);
  return value;
};

function requireHost() {
  if (!host) throw new Error('Eniloop is not ready yet.');
  return host;
}

function handle<T>(channel: string, fn: (...args: unknown[]) => T | Promise<T>) {
  ipcMain.handle(channel, async (_event, ...args): Promise<Result<T>> => {
    try { return { ok: true, value: await fn(...args) }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Something went wrong.' }; }
  });
}

function registerHandlers() {
  handle('host:snapshot', () => requireHost().snapshot());
  handle('host:new-session', () => requireHost().newSession());
  handle('host:select-session', id => requireHost().selectSession(text(id, 'session')));
  handle('host:send', (id, message) => requireHost().send(text(id, 'session'), text(message, 'message')));
  handle('host:answer-prompt', (id, answer) => requireHost().answerPrompt(text(id, 'session'), text(answer, 'answer')));
  handle('host:cancel', id => requireHost().cancel(text(id, 'session')));
  handle('host:set-mode', (id, mode) => requireHost().setMode(text(id, 'session'), text(mode, 'mode') as Mode));
  handle('host:set-model', (id, model) => requireHost().setModel(text(id, 'session'), text(model, 'model')));
  handle('host:login', () => requireHost().login());
  handle('host:logout', () => requireHost().logout());
  handle('host:retry', () => requireHost().retry());
  handle('host:choose-folder', async () => {
    const current = requireHost();
    if (current.hasRunningSessions()) throw new Error('Wait for running sessions to finish before switching folders.');
    if (!win) throw new Error('The window is not available.');
    const result = await dialog.showOpenDialog(win, { title: 'Choose a project folder', defaultPath: current.folder(), properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return false;
    await current.setFolder(result.filePaths[0]);
    return true;
  });
  handle('host:open-external', async address => {
    const url = text(address, 'address');
    if (!allowedExternal(url)) throw new Error('That link cannot be opened.');
    await shell.openExternal(url);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  void app.whenReady().then(async () => {
    host = new AgentHost({
      snapshot: snapshot => send('host:snapshot', snapshot),
      session: session => send('host:session', session),
      live: event => send('host:live', event),
    }, app.getPath('home'));
    registerHandlers();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
    await host.start();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { host?.dispose(); });
}
