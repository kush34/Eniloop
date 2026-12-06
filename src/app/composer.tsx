'use client';

import { useEffect, useRef, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { useRouter } from 'next/navigation';
import { ComposerField } from './composer-field';
import { Button, GitHubIcon, ProviderLogo } from '../components/ui';
import type { IssueSummary } from '../lib/github';
import { ModelPicker } from '../components/model-picker';
import { useExecutionCache } from './execution-cache';
import { useHomeCache } from './thread-navigation';
import { navigateWorkspace } from './workspace-navigation';

type Props = { models: string[]; defaultModel: string; csrf: string; repository: { id: number; name: string }; repositories: { id: number; name: string }[]; issues: IssueSummary[]; files?: string[]; defaultIssue?: string };

export function Composer({ models, defaultModel, csrf, repository, repositories, issues, files = [], defaultIssue = '' }: Props) {
  const { refresh, reset } = useHomeCache();
  const { refresh: refreshExecutions, reset: resetExecutions } = useExecutionCache();
  const request = useRef<{ prompt: string; model: string; publish: boolean; key: string } | null>(null);
  const [model, setModel] = useState(models.includes(defaultModel) ? defaultModel : models[0] ?? '');
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState('agent');
  const [publishTask, setPublishTask] = useState(false);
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
      setValue(''); reset(); resetExecutions(); router.refresh();
    } catch { setSwitching(null); setError('Unable to switch repositories. Please try again.'); }
  }
  const router = useRouter();
  const [value, setValue] = useState(defaultIssue ? `#${defaultIssue}` : '');
  async function submit(prompt: string) {
    if (pending) return;
    const { number, instructions } = parseRequest(prompt);
    if (mode === 'chat') { if (prompt.trim()) await startChat(prompt.trim()); return; }
    if (number && !issues.some(issue => String(issue.number) === number)) {
      setValue(prompt); setError(`#${number} is not an open issue in ${repository.name}. Choose one below, or remove the issue reference to start a task.`); return;
    }
    if (instructions.length > 4000) { setValue(prompt); setError('Keep your instructions under 4000 characters.'); return; }
    const search = window.location.search;
    setPending(true); setError('');
    const data = new FormData();
    if (request.current?.prompt !== prompt || request.current.model !== model || request.current.publish !== publishTask) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      request.current = { prompt, model, publish: publishTask, key: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') };
    }
    data.set('csrf', csrf); data.set('repository', String(repository.id)); data.set('request_key', request.current.key);
    data.set('return_to', 'home');
    if (number) data.set('issue', number);
    else { data.set('task', '1'); if (publishTask) data.set('publish_task', '1'); }
    data.set('response', 'json');
    data.set('model', model);
    if (instructions) data.set('prompt', instructions);
    try {
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok) throw new Error(await response.text());
      const { id } = await response.json();
      if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('Invalid run response.');
      request.current = null;
      if (window.location.search === search) navigateWorkspace(`/?tab=home&run=${encodeURIComponent(id)}&queued=${encodeURIComponent(id)}`);
      refresh();
      refreshExecutions();
    } catch (failure) { setError(failure instanceof Error && failure.message ? failure.message : 'Unable to start the loop. Please try again.'); }
    finally { setPending(false); }
  }
  async function startChat(prompt: string) {
    if (prompt.length > 2000) { setValue(prompt); setError('Keep your message under 2000 characters.'); return; }
    const search = window.location.search;
    setPending(true); setError('');
    try {
      const response = await fetch('/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, repository: repository.id, model, prompt }) });
      if (!response.ok) throw new Error(response.status >= 500 ? 'Unable to start the chat. Please try again.' : await response.text());
      const { id } = await response.json();
      if (window.location.search === search) navigateWorkspace(`/?tab=home&chat=${encodeURIComponent(id)}`);
      refresh();
    } catch (failure) { setValue(prompt); setError(failure instanceof Error && failure.message ? failure.message : 'Unable to start the chat. Please try again.'); }
    finally { setPending(false); }
  }
  const chatting = mode === 'chat';
  const blocked = pending || !!switching || !model || !value.trim() || (!chatting && !!parseRequest(value).number && !issues.length);
  return <div className="home-prompt">
    <div className="composer-box">
      <label htmlFor="home-issue" className="sr-only">Describe a task or chat with the model</label>
      <ComposerField id="home-issue" value={value} onChange={setValue} onSubmit={() => !blocked && void submit(value)} issues={issues} files={files} repository={repository.name} disabled={pending || !!switching} describedBy="issue-help" placeholder="Describe a task, or include #123 to work on an issue"/>
      <p id="issue-help" className="composer-hint">Describe a task or type <b className="hint-issue">#</b> to select an issue · <b className="hint-file">@</b> to mention a file</p>
      {!chatting && !parseRequest(value).number && <label className="composer-hint"><input type="checkbox" checked={publishTask} onChange={event => setPublishTask(event.target.checked)} disabled={pending || !!switching}/> Create a pull request for changes</label>}
      <div className="composer-bar">
    <div className="composer-selects">
      <Picker label="Mode" value={mode} disabled={pending || !!switching} onChange={setMode} options={[{ value: 'agent', label: 'Agent' }, { value: 'chat', label: 'Chat' }]}/>
      <Picker label="Repository" value={String(repository.id)} disabled={pending || !!switching} onChange={switchRepository} options={repositories.map(repo => ({ value: String(repo.id), label: repo.name }))}/>
      {models.length ? <ModelPicker className="home-model-picker" models={models.map(name => ({ id: name, name, provider: name.includes('/') ? name.split('/')[0] : undefined, icon: <ProviderLogo name={name}/> }))} value={model} onChange={setModel} disabled={pending || !!switching}/> : <button type="button" className="composer-select-trigger" disabled>No models available</button>}
    </div>
      <span className="composer-spacer"/><Button variant="primary" disabled={blocked} onClick={() => void submit(value)}>{pending ? 'Starting…' : chatting ? 'Start chat' : 'Start run'}</Button>
      </div>
    </div>
    {!models.length && <p className="notice" role="alert">No tool-capable models available. Check the SIE connection.</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {(pending || switching) && <p role="status">{switching ? 'Loading repository…' : 'Starting loop…'}</p>}
  </div>;
}

// An issue is "#123" anywhere in the text, or a bare number on its own.
const issueReference = /^\s*(\d+)\s*$|(?:^|\s)#(\d+)(?=\s|$)/;
export function parseRequest(text: string) {
  const match = text.match(issueReference);
  if (!match) return { number: '', instructions: text.trim() };
  return { number: match[1] ?? match[2], instructions: (text.slice(0, match.index) + ' ' + text.slice(match.index! + match[0].length)).replace(/[ \t]+/g, ' ').trim() };
}

function Picker({ label, value, options, disabled, onChange }: { label: string; value: string; options: { value: string; label: string }[]; disabled: boolean; onChange: (value: string) => void }) {
  return <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
    <Select.Trigger className="composer-select-trigger" aria-label={label}>{label === 'Repository' ? <span className="composer-select-leading"><GitHubIcon size={14}/></span> : <svg className="composer-select-leading" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{label === 'Model' ? <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/></> : label === 'Repository' ? <><path d="M4 5a3 3 0 0 1 3-3h13v17H7a3 3 0 0 0 0 3h13"/><path d="M4 5v14a3 3 0 0 1 3-3h13M8 7h7"/></> : <><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></>}</svg>}<span className="composer-select-value"><Select.Value placeholder={`Choose ${label.toLowerCase()}`}/></span><Select.Icon className="composer-select-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg></Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content" position="popper" sideOffset={5} align="start"><Select.ScrollUpButton className="composer-select-scroll">⌃</Select.ScrollUpButton><Select.Viewport className="composer-select-viewport">{options.map(option => <Select.Item className="composer-select-item" key={option.value} value={option.value}><Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>)}</Select.Viewport><Select.ScrollDownButton className="composer-select-scroll">⌄</Select.ScrollDownButton></Select.Content></Select.Portal>
  </Select.Root>;
}
