'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ComposerField } from './composer-field';
import { ArrowUp, Check, FolderGit2, Search } from 'lucide-react';
import { ProviderLogo } from '../components/ui';
import type { IssueSummary } from '../lib/github';
import { ModelPicker } from '../components/model-picker';
import { useExecutionCache } from './execution-cache';
import { homeHref, useHomeCache } from './thread-navigation';
import type { HomeWorkspace } from '../lib/home-data';
import { navigateWorkspace } from './workspace-navigation';
import { usePullRequestPreference } from './pull-request-preference';
import { parseAgentRequest } from '../lib/agent-request';
import { modelLabel } from '../lib/model-options';
import { startRemoteThread } from '../lib/remote-thread-start';
import { MachinePicker } from './machine-picker';
import { AgentModePicker } from './agent-mode-picker';
import { isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';
import type { RemoteMachine } from './remote-machines';

type Props = { models: string[]; defaultModel: string; csrf: string; repository: { id: number; name: string }; repositories: { id: number; name: string }[]; issues: IssueSummary[]; files?: string[]; defaultIssue?: string; machines?: RemoteMachine[]; projectLoading: boolean; modelsLoading: boolean; onBusyChange: (busy: boolean) => void };

export function Composer({ models, defaultModel, csrf, repository, repositories, issues, files = [], defaultIssue = '', machines = [], projectLoading, modelsLoading, onBusyChange }: Props) {
  const router = useRouter();
  const { refresh, selectProject } = useHomeCache();
  const { refresh: refreshExecutions, reset: resetExecutions } = useExecutionCache();
  const request = useRef<{ prompt: string; model: string; publish: boolean; agentMode: AgentMode; key: string } | null>(null);
  const [preferredModel, setModel] = useState('');
  const model = models.includes(preferredModel) ? preferredModel : models.includes(defaultModel) ? defaultModel : models[0] ?? '';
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
  useEffect(() => {
    onBusyChange(pending || !!switching);
    return () => onBusyChange(false);
  }, [onBusyChange, pending, switching]);
  async function switchRepository(id: string) {
    if (pending || switching || id === String(repository.id)) return;
    setSwitching(id); setError('');
    const data = new FormData(); data.set('csrf', csrf); data.set('repository', id); data.set('return_to', 'home'); data.set('response', 'json');
    try {
      const response = await fetch('/api/repository', { method: 'POST', body: data });
      if (!response.ok) throw new Error();
      const selection: Pick<HomeWorkspace, 'scope' | 'repository'> = await response.json();
      if (String(selection.repository.id) !== id) throw new Error();
      request.current = null;
      setValue(current => defaultIssue && current === `#${defaultIssue}` ? '' : current);
      selectProject(selection, csrf);
      resetExecutions();
      if (new URLSearchParams(window.location.search).has('issue')) navigateWorkspace(homeHref);
      router.refresh();
    } catch { setError('Unable to switch repositories. Please try again.'); }
    finally { setSwitching(null); }
  }
  const [value, setValue] = useState(defaultIssue ? `#${defaultIssue}` : '');
  // A retry key belongs to one project, whichever picker changed it.
  useEffect(() => { request.current = null; }, [repository.id]);
  async function submit(prompt: string) {
    if (pending || switching) return;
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
  useEffect(() => {
    const composer = document.querySelector('.home-prompt');
    const onShortcut = (event: Event) => {
      if (pending || switching || remote) return;
      const action = (event as CustomEvent).detail;
      if (action === 'model') {
        const trigger = composer?.querySelector<HTMLButtonElement>('.home-model-picker button');
        if (trigger && !trigger.disabled && trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
      }
    };
    composer?.addEventListener('eniloop-shortcut', onShortcut);
    return () => composer?.removeEventListener('eniloop-shortcut', onShortcut);
  });
  const chatting = mode === 'chat';
  const parsed = parseAgentRequest(value);
  const waitingForIssue = !remote && !chatting && !!parsed.number && projectLoading;
  const blocked = waitingForIssue || pending || !!switching || !value.trim() || (remote ? !machine?.online || value.trim().startsWith('/') || value.length > 16000 : !model || (!chatting && !parsed.number && !parsed.instructions));
  const modelPicker = (remote ? machine?.snapshot.models?.length : models.length) ? <ModelPicker className="home-model-picker" models={remote ? machine!.snapshot.models!.map(item => ({ id: item.id, name: item.name })) : models.map(name => ({ id: name, name: modelLabel(name), provider: name.includes('/') ? name.split('/')[0] : undefined, icon: <ProviderLogo name={name}/> }))} value={remote ? (machine?.snapshot.models?.some(item => item.id === remoteModel) ? remoteModel : machine?.snapshot.models?.[0]?.id ?? '') : model} onChange={remote ? setRemoteModel : setModel} disabled={pending || !!switching}/> : <button type="button" className="composer-select-trigger" disabled>{modelsLoading && !remote ? 'Loading models…' : 'No models available'}</button>;
  return <>
    <ProjectHeading repository={repository} repositories={repositories}
      disabled={pending || !!switching || remote} onChange={switchRepository}/>
    <p className="home-lede">Describe a task for the agent, or switch to Chat mode.</p>
    <div className="home-prompt" onKeyDown={event => { if (!remote && !chatting && !pending && !switching && isAgentModeShortcut(event)) { event.preventDefault(); setAgentMode(current => nextAgentMode(current)); } }}>
    <div className="composer-box">
      <label htmlFor="home-issue" className="sr-only">Describe a task or chat with the model</label>
      <ComposerField id="home-issue" value={value} onChange={setValue} onSubmit={() => !blocked && void submit(value)} issues={remote ? [] : issues} files={remote ? [] : files} repository={repository.name} disabled={pending} describedBy="issue-help" placeholder={remote ? 'Describe a task for this machine' : 'Ask anything. # issues, @ files'}/>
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
      {!remote && !chatting && <AgentModePicker mode={agentMode} disabled={pending || !!switching} onChange={setAgentMode}/>}
    </div>
    {!models.length && !remote && !modelsLoading && <p className="notice" role="alert">No tool-capable models available. Check the SIE connection.</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {(pending || switching || (!remote && projectLoading)) && <p className="composer-hint" role="status">
      {switching ? 'Switching project…' : pending ? 'Starting thread…' : 'Loading issues and files…'}
    </p>}
    </div>
  </>;
}

function ProjectHeading({ repository, repositories, disabled, onChange }: Pick<Props, 'repository' | 'repositories'> & {
  disabled: boolean; onChange: (id: string) => void;
}) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const search = query.trim().toLowerCase();
  const results = [repository, ...repositories.filter(repo => repo.id !== repository.id)]
    .filter(repo => repo.name.toLowerCase().includes(search));
  const projectName = (name: string) => name.split('/').at(-1);
  const optionId = (id: number) => `${listId}-${id}`;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function select(id: number) {
    setOpen(false);
    trigger.current?.focus();
    onChange(String(id));
  }

  return <div className="home-project" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <h1>What should we build in <button ref={trigger} type="button" className="home-project-trigger"
      aria-label={`Choose project, current project ${repository.name}`}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} disabled={disabled}
      onClick={() => { setQuery(''); setActiveIndex(0); setOpen(!open); }}>
      {projectName(repository.name)}
    </button>?</h1>
    {open && <div className="home-project-popup">
      <div className="home-project-search">
        <Search size={17} aria-hidden="true"/>
        <input autoFocus role="combobox" aria-label="Search projects" aria-expanded="true" aria-controls={listId}
          aria-autocomplete="list" aria-activedescendant={results[activeIndex] ? optionId(results[activeIndex].id) : undefined}
          placeholder="Search projects…" value={query} onChange={event => {
            setQuery(event.target.value);
            setActiveIndex(0);
            document.getElementById(listId)?.scrollTo({ top: 0 });
          }} onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              setOpen(false);
              trigger.current?.focus();
            } else if (event.key === 'Enter' && results[activeIndex]) {
              event.preventDefault();
              select(results[activeIndex].id);
            } else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              const next = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
              setActiveIndex(next);
              document.getElementById(optionId(results[next].id))?.scrollIntoView({ block: 'nearest' });
            }
          }}/>
      </div>
      <div className="home-project-list" id={listId} role="listbox" aria-label="Projects">
        {results.map((repo, index) => <div key={repo.id} id={optionId(repo.id)} role="option"
          aria-selected={repo.id === repository.id} aria-label={repo.name} className="home-project-option"
          data-active={activeIndex === index} onPointerMove={() => setActiveIndex(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => select(repo.id)}>
          <span className="home-project-icon"><FolderGit2 size={15} aria-hidden="true"/></span>
          <span className="home-project-name">{projectName(repo.name)}<small>{repo.name.split('/')[0]}</small></span>
          {repo.id === repository.id && <Check size={16} className="home-project-check" aria-hidden="true"/>}
        </div>)}
      </div>
      {!results.length && <p className="home-project-empty" role="status">No matching projects.</p>}
    </div>}
  </div>;
}
