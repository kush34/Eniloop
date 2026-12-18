'use client';

import { useEffect, useRef, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { useRouter } from 'next/navigation';
import { ComposerField } from './composer-field';
import { ArrowUp } from 'lucide-react';
import { GitHubIcon, ProviderLogo } from '../components/ui';
import type { IssueSummary } from '../lib/github';
import { ModelPicker } from '../components/model-picker';
import { useExecutionCache } from './execution-cache';
import { useHomeCache } from './thread-navigation';
import { navigateWorkspace } from './workspace-navigation';
import { usePullRequestPreference } from './pull-request-preference';
import { parseAgentRequest } from '../lib/agent-request';
import { modelLabel } from '../lib/model-options';
import { startRemoteThread } from '../lib/remote-thread-start';
import { MachinePicker } from './machine-picker';
import { AgentModePicker } from './agent-mode-picker';
import { isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';
import type { RemoteMachine } from './remote-machines';

type Props = { models: string[]; defaultModel: string; csrf: string; repository: { id: number; name: string }; repositories: { id: number; name: string }[]; issues: IssueSummary[]; files?: string[]; defaultIssue?: string; machines?: RemoteMachine[] };

export function Composer({ models, defaultModel, csrf, repository, repositories, issues, files = [], defaultIssue = '', machines = [] }: Props) {
  const { refresh, reset } = useHomeCache();
  const { refresh: refreshExecutions, reset: resetExecutions } = useExecutionCache();
  const request = useRef<{ prompt: string; model: string; publish: boolean; agentMode: AgentMode; key: string } | null>(null);
  const [model, setModel] = useState(models.includes(defaultModel) ? defaultModel : models[0] ?? '');
  const [remoteModel, setRemoteModel] = useState('');
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState('agent');
  const [agentMode, setAgentMode] = useState<AgentMode>('auto');
  const [destination, setDestination] = useState('e2b');
  const remote = destination !== 'e2b';
  const machine = machines.find(item => item.id === destination);
  const createPullRequest = usePullRequestPreference();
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
    if (remote) {
      if (!machine?.online || !prompt.trim() || prompt.trim().startsWith('/') || prompt.length > 16000) return;
      const search = window.location.search;
      setPending(true); setError('');
      try {
        const session = await startRemoteThread(csrf, machine.id, prompt, machine.snapshot.models?.some(item => item.id === remoteModel) ? remoteModel : machine.snapshot.models?.[0]?.id);
        if (window.location.search === search) navigateWorkspace(`/?tab=home&machine=${encodeURIComponent(machine.id)}&session=${session}`);
      } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to start thread.'); }
      finally { setPending(false); }
      return;
    }
    if (mode === 'chat') { if (prompt.trim()) await startChat(prompt.trim()); return; }
    const { number, instructions, noPr } = parseAgentRequest(prompt);
    const publishTask = createPullRequest && !noPr;
    if (!number && !instructions) return;
    if (number && !issues.some(issue => String(issue.number) === number)) {
      setValue(prompt); setError(`#${number} is not an open issue in ${repository.name}. Choose one below, or remove the issue reference to start a task.`); return;
    }
    const search = window.location.search;
    setPending(true); setError('');
    const data = new FormData();
    if (request.current?.prompt !== prompt || request.current.model !== model || request.current.publish !== publishTask || request.current.agentMode !== agentMode) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      request.current = { prompt, model, publish: publishTask, agentMode, key: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') };
    }
    data.set('csrf', csrf); data.set('repository', String(repository.id)); data.set('request_key', request.current.key);
    data.set('return_to', 'home');
    data.set('publish_task', publishTask ? '1' : '0');
    if (number) data.set('issue', number);
    else data.set('task', '1');
    data.set('response', 'json');
    data.set('model', model); data.set('agent_mode', agentMode);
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
  const parsed = parseAgentRequest(value);
  const blocked = pending || !!switching || !value.trim() || (remote ? !machine?.online || value.trim().startsWith('/') || value.length > 16000 : !model || (!chatting && ((!parsed.number && !parsed.instructions) || (!!parsed.number && !issues.length))));
  const modelPicker = (remote ? machine?.snapshot.models?.length : models.length) ? <ModelPicker className="home-model-picker" models={remote ? machine!.snapshot.models!.map(item => ({ id: item.id, name: item.name })) : models.map(name => ({ id: name, name: modelLabel(name), provider: name.includes('/') ? name.split('/')[0] : undefined, icon: <ProviderLogo name={name}/> }))} value={remote ? (machine?.snapshot.models?.some(item => item.id === remoteModel) ? remoteModel : machine?.snapshot.models?.[0]?.id ?? '') : model} onChange={remote ? setRemoteModel : setModel} disabled={pending || !!switching}/> : <button type="button" className="composer-select-trigger" disabled>No models available</button>;
  return <div className="home-prompt" onKeyDown={event => { if (!remote && !chatting && !pending && !switching && isAgentModeShortcut(event)) { event.preventDefault(); setAgentMode(current => nextAgentMode(current)); } }}>
    <div className="composer-box">
      <label htmlFor="home-issue" className="sr-only">Describe a task or chat with the model</label>
      <ComposerField id="home-issue" value={value} onChange={setValue} onSubmit={() => !blocked && void submit(value)} issues={remote ? [] : issues} files={remote ? [] : files} repository={repository.name} disabled={pending || !!switching} describedBy="issue-help" placeholder={remote ? 'Describe a task for this machine' : 'Ask anything. # issues, @ files'}/>
      <p id="issue-help" className="sr-only">{remote ? 'Uses the workspace selected in the machine’s CLI.' : <>Describe a task or type # to select an issue, @ to mention a file{!chatting && ', Shift+Tab to switch agent mode'}</>}</p>
      <div className="composer-bar">
        <div className="composer-mode" role="group" aria-label="Mode">
          <button type="button" aria-pressed={chatting} disabled={pending || !!switching || remote} onClick={() => setMode('chat')}>Chat</button>
          <button type="button" aria-pressed={!chatting} disabled={pending || !!switching} onClick={() => setMode('agent')}>Agent</button>
        </div>
        <span className="composer-spacer"/>{modelPicker}
        <button type="button" className="composer-send" disabled={blocked} aria-label={pending ? 'Starting…' : chatting ? 'Start chat' : 'Start run'} title={chatting ? 'Start chat' : 'Start run'} onClick={() => void submit(value)}><ArrowUp size={18} aria-hidden="true"/></button>
      </div>
    </div>
    <div className="composer-foot">
      <MachinePicker machines={machines} value={destination} disabled={pending || !!switching} onChange={value => { setDestination(value); if (value !== 'e2b') setMode('agent'); }}/>
      <span className="composer-spacer"/>
      <Picker label="Repository" value={String(repository.id)} disabled={pending || !!switching || remote} onChange={switchRepository} options={repositories.map(repo => ({ value: String(repo.id), label: repo.name }))}/>
      {!remote && !chatting && <AgentModePicker mode={agentMode} disabled={pending || !!switching} onChange={setAgentMode}/>}
    </div>
    {!models.length && !remote && <p className="notice" role="alert">No tool-capable models available. Check the SIE connection.</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {(pending || switching) && <p role="status">{switching ? 'Loading repository…' : 'Starting loop…'}</p>}
  </div>;
}

function Picker({ label, value, options, disabled, onChange }: { label: string; value: string; options: { value: string; label: string }[]; disabled: boolean; onChange: (value: string) => void }) {
  return <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
    <Select.Trigger className="composer-select-trigger" aria-label={label}>{label === 'Repository' ? <span className="composer-select-leading"><GitHubIcon size={14}/></span> : <svg className="composer-select-leading" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{label === 'Model' ? <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/></> : label === 'Repository' ? <><path d="M4 5a3 3 0 0 1 3-3h13v17H7a3 3 0 0 0 0 3h13"/><path d="M4 5v14a3 3 0 0 1 3-3h13M8 7h7"/></> : <><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></>}</svg>}<span className="composer-select-value"><Select.Value placeholder={`Choose ${label.toLowerCase()}`}/></span><Select.Icon className="composer-select-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg></Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className="composer-select-content" position="popper" sideOffset={5} align="start"><Select.ScrollUpButton className="composer-select-scroll">⌃</Select.ScrollUpButton><Select.Viewport className="composer-select-viewport">{options.map(option => <Select.Item className="composer-select-item" key={option.value} value={option.value}><Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator className="composer-select-check">✓</Select.ItemIndicator></Select.Item>)}</Select.Viewport><Select.ScrollDownButton className="composer-select-scroll">⌄</Select.ScrollDownButton></Select.Content></Select.Portal>
  </Select.Root>;
}
