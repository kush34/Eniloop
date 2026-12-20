export type AppShortcut = 'search' | 'new-project' | 'new-thread' | 'model' | 'undo-settlement';

export function appShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat' | 'isComposing'> & { getModifierState?: (key: string) => boolean }): AppShortcut | null {
  if (!event.ctrlKey || event.metaKey || event.repeat || event.isComposing || event.getModifierState?.('AltGraph')) return null;
  const key = event.key.toLowerCase();
  if (event.altKey) return key === 'n' ? (event.shiftKey ? 'new-thread' : 'new-project') : null;
  if (event.shiftKey) return key === 'm' ? 'model' : key === 'n' || key === 'o' ? 'new-thread' : null;
  if (key === 'k') return 'search';
  if (key === 'n' || key === 'o') return 'new-project';
  if (key === 'z') return 'undo-settlement';
  return null;
}
