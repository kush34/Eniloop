import type { CliRenderer } from '@opentui/core';
import { createPicker } from './picker.ts';

export type SessionOption = { id: string; title: string; busy: boolean; activity: string; displayId?: string; parentId?: string };

export function createSessionSelector(renderer: CliRenderer, sessions: SessionOption[], currentId: string, select: (id: string) => void) {
  return createPicker(renderer, {
    title: 'Choose a session', subtitle: '● running · ○ idle', maxRows: 7,
    items: sessions.map(session => ({ label: `${session.busy ? '●' : '○'} ${session.title}`, description: `${session.displayId ?? session.id}${session.parentId ? ` · parent ${session.parentId}` : ''} · ${session.activity}`, current: session.id === currentId })),
    selected: sessions.findIndex(session => session.id === currentId),
    footer: '↑/↓ to navigate · enter to open · esc to cancel',
    onSelect: index => { const session = sessions[index]; if (session) select(session.id); },
  });
}
