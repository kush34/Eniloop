import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi, LiveEvent, Mode, Result, SessionView, Snapshot } from '../shared/types.ts';

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<Result<T>>;

function subscribe<T>(channel: string, listener: (payload: T) => void) {
  const wrapped = (_event: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => { ipcRenderer.removeListener(channel, wrapped); };
}

const api: DesktopApi = {
  snapshot: () => invoke('host:snapshot'),
  newSession: () => invoke('host:new-session'),
  selectSession: id => invoke('host:select-session', id),
  send: (sessionId, text) => invoke('host:send', sessionId, text),
  answerPrompt: (sessionId, answer) => invoke('host:answer-prompt', sessionId, answer),
  cancel: sessionId => invoke('host:cancel', sessionId),
  setMode: (sessionId, mode: Mode) => invoke('host:set-mode', sessionId, mode),
  setModel: (sessionId, modelId) => invoke('host:set-model', sessionId, modelId),
  login: () => invoke('host:login'),
  logout: () => invoke('host:logout'),
  retry: () => invoke('host:retry'),
  chooseFolder: () => invoke('host:choose-folder'),
  openExternal: url => invoke('host:open-external', url),
  onSnapshot: listener => subscribe<Snapshot>('host:snapshot', listener),
  onSession: listener => subscribe<SessionView>('host:session', listener),
  onLive: listener => subscribe<LiveEvent>('host:live', listener),
};

contextBridge.exposeInMainWorld('eniloop', api);
