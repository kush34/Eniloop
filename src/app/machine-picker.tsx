'use client';

import * as Select from '@radix-ui/react-select';
import { Monitor } from 'lucide-react';
import type { RemoteMachine } from './remote-machines';

export function MachinePicker({ machines, value, disabled, onChange }: { machines: RemoteMachine[]; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const online = machines.filter(machine => machine.online);
  const selected = machines.find(machine => machine.id === value);
  return <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
    <Select.Trigger className="composer-select-trigger" aria-label="Run on">
      <span className="composer-select-leading"><Monitor size={14}/></span>
      <span className="composer-select-value"><Select.Value/></span>
      <Select.Icon className="composer-select-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg></Select.Icon>
    </Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content" position="popper" sideOffset={5} align="start"><Select.Viewport className="composer-select-viewport">
      <Select.Item className="composer-select-item" value="e2b"><Select.ItemText>E2B</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>
      {value !== 'e2b' && !selected?.online && <Select.Item className="composer-select-item" value={value} disabled><Select.ItemText>{selected?.name ?? 'Machine'} · offline</Select.ItemText></Select.Item>}
      {online.map(machine => <Select.Item className="composer-select-item" key={machine.id} value={machine.id}><Select.ItemText>{machine.name}</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>)}
    </Select.Viewport></Select.Content></Select.Portal>
  </Select.Root>;
}
