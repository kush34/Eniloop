'use client';

import { useEffect, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { useRouter } from 'next/navigation';
import { PromptBox } from '../components/prompt-box';
import { ModelPicker } from '../components/model-picker';

type Props = { models: string[]; defaultModel: string; csrf: string; repository: { id: number; name: string }; repositories: { id: number; name: string }[]; requestKey: string; issues: { number: number; title: string }[]; defaultIssue?: string };

export function Composer({ models, defaultModel, csrf, repository, repositories, requestKey, issues, defaultIssue = '' }: Props) {
  const [model, setModel] = useState(models.includes(defaultModel) ? defaultModel : models[0] ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [switching, setSwitching] = useState<string | null>(null);
  useEffect(() => { if (switching === String(repository.id)) setSwitching(null); }, [repository.id, switching]);
  async function switchRepository(id: string) {
    if (id === String(repository.id)) return;
    setSwitching(id); setError('');
    const data = new FormData(); data.set('csrf', csrf); data.set('repository', id); data.set('return_to', 'home');
    try {
      const response = await fetch('/api/repository', { method: 'POST', body: data });
      if (!response.ok || !response.redirected || new URL(response.url).origin !== window.location.origin) throw new Error();
      setValue(''); router.refresh();
    } catch { setSwitching(null); setError('Unable to switch repositories. Please try again.'); }
  }
  const router = useRouter();
  const [value, setValue] = useState(defaultIssue ? `#${defaultIssue}` : '');
  async function submit(prompt: string) {
    if (pending) return;
    const { number, instructions } = parseRequest(prompt);
    if (!number || !issues.some(issue => String(issue.number) === number)) {
      setValue(prompt); setError('Include the number of an open issue, for example #123, or choose one below.'); return;
    }
    if (instructions.length > 4000) { setValue(prompt); setError('Keep your instructions under 4000 characters.'); return; }
    setPending(true); setError('');
    const data = new FormData();
    data.set('csrf', csrf); data.set('repository', String(repository.id)); data.set('request_key', requestKey);
    data.set('return_to', 'home'); data.set('issue', number); data.set('model', model);
    if (instructions) data.set('prompt', instructions);
    try {
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok || !response.redirected) throw new Error();
      const destination = new URL(response.url);
      if (destination.origin !== window.location.origin) throw new Error();
      router.push(destination.pathname + destination.search);
    } catch { setError('Unable to start the loop. Please try again.'); }
    finally { setPending(false); }
  }
  return <div className="home-prompt">
    <label htmlFor="home-issue">Start a loop from an open GitHub issue</label>
    <PromptBox value={value} onValueChange={setValue} onSubmit={submit} disabled={pending || !!switching || !issues.length || !model} efforts={[{ id: 'quick', label: 'Start' }]} placeholder="#123 and what the agent should do, for example: #123 add unit tests" inputProps={{ id: 'home-issue', 'aria-describedby': 'issue-help' }} hint={null}/>
    <div className="composer-selects">
      <Picker label="Repository" value={String(repository.id)} disabled={pending || !!switching} onChange={switchRepository} options={repositories.map(repo => ({ value: String(repo.id), label: repo.name }))}/>
      <Picker label="Issue" value={selectedIssue(value, issues)} disabled={pending || !!switching || !issues.length} onChange={number => setValue(current => `#${number} ${parseRequest(current).instructions}`)} options={issues.map(issue => ({ value: String(issue.number), label: `#${issue.number} ${issue.title}` }))}/>
      {models.length ? <ModelPicker className="home-model-picker" models={models.map(name => ({ id: name, name, provider: name.includes('/') ? name.split('/')[0] : undefined, icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/></svg> }))} value={model} onChange={setModel} disabled={pending || !!switching}/> : <button type="button" className="composer-select-trigger" disabled>No models available</button>}
    </div>
    {!models.length && <p className="notice" role="alert">No tool-capable models available. Check the SIE connection.</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    <p id="issue-help" className="composer-hint">Choose an issue or enter its number, then add your instructions · {repository.name}</p>
    {(pending || switching) && <p role="status">{switching ? 'Loading repository…' : 'Starting loop…'}</p>}
  </div>;
}

// The issue is "#123" anywhere in the text, or a bare number at the start; the rest is instructions for the agent.
const issueReference = /^\s*#?(\d+)(?=\s|$)|(?:^|\s)#(\d+)(?=\s|$)/;
export function parseRequest(text: string) {
  const match = text.match(issueReference);
  if (!match) return { number: '', instructions: text.trim() };
  return { number: match[1] ?? match[2], instructions: (text.slice(0, match.index) + ' ' + text.slice(match.index! + match[0].length)).replace(/[ \t]+/g, ' ').trim() };
}

function selectedIssue(value: string, issues: { number: number }[]) {
  const { number } = parseRequest(value);
  return number && issues.some(issue => String(issue.number) === number) ? number : '';
}

function Picker({ label, value, options, disabled, onChange }: { label: string; value: string; options: { value: string; label: string }[]; disabled: boolean; onChange: (value: string) => void }) {
  return <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
    <Select.Trigger className="composer-select-trigger" aria-label={label}><svg className="composer-select-leading" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{label === 'Model' ? <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/></> : label === 'Repository' ? <><path d="M4 5a3 3 0 0 1 3-3h13v17H7a3 3 0 0 0 0 3h13"/><path d="M4 5v14a3 3 0 0 1 3-3h13M8 7h7"/></> : <><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></>}</svg><span className="composer-select-value"><Select.Value placeholder={`Choose ${label.toLowerCase()}`}/></span><Select.Icon className="composer-select-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg></Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content" position="popper" sideOffset={5} align="start"><Select.ScrollUpButton className="composer-select-scroll">⌃</Select.ScrollUpButton><Select.Viewport className="composer-select-viewport">{options.map(option => <Select.Item className="composer-select-item" key={option.value} value={option.value}><Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>)}</Select.Viewport><Select.ScrollDownButton className="composer-select-scroll">⌄</Select.ScrollDownButton></Select.Content></Select.Portal>
  </Select.Root>;
}
