import Link from 'next/link';
import type { ComponentProps, InputHTMLAttributes, ReactNode } from 'react';
import './ui.css';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost';
type Size = 'sm' | 'md';

export function Button({ variant = 'secondary', size = 'md', className, ...props }: ComponentProps<'button'> & { variant?: Variant; size?: Size }) {
  return <button type="button" {...props} className={cx('ui-btn', `ui-btn-${variant}`, `ui-btn-${size}`, className)}/>;
}

export function ButtonLink({ variant = 'secondary', size = 'md', className, href, external, children }: { variant?: Variant; size?: Size; className?: string; href: string; external?: boolean; children: ReactNode }) {
  const classes = cx('ui-btn', `ui-btn-${variant}`, `ui-btn-${size}`, className);
  return external ? <a className={classes} href={href} target="_blank" rel="noreferrer">{children}</a> : <Link className={classes} href={href}>{children}</Link>;
}

export type Tone = 'success' | 'danger' | 'neutral' | 'accent' | 'warning';

export function StatusDot({ tone = 'neutral' }: { tone?: Tone }) {
  return <span className={`ui-dot ui-tone-${tone}`} aria-hidden="true"/>;
}

/** Colored text with a dot; `solid` adds the tinted pill background. */
export function StatusPill({ tone = 'neutral', solid = false, children }: { tone?: Tone; solid?: boolean; children: ReactNode }) {
  return <span className={cx('ui-pill', `ui-tone-${tone}`, solid && 'ui-pill-solid')}><StatusDot tone={tone}/>{children}</span>;
}

export function Tag({ children }: { children: ReactNode }) {
  return <span className="ui-tag">{children}</span>;
}

export function Card({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cx('ui-card', className)}>{title && <h2 className="ui-card-title">{title}</h2>}{children}</section>;
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return <div className="ui-page-header"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="ui-page-actions">{actions}</div>}</div>;
}

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx('ui-page', wide && 'ui-page-wide')}>{children}</div>;
}

export function Table({ children, label }: { children: ReactNode; label?: string }) {
  return <div className="ui-table-wrap" role="region" aria-label={label} tabIndex={0}><table className="ui-table">{children}</table></div>;
}

export function IconTile({ children, size = 'md' }: { children: ReactNode; size?: 'md' | 'lg' }) {
  return <span className={cx('ui-icon-tile', size === 'lg' && 'ui-icon-tile-lg')} aria-hidden="true">{children}</span>;
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="ui-empty"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}

export function Notice({ children, tone = 'warning', ...props }: { children: ReactNode; tone?: 'warning' | 'danger' | 'success' } & React.HTMLAttributes<HTMLParagraphElement>) {
  return <p {...props} className={cx('ui-notice', `ui-notice-${tone}`)}>{children}</p>;
}

/** Links styled as filter chips; `count` shows after the label. */
export function FilterChips({ items, label, navigate }: { label: string; items: { label: string; count?: number; href: string; active: boolean }[]; navigate?: (href: string) => void }) {
  return <nav className="ui-chips" aria-label={label}>{items.map(item => <Link key={item.label} href={item.href} className="ui-chip" aria-current={item.active ? 'page' : undefined} prefetch={navigate ? false : undefined} onNavigate={navigate ? event => {
    event.preventDefault();
    navigate(item.href);
  } : undefined}>{item.label}{item.count !== undefined && <span>{item.count}</span>}</Link>)}</nav>;
}

/** Controlled button chips, for client-side filtering. */
export function ChipButtons<T extends string>({ items, value, onChange, label }: { label: string; value: T; onChange: (value: T) => void; items: { id: T; label: string; icon?: ReactNode; count?: number }[] }) {
  // An item with an icon shows only the icon; its label becomes the accessible name and tooltip.
  return <div className="ui-chips" role="group" aria-label={label}>{items.map(item => <button key={item.id} type="button" className={item.icon ? 'ui-chip ui-chip-icon' : 'ui-chip'} aria-pressed={value === item.id} aria-label={item.icon ? item.label : undefined} title={item.icon ? item.label : undefined} onClick={() => onChange(item.id)}>{item.icon ?? item.label}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div>;
}

export function Tabs<T extends string>({ items, value, onChange, label }: { label: string; value: T; onChange: (value: T) => void; items: { id: T; label: ReactNode; count?: number }[] }) {
  return <div className="ui-tabs" role="tablist" aria-label={label}>{items.map(item => <button key={item.id} type="button" role="tab" aria-selected={value === item.id} className="ui-tab" onClick={() => onChange(item.id)}>{item.label}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div>;
}

export function Toggle({ label, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string }) {
  return <input {...props} type="checkbox" role="switch" aria-label={label} className={cx('ui-toggle', props.className)}/>;
}

export function GitHubIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 2.9.8.1-.7.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/></svg>;
}

// [name pattern, svg in public/providers, mono icons take the text color]
const providers: [RegExp, string, boolean][] = [
  [/deepseek/i, 'deepseek-color', false], [/qwen|alibaba/i, 'qwen-color', false], [/gemini|gemma|google/i, 'gemini-color', false],
  [/llama|meta/i, 'meta-color', false], [/mistral|codestral|mixtral/i, 'mistral-color', false], [/claude/i, 'claude-color', false],
  [/glm|zhipu|z-ai/i, 'zhipu-color', false], [/kimi/i, 'kimi-color', false], [/moonshot/i, 'moonshot', true], [/nvidia|nemotron/i, 'nvidia-color', false],
  [/phi|microsoft/i, 'microsoft-color', false], [/cohere|command/i, 'cohere-color', false], [/grok|xai/i, 'grok', true],
  [/anthropic/i, 'anthropic', true], [/openai|gpt|^o\d/i, 'openai', true], [/ollama/i, 'ollama', true], [/hugging/i, 'huggingface-color', false],
];
/** Brand mark for a model, matched from its name; unknown providers get an initial. */
export function ProviderLogo({ name }: { name: string }) {
  const match = providers.find(([pattern]) => pattern.test(name));
  if (!match) return <span className="ui-provider ui-provider-other" aria-hidden="true">{name.replace(/^.*\//, '').charAt(0).toUpperCase() || '?'}</span>;
  const url = `/providers/${match[1]}.svg`;
  return match[2] ? <span className="ui-provider ui-provider-mono" style={{ maskImage: `url(${url})`, WebkitMaskImage: `url(${url})` }} aria-hidden="true"/>
    : <span className="ui-provider ui-provider-img" style={{ backgroundImage: `url(${url})` }} aria-hidden="true"/>;
}

export function SettingsGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="ui-settings-group"><div><h2>{title}</h2>{description && <p>{description}</p>}</div><div className="ui-settings-card">{children}</div></section>;
}

export function SettingsRow({ label, description, children, htmlFor, labelId }: { label: ReactNode; description?: ReactNode; children: ReactNode; htmlFor?: string; labelId?: string }) {
  const Tag = htmlFor === undefined ? 'div' : 'label';
  return <Tag className="ui-settings-row" {...(htmlFor ? { htmlFor } : {})}><div><div className="ui-settings-label" id={labelId}>{label}</div>{description && <div className="ui-settings-desc">{description}</div>}</div><div className="ui-settings-control">{children}</div></Tag>;
}

export function Segmented<T extends string>({ items, value, onChange, label }: { label: string; value: T; onChange: (value: T) => void; items: { id: T; label: string }[] }) {
  return <div className="ui-segmented" role="radiogroup" aria-label={label}>{items.map(item => <button key={item.id} type="button" role="radio" aria-checked={value === item.id} onClick={() => onChange(item.id)}>{item.label}</button>)}</div>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}

/** The EniLoop mark, filled from the --logo theme token. */
export function BrandLogo({ height = 16 }: { height?: number }) {
  return <svg className="ui-logo" viewBox="0 0 673 306" height={height} width={height * 673 / 306} role="img" aria-label="EniLoop"><path d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z"/></svg>;
}

/** A connector logo from public/connectors/<slug>.svg. Mono logos take the text color. */
export function BrandMark({ slug, mono = false, size = 20 }: { slug: string; mono?: boolean; size?: number }) {
  const url = `/connectors/${slug}.svg`;
  return mono ? <span className="ui-brand ui-brand-mono" style={{ width: size, height: size, maskImage: `url(${url})`, WebkitMaskImage: `url(${url})` }} aria-hidden="true"/>
    : <span className="ui-brand" style={{ width: size, height: size, backgroundImage: `url(${url})` }} aria-hidden="true"/>;
}
