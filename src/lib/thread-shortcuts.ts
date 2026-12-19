import type { ThreadSummary } from './threads';

type Fold = 'working' | 'snoozed' | 'settled';
export function shortcutThreads<T extends Pick<ThreadSummary, 'group'>>(threads: T[], folds: Record<Fold, boolean>, searching: boolean, hidden: boolean): T[] {
  if (hidden) return [];
  return [...threads.filter(thread => thread.group === 'attention'), ...(['working', 'snoozed', 'settled'] as const).flatMap(group => searching || folds[group] ? threads.filter(thread => thread.group === group) : [])].slice(0, 9);
}
export function threadShortcutIndex(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat' | 'isComposing'>): number | null {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.repeat || event.isComposing || !/^[1-9]$/.test(event.key)) return null;
  return Number(event.key) - 1;
}
