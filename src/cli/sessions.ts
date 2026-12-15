import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { ChatMessage } from '@superlinked/sie-sdk';
import type { Mode } from './modes.ts';
import type { ContextSummary } from './context.ts';

export type MessageTiming = { timestamp: number; durationMs?: number };
export type SavedSession = { id: string; title: string; history: ChatMessage[]; updatedAt: number; mode?: Mode; modelId?: string; parentId?: string; pendingMessages?: string[]; receivedMessageIds?: string[]; messageTimings?: Record<number, MessageTiming>; context?: ContextSummary };

export class SessionStore {
  private readonly path: string;
  constructor(cwd = process.cwd()) {
    const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
    const project = createHash('sha256').update(resolve(cwd)).digest('hex').slice(0, 24);
    this.path = join(config, 'eniloop', 'sessions', `${project}.json`);
  }
  load(): SavedSession[] {
    let content: string;
    try { content = readFileSync(this.path, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const data: unknown = JSON.parse(content);
    if (!Array.isArray(data) || !data.every(item => item && typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.history) && typeof item.updatedAt === 'number')) throw new Error('Invalid saved sessions file.');
    return data as SavedSession[];
  }
  save(sessions: SavedSession[]) {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${randomBytes(8).toString('hex')}`;
    writeFileSync(tmp, JSON.stringify(sessions), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, this.path);
  }
}
export const newSession = (): SavedSession => ({ id: randomBytes(4).toString('hex'), title: 'New session', history: [], updatedAt: Date.now() });
