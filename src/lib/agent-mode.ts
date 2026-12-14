export type AgentMode = 'auto' | 'plan' | 'supervised';
export const agentModes: AgentMode[] = ['auto', 'plan', 'supervised'];
export const agentModeLabel: Record<AgentMode, string> = { auto: 'Agent', plan: 'Plan', supervised: 'Supervised' };
export const nextAgentMode = (mode: AgentMode) => agentModes[(agentModes.indexOf(mode) + 1) % agentModes.length];
export const isAgentModeShortcut = (event: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) => event.key === 'Tab' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
