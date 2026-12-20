import { threadTextLimit } from '../worker/limits.ts';
import type { Mode } from './modes.ts';
import type { RemoteCommand } from './remote-commands.ts';
import type { RemoteParent } from './remote.ts';

export function remoteParentActive(parentId: string | undefined, state: RemoteParent | undefined) {
  return !!parentId?.startsWith('web:') && !!state && state.parent_id === parentId.slice(4) && ['queued', 'inspecting', 'awaiting_approval'].includes(state.status);
}

/** Cross-machine children never exceed supervised mode and fail closed without parent state. */
export function remoteChildMode(mode: Mode, parentId: string, state: RemoteParent | undefined): Mode {
  if (!remoteParentActive(parentId, state) || state?.mode === 'plan' || mode === 'plan') return 'plan';
  return 'supervised';
}

export function validRemoteDelegation(command: RemoteCommand, state: RemoteParent | undefined) {
  return command.type === 'delegate' && typeof command.session === 'string' && /^[a-f0-9]{8}$/.test(command.session)
    && typeof command.parentRunId === 'string' && /^[1-9]\d{0,17}$/.test(command.parentRunId)
    && state?.session_id === command.session && remoteParentActive(`web:${command.parentRunId}`, state)
    && typeof command.text === 'string' && !!command.text.trim() && command.text.length <= threadTextLimit() && !command.text.trim().startsWith('/');
}

export function updateRemoteParents(sessions: { id: string; parentId?: string; busy: boolean; controller?: AbortController }[], parents: RemoteParent[]) {
  const states = new Map(parents.map(item => [item.session_id, item]));
  for (const session of sessions) if (session.busy && session.parentId?.startsWith('web:') && !remoteParentActive(session.parentId, states.get(session.id))) session.controller?.abort();
  return states;
}
