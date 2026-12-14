export type Mode = 'supervised' | 'auto' | 'plan';
export const modes: Mode[] = ['supervised', 'auto', 'plan'];
export function nextMode(mode: Mode): Mode { return modes[(modes.indexOf(mode) + 1) % modes.length]; }
