'use client';

import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { Children, Fragment, isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import './dropdown.css';

/**
 * Dropdown in the Rare UI select style (https://www.rareui.com/), the same popup the composer pickers use.
 * Drop-in for a native <select>: pass <option> children, value or defaultValue, and onChange(event.target.value).
 * A disabled option with value "" is the placeholder. An enabled option with value "" is a real "none" choice.
 */
const EMPTY = '__empty__';
type Item = { value: string; label: ReactNode; disabled: boolean };
type OptionProps = { children?: ReactNode; value?: string | number; disabled?: boolean };
export type DropdownChange = { target: { value: string }; currentTarget: { value: string } };

function plainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(plainText).join('');
  return '';
}

function collect(children: ReactNode, items: Item[] = []): Item[] {
  Children.forEach(children, child => {
    if (!isValidElement(child)) return;
    const element = child as ReactElement<OptionProps>;
    if (element.type === Fragment) collect(element.props.children, items);
    else if (element.type === 'option') items.push({ value: element.props.value === undefined ? plainText(element.props.children) : String(element.props.value), label: element.props.children, disabled: !!element.props.disabled });
  });
  return items;
}

export function Dropdown({ value, defaultValue, onChange, children, disabled, name, required, id, className = '', title, prefix, 'aria-label': ariaLabel }: {
  value?: string | number; defaultValue?: string | number; onChange?: (event: DropdownChange) => void; children?: ReactNode;
  disabled?: boolean; name?: string; required?: boolean; id?: string; className?: string; title?: string; prefix?: ReactNode; 'aria-label'?: string;
}) {
  const all = collect(children);
  const placeholder = all.find(item => item.disabled && item.value === '');
  const items = all.filter(item => item !== placeholder);
  const hasEmpty = items.some(item => item.value === '');
  const [inner, setInner] = useState(defaultValue === undefined ? '' : String(defaultValue));
  const current = value === undefined ? inner : String(value);
  function change(next: string) {
    const picked = next === EMPTY ? '' : next;
    if (value === undefined) setInner(picked);
    onChange?.({ target: { value: picked }, currentTarget: { value: picked } });
  }
  return <Select.Root value={current === '' && hasEmpty ? EMPTY : current} onValueChange={change} disabled={disabled} name={name} required={required}>
    <Select.Trigger id={id} title={title} aria-label={ariaLabel} className={`composer-select-trigger dropdown-trigger ${className}`}>
      {prefix && <span className="dropdown-prefix" aria-hidden="true">{prefix}</span>}
      <span className="composer-select-value"><Select.Value placeholder={placeholder?.label ?? 'Select'}/></span>
      <Select.Icon className="composer-select-icon" aria-hidden="true"><ChevronDown size={14}/></Select.Icon>
    </Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content dropdown-content" position="popper" sideOffset={5} align="start">
      <Select.Viewport className="composer-select-viewport">{items.map(item => <Select.Item className="composer-select-item" key={item.value} value={item.value === '' ? EMPTY : item.value} disabled={item.disabled}>
        <Select.ItemText>{item.label}</Select.ItemText><Select.ItemIndicator className="composer-select-check"><Check size={14} aria-hidden="true"/></Select.ItemIndicator>
      </Select.Item>)}</Select.Viewport>
    </Select.Content></Select.Portal>
  </Select.Root>;
}
