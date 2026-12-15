import { BoxRenderable, SelectRenderable, SelectRenderableEvents, TextRenderable, type CliRenderer } from '@opentui/core';

export type SessionOption = { id: string; title: string; busy: boolean; activity: string; displayId?: string; parentId?: string };

export function createSessionSelector(renderer: CliRenderer, sessions: SessionOption[], currentId: string, select: (id: string) => void) {
  const height = Math.max(1, Math.min(sessions.length, 7, renderer.height - 6));
  const panel = new BoxRenderable(renderer, { width: '100%', height: height + 1, flexDirection: 'column', flexShrink: 0 });
  panel.add(new TextRenderable(renderer, { width: '100%', height: 1, content: 'Choose a session · ↑/↓ select · Enter open · Esc cancel' }));
  const menu = new SelectRenderable(renderer, {
    width: '100%', height,
    options: sessions.map(session => ({ name: `${session.busy ? '●' : '○'} ${session.title} · ${session.displayId ?? session.id}${session.parentId ? ` · parent ${session.parentId}` : ''}${session.id === currentId ? ' (current)' : ''} · ${session.activity}`, description: '', value: session.id })),
    selectedIndex: Math.max(0, sessions.findIndex(session => session.id === currentId)), showDescription: false,
    selectedBackgroundColor: '#314155', selectedTextColor: '#ffffff',
  });
  menu.on(SelectRenderableEvents.ITEM_SELECTED, (index: number) => {
    const session = sessions[index];
    if (session) select(session.id);
  });
  panel.add(menu);
  return { panel, menu };
}
