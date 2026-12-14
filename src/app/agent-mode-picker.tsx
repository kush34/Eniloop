'use client';

import * as Select from '@radix-ui/react-select';
import { ShieldCheck } from 'lucide-react';

import { agentModeLabel, agentModes, type AgentMode } from '../lib/agent-mode';

export function AgentModePicker({ mode, disabled, onChange }: { mode: AgentMode; disabled?: boolean; onChange: (mode: AgentMode) => void }) {
  return <Select.Root value={mode} onValueChange={value => onChange(value as AgentMode)} disabled={disabled}>
    <Select.Trigger className="composer-select-trigger" aria-label="Agent mode" title="Agent mode · Shift+Tab to switch"><span className="composer-select-leading"><ShieldCheck size={14}/></span><span className="composer-select-value"><Select.Value/></span><Select.Icon className="composer-select-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg></Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content" position="popper" sideOffset={5} align="start"><Select.Viewport className="composer-select-viewport">{agentModes.map(item => <Select.Item key={item} className="composer-select-item" value={item}><Select.ItemText>{agentModeLabel[item]}</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal>
  </Select.Root>;
}
