'use client';

import { defaultThreadTextMaxChars } from '../worker/limits';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ComposerField } from './composer-field';
import { ArrowUp, Check, FolderGit2, Search } from 'lucide-react';
import { ProviderLogo } from '../components/ui';
import type { IssueSummary } from '../lib/github';
import { ModelPicker } from '../components/model-picker';
import { useExecutionCache } from './execution-cache';
import { useHomeCache } from './thread-navigation';
import type { HomeWorkspace } from '../lib/home-data';
import { navigateWorkspace } from './workspace-navigation';
import { usePullRequestPreference } from './pull-request-preference';
import { parseAgentRequest } from '../lib/agent-request';
import { modelLabel } from '../lib/model-options';
import { startRemoteThread } from '../lib/remote-thread-start';
import { remoteThreadId } from '../lib/remote-threads';
import { MachinePicker } from './machine-picker';
import { AgentModePicker } from './agent-mode-picker';
import { isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';
import type { RemoteMachine } from './remote-machines';
import { ThinkingReply, ThreadPrompt } from './thread-prompt';

type Props = { threadTextMaxChars?: number; models: string[]; chatModels: string[]; defaultModel: string; csrf: string; repository: HomeWorkspace['repository']; repositories: { id: number; name: string }[]; issues: IssueSummary[]; files?: string[]; defaultIssue?: string; machines?: RemoteMachine[]; projectLoading: boolean; modelsLoading: boolean; onBusyChange: (busy: boolean) => void; onThreadCreated: (key: string, prompt: string, chatModel?: string) => void; beforeComposer?: ReactNode; children?: ReactNode };

export function Composer({ models: agentModels, chatModels, defaultModel, csrf, repository, repositories, issues, files = [], defaultIssue = '', machines = [], threadTextMaxChars = defaultThreadTextMaxChars, projectLoading, modelsLoading, onBusyChange, onThreadCreated, beforeComposer, children }: Props) {
  const { refresh, switchProject, projectSaved } = useHomeCache();
  const { refresh: refreshExecutions } = useExecutionCache();
  const request = useRef<{ prompt: string; model: string; publish: boolean; agentMode: AgentMode; key: string } | null>(null);
  const [preferredModel, setModel] = useState('');
  const [mode, setMode] = useState('agent');
  const chatting = !repository || mode === 'chat';
  const listed = chatting ? chatModels : agentModels;
  // Offer the default while the list loads; the server checks the model again on send.
  const models = !listed.length && modelsLoading && defaultModel ? [defaultModel] : listed;
  const model = models.includes(preferredModel) ? preferredModel : models.includes(defaultModel) ? defaultModel : models[0] ?? '';
  const [remoteModel, setRemoteModel] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState('');
  const pending = !!pendingPrompt;
  const [agentMode, setAgentMode] = useState<AgentMode>('auto');
  const [destination, setDestination] = useState('e2b');
  const remote = destination !== 'e2b';
  const machine = machines.find(item => item.id === destination);
  const createPullRequest = usePullRequestPreference();
  const [error, setError] = useState('');
  useEffect(() => {
    onBusyChange(pending);
    return () => onBusyChange(false);
  }, [onBusyChange, pending]);
  function switchRepository(id: string) {
    const next = repositories.find(item => String(item.id) === id);
    if (!repository || pending || !next || next.id === repository.id) return;
    setError('');
    request.current = null;
    const url = new URL(window.location.href);
    if (url.searchParams.has('issue')) {
      url.searchParams.delete('issue');
      window.history.replaceState(null, '', url);
    }
    void switchProject(next, csrf).then(saved => {
      if (saved) refreshExecutions();
      else setError('Unable to switch repositories. Please try again.');
    });
  }
  const [value, setValue] = useState(defaultIssue ? `#${defaultIssue}` : '');
  // A retry key belongs to one project, whichever picker changed it.
  useEffect(() => { request.current = null; }, [repository?.id]);
  function openThread(search: string, href: string, key: string, prompt: string, chatModel?: string) {
    setPendingPrompt('');
    setValue('');
    if (window.location.search !== search) return;
    onThreadCreated(key, prompt, chatModel);
    navigateWorkspace(href);
  }
  async function submit(prompt: string) {
    if (pending) return;
    if (remote) {
      if (!machine?.online || !prompt.trim() || prompt.trim().startsWith('/') || prompt.length > threadTextMaxChars) return;
      const search = window.location.search;
      setPendingPrompt(prompt); setError('');
      try {
        const session = await startRemoteThread(csrf, machine.id, prompt, machine.snapshot.models?.some(item => item.id === remoteModel) ? remoteModel : machine.snapshot.models?.[0]?.id);
        openThread(search, `/?tab=home&machine=${encodeURIComponent(machine.id)}&session=${session}`, remoteThreadId(machine.id, session), prompt);
      } catch (failure) {
        setPendingPrompt('');
        setError(failure instanceof Error ? failure.message : 'Unable to start thread.');
      }
      return;
    }
    if (chatting) { if (prompt.trim()) await startChat(prompt.trim()); return; }
    if (!repository) return;
    const { number, instructions, noPr } = parseAgentRequest(prompt);
    const publishTask = createPullRequest && !noPr;
    if (!number && !instructions) return;
    if (number && !issues.some(issue => String(issue.number) === number)) {
      setValue(prompt); setError(`#${number} is not an open issue in ${repository.name}. Choose one below, or remove the issue reference to start a task.`); return;
    }
    const search = window.location.search;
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
    setPendingPrompt(prompt); setError('');
    try {
      if (!await projectSaved()) throw new Error('Unable to switch repositories. Please try again.');
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok) throw new Error(await response.text());
      const { id } = await response.json();
      if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('Invalid run response.');
      request.current = null;
      openThread(search, `/?tab=home&run=${encodeURIComponent(id)}&queued=${encodeURIComponent(id)}`, id, prompt);
      refresh();
      refreshExecutions();
    } catch (failure) {
      setPendingPrompt('');
      setError(failure instanceof Error && failure.message ? failure.message : 'Unable to start the loop. Please try again.');
    }
  }
  async function startChat(prompt: string) {
    const search = window.location.search;
    setPendingPrompt(prompt); setError('');
    try {
      if (!await projectSaved()) throw new Error('Unable to switch repositories. Please try again.');
      const response = await fetch('/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, repository: repository?.id ?? null, model, prompt }) });
      if (!response.ok) throw new Error(response.status >= 500 ? 'Unable to start the chat. Please try again.' : await response.text());
      const { id } = await response.json();
      if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('Invalid chat response.');
      openThread(search, `/?tab=home&chat=${encodeURIComponent(id)}`, `chat-${id}`, prompt, model);
      refresh();
    } catch (failure) {
      setPendingPrompt('');
      setError(failure instanceof Error && failure.message ? failure.message : 'Unable to start the chat. Please try again.');
    }
  }
  useEffect(() => {
    const composer = document.querySelector('.home-prompt');
    const onShortcut = (event: Event) => {
      if (pending || remote) return;
      const action = (event as CustomEvent).detail;
      if (action === 'model') {
        const trigger = composer?.querySelector<HTMLButtonElement>('.home-model-picker button');
        if (trigger && !trigger.disabled && trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
      }
    };
    composer?.addEventListener('eniloop-shortcut', onShortcut);
    return () => composer?.removeEventListener('eniloop-shortcut', onShortcut);
  });
  const parsed = parseAgentRequest(value);
  const waitingForIssue = !remote && !chatting && !!parsed.number && projectLoading;
  const blocked = waitingForIssue || pending || !value.trim() || (remote ? !machine?.online || value.trim().startsWith('/') || value.length > threadTextMaxChars : !model || (!chatting && !parsed.number && !parsed.instructions));
  const modelPicker = (remote ? machine?.snapshot.models?.length : models.length) ? <ModelPicker className="home-model-picker" models={remote ? machine!.snapshot.models!.map(item => ({ id: item.id, name: item.name })) : models.map(name => ({ id: name, name: modelLabel(name), provider: name.includes('/') ? name.split('/')[0] : undefined, icon: <ProviderLogo name={name}/> }))} value={remote ? (machine?.snapshot.models?.some(item => item.id === remoteModel) ? remoteModel : machine?.snapshot.models?.[0]?.id ?? '') : model} onChange={remote ? setRemoteModel : setModel} disabled={pending}/> : <button type="button" className="composer-select-trigger" disabled>{modelsLoading && !remote ? 'Loading models…' : 'No models available'}</button>;
  return <div className={pending ? 'thread-chat' : 'home-compose'}><div className={pending ? 'thread-ask' : undefined}>
    {pending ? <div className="thread-ask-scroll" role="log"><ThreadPrompt text={pendingPrompt}/><ThinkingReply/></div> : <>
    {beforeComposer}
    {repository ? <ProjectHeading repository={repository} repositories={repositories}
      disabled={pending || remote} onChange={switchRepository}/> : <h1>New chat</h1>}
    {repository && <p className="home-lede">Describe a task for the agent, or switch to Chat mode.</p>}
    </>}
    <div className="home-prompt" onKeyDown={event => { if (!remote && !chatting && !pending && isAgentModeShortcut(event)) { event.preventDefault(); setAgentMode(current => nextAgentMode(current)); } }}>
    <div className="composer-box">
      <label htmlFor="home-issue" className="sr-only">{chatting ? 'Chat message' : 'Describe a task'}</label>
      <ComposerField id="home-issue" value={pending ? '' : value} onChange={setValue} onSubmit={() => !blocked && void submit(value)} issues={remote || chatting ? [] : issues} files={remote || chatting ? [] : files} repository={repository?.name ?? ''} disabled={pending} describedBy="issue-help" placeholder={pending ? 'Send a follow-up…' : remote ? 'Describe a task for this machine' : chatting ? 'Ask anything' : 'Ask anything. # issues, @ files'}/>
      <p id="issue-help" className="sr-only">{chatting ? 'Type a message to start a chat.' : remote ? 'Uses the workspace selected in the machine’s CLI.' : <>Describe a task or type # to select an issue, @ to mention a file, or Shift+Tab to switch agent mode</>}</p>
      <div className="composer-bar">
        {repository && <div className="composer-mode" role="group" aria-label="Mode">
          <button type="button" aria-pressed={chatting} disabled={pending || remote} onClick={() => setMode('chat')}>Chat</button>
          <button type="button" aria-pressed={!chatting} disabled={pending} onClick={() => setMode('agent')}>Agent</button>
        </div>}
        <span className="composer-spacer"/>{modelPicker}
        <button type="button" className="composer-send" disabled={blocked} aria-label="Send message" title="Send message" onClick={() => void submit(value)}><ArrowUp size={18} aria-hidden="true"/></button>
      </div>
    </div>
    {repository && <div className="composer-foot">
      <MachinePicker machines={machines} value={destination} disabled={pending} onChange={value => { setDestination(value); if (value !== 'e2b') setMode('agent'); }}/>
      <span className="composer-spacer"/>
      {!remote && !chatting && <AgentModePicker mode={agentMode} disabled={pending} onChange={setAgentMode}/>}
    </div>}
    {!models.length && !remote && !modelsLoading && <p className="notice" role="alert">{chatting ? 'No chat models available.' : 'No tool-capable models available.'} Check the SIE connection.</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {!remote && !chatting && projectLoading && /[#@]/.test(value) && <p className="composer-hint" role="status">Loading issues and files…</p>}
    </div>
  </div>{!pending && children}</div>;
}

function ProjectHeading({ repository, repositories, disabled, onChange }: Pick<Props, 'repositories'> & {
  repository: NonNullable<Props['repository']>;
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
