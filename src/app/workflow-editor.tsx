'use client';

import Link from 'next/link';
import { ArrowUp, ArrowUpRight, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { isPostHogTrigger, parseClassifyPolicy, parseIssueLabels, stepLabels, stepOutputs, validateWorkflow, type ClassifyPolicy, type Port, type SavedWorkflow, type Step, type StepType, type Workflow } from '../worker/workflows/workflows.ts';
import type { PostHogIssue } from '../worker/posthog/issues';
import { callPostHog, type PostHogPage } from './posthog-issue-panel';
import { ReactFlowProvider, useReactFlow, useViewport } from '@xyflow/react';
import { Icon } from './sidebar';
import { SieModelBadge } from '../components/sie-model-badge';
import { Tabs } from '../components/ui';
import type { Repository } from '../lib/github';
import { WorkflowCanvas, arrangeSteps, canConnect, nodeWidth, nodeHeight, stepIcons, type StepEdge } from './workflow-canvas';
import { createWorkflowTemplate } from './workflow-templates';
import { useRemoteMachines } from './remote-machines';
import { Dropdown } from '../components/dropdown';

const loops = '/?tab=loops';
const assistantSuggestions = [
  'Plan and implement a GitHub issue, run tests and lint, then open a draft PR.',
  'Run verification and ask a maintainer to review failed checks.',
  'Prepare a regression test from review feedback and request approval.'
];
const stepHints: Record<StepType, string> = {
  trigger: 'Start manually, on a GitHub issue, from a PostHog error, or from a trusted webhook integration.',
  classify: 'Assess a PostHog error with the SIE model. Simple errors continue on pass; the classifier also decides whether a person is needed and whether auto-merge is allowed.',
  'github-issue': 'Create a GitHub issue from the selected PostHog error. When the classifier approves auto-merge, the PR step’s auto-merge label is added to the new issue.',
  agent: 'Give the coding agent instructions for this step. It also receives the last three results from earlier steps on this run’s path.',
  check: 'Commands run in the offline checkout. Exit code zero follows the pass connection.',
  replay: 'Enter the buggy commit SHA, fixed commit SHA, expected failure text, and then the test command, in that order on separate lines.',
  approval: 'Tell the repository maintainer what to review before resuming this run.',
  pr: 'Publish a pull request. Auto-merge requires the specified issue label and a passing verification step. A PostHog classification can also block auto-merge.'
};

const blank = (): Workflow => ({
  name: 'Untitled workflow', description: '', retries: 2, minutes: 30,
  nodes: [{ id: 'issue', type: 'trigger', name: 'GitHub issue', config: '', x: 44, y: 88 }], edges: []
});

function PositionInput({ value, readOnly, onChange }: { value: number; readOnly: boolean; onChange: (value: number) => void }) {
  const [input, setInput] = useState<string>();
  return <input type="number" value={input ?? value} readOnly={readOnly} onBlur={() => setInput(undefined)} onChange={event => {
    const { value, valueAsNumber } = event.currentTarget;
    setInput(value);
    if (Number.isSafeInteger(valueAsNumber)) onChange(valueAsNumber);
  }}/>;
}

type EditorProps = {
  initial?: SavedWorkflow;
  historical: boolean;
  template?: string;
  csrf: string;
  repository?: Repository;
  labels?: string[];
  issues: { number: number; title: string }[];
  sources: { id: string; number: number; title: string | null }[];
  issueError: boolean;
  requestKey: string;
  model?: string;
};

export function WorkflowEditor(props: EditorProps) {
  return <ReactFlowProvider><Editor {...props}/></ReactFlowProvider>;
}

function Editor({ initial, historical, template, csrf, repository, labels, issues, sources, issueError, requestKey, model }: EditorProps) {
  const [saved, setSaved] = useState(initial);
  const [runKey, setRunKey] = useState(requestKey);
  const [sourceMode, setSourceMode] = useState(false);
  const [draft, setDraft] = useState<Workflow>(() => initial ?? (template ? createWorkflowTemplate(template) : undefined) ?? blank());
  const [baseline, setBaseline] = useState(draft);
  const [selected, setSelected] = useState<string>();
  const [panel, setPanel] = useState<'step' | 'settings' | 'run'>();
  const { machines, devices } = useRemoteMachines(panel === 'settings');
  const [assistantOpen, setAssistantOpen] = useState<boolean>();
  const [compact, setCompact] = useState(false);
  const [stepType, setStepType] = useState<StepType>('agent');
  const { zoom } = useViewport();
  const { fitView, zoomIn, zoomOut, screenToFlowPosition } = useReactFlow();
  const [fitRequest, requestFit] = useState(0);
  const [notice, setNotice] = useState<{ messages: string[]; error?: boolean }>();
  const [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState<Workflow>();
  const [appliedProposal, setAppliedProposal] = useState<Workflow>();
  const studio = useRef<HTMLDivElement>(null);
  const assistantId = useId();
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const inspectorClose = useRef<HTMLButtonElement>(null);
  const inspectorTrigger = useRef<HTMLElement | null>(null);
  const [side, setSide] = useState<'step' | 'assistant'>('assistant');
  const assistantEnabled = !historical && (assistantOpen ?? !compact);
  const activeSide = assistantEnabled && (side === 'assistant' || !panel) ? 'assistant' : 'step';
  const showAssistant = activeSide === 'assistant';
  const showAside = showAssistant || !!panel;
  const picked = draft.nodes.find(step => step.id === selected);
  const autoMergeLabel = picked?.type === 'pr' && picked.config.startsWith('auto-merge:') ? picked.config.slice(11) : '';
  const issueLabels = picked?.type === 'github-issue' ? parseIssueLabels(picked.config) : [];
  const classifyPolicy = picked?.type === 'classify' ? parseClassifyPolicy(picked.config) : undefined;
  const triggerKind = picked?.type === 'trigger' ? picked.config.split(':').slice(0, 2).join(':') : '';
  const dirty = draft !== baseline;
  const posthogWorkflow = draft.nodes.some(node => node.type === 'trigger' && isPostHogTrigger(node.config));
  const savedKey = saved ? `${saved.id}:${saved.version}` : '';
  const [posthog, setPosthog] = useState<Omit<PostHogPage, 'issues' | 'hasMore'>>();
  const [posthogErrors, setPosthogErrors] = useState<(PostHogIssue & { offset: number })[]>([]);
  const [posthogNext, setPosthogNext] = useState<number | null>(null);
  const [posthogState, setPosthogState] = useState<'loading' | 'ready' | 'disconnected' | 'failed'>('loading');
  const [posthogProblem, setPosthogProblem] = useState('');
  const [pickedPosthog, setPickedPosthog] = useState<PostHogIssue & { offset: number }>();
  const loadPosthog = useCallback(async (offset: number, scope?: string) => {
    setPosthogState('loading'); setPosthogProblem('');
    if (!offset) setPickedPosthog(undefined);
    try {
      const { issues: found, hasMore, ...source }: PostHogPage = await callPostHog(csrf, { action: 'list', offset, scope, repositoryId: repository?.id });
      setPosthog(source);
      setPosthogErrors(current => [...(offset ? current : []), ...found.filter(issue => issue.status === 'active' && (!offset || !current.some(item => item.id === issue.id))).map(issue => ({ ...issue, offset }))]);
      setPosthogNext(hasMore ? offset + 50 : null);
      setPosthogState('ready');
    } catch (failure) {
      const disconnected = (failure as { status?: number }).status === 404;
      setPosthogState(disconnected ? 'disconnected' : 'failed');
      if (!disconnected) setPosthogProblem(failure instanceof Error && failure.message ? failure.message : 'Please try again.');
    }
  }, [csrf, repository?.id]);
  useEffect(() => {
    if (panel !== 'run' || !posthogWorkflow || !savedKey || dirty || !repository) return;
    void loadPosthog(0);
  }, [panel, posthogWorkflow, savedKey, dirty, repository, loadPosthog]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1050px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (fitRequest) void fitView({ maxZoom: 1 });
  }, [fitRequest, fitView]);

  function toggleAssistant(open: boolean) {
    setAssistantOpen(open);
    setSide(open ? 'assistant' : 'step');
    requestAnimationFrame(() => {
      if (open) document.getElementById(`${assistantId}-prompt`)?.focus();
      else if (compact && inspectorClose.current) inspectorClose.current.focus();
      else assistantToggle.current?.focus();
    });
  }

  function openInspector(next: typeof panel) {
    setPanel(next);
    if (next) {
      setSide('step');
      if (document.activeElement instanceof HTMLElement) inspectorTrigger.current = document.activeElement;
      if (compact) requestAnimationFrame(() => inspectorClose.current?.focus());
    }
  }

  function closeInspector() {
    setPanel(undefined);
    requestAnimationFrame(() => {
      if (compact && assistantEnabled) document.getElementById(`${assistantId}-prompt`)?.focus();
      else inspectorTrigger.current?.focus();
    });
  }

  function change(next: Workflow | ((current: Workflow) => Workflow)) {
    setDraft(next);
    setNotice(undefined);
    setUndo(undefined);
  }

  function updateStep(id: string, fields: Partial<Step>) {
    change(current => ({ ...current, nodes: current.nodes.map(step => step.id === id ? { ...step, ...fields } : step) }));
  }

  function updateClassify(fields: Partial<ClassifyPolicy>) {
    if (!picked || picked.type !== 'classify') return;
    const next = { ...parseClassifyPolicy(picked.config), ...fields };
    updateStep(picked.id, { config: `max_complexity=${next.maxComplexity}\nauto_merge=${next.autoMerge}` });
  }

  function setIssueLabels(labels: string[]) {
    if (!picked || picked.type !== 'github-issue') return;
    updateStep(picked.id, { config: labels.join(', ') });
  }

  function fit() {
    requestFit(count => count + 1);
  }

  function arrange() {
    change({ ...draft, nodes: arrangeSteps(draft) });
    fit();
  }

  function applyProposal(proposal: Workflow) {
    setUndo(draft);
    setAppliedProposal(proposal);
    // The assistant does not choose where a workflow runs; keep the machine the user picked.
    setDraft({ ...proposal, machine: draft.machine, nodes: arrangeSteps(proposal) });
    setSelected(undefined);
    setPanel(undefined);
    setNotice(undefined);
    fit();
    if (compact) toggleAssistant(false);
  }

  function addStep() {
    const id = crypto.randomUUID();
    const canvas = studio.current?.getBoundingClientRect();
    const start = canvas ? screenToFlowPosition({ x: canvas.left + 44, y: canvas.top + 72 }) : { x: 44, y: 72 };
    const x = Math.round(start.x);
    const y = Math.round(start.y);
    let position = { x, y };
    for (let row = 0; row < 10; row++) {
      const candidate = { x, y: y + row * 120 };
      if (draft.nodes.every(step => Math.abs(step.x - candidate.x) >= nodeWidth + 12 || Math.abs(step.y - candidate.y) >= nodeHeight + 12)) {
        position = candidate;
        break;
      }
    }
    change({ ...draft, nodes: [...draft.nodes, { id, type: stepType, name: stepLabels[stepType], config: '', ...position }] });
    selectStep(id);
  }

  function selectStep(id: string) {
    setSelected(id);
    openInspector('step');
  }

  function moveSteps(positions: Map<string, { x: number; y: number }>) {
    if (!draft.nodes.some(step => {
      const next = positions.get(step.id);
      return next && (step.x !== next.x || step.y !== next.y);
    })) return;
    change(current => ({ ...current, nodes: current.nodes.map(step => ({ ...step, ...positions.get(step.id) })) }));
  }

  function validate() {
    const messages = validateWorkflow(draft);
    setNotice(messages.length ? { messages, error: true } : { messages: ['Workflow is valid.'] });
    return !messages.length;
  }

  async function save() {
    if (!validate()) return;
    setSaving(true);
    try {
      const response = await fetch('/api/workflows', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({
          definition: draft, previous: saved && { id: saved.id, version: saved.version },
          repository: repository?.id, installation: repository?.installation,
        })
      });
      if (!response.ok) throw new Error(await response.text());
      const workflow: SavedWorkflow = await response.json();
      setSaved(workflow);
      setBaseline(workflow);
      setDraft(current => current === draft ? workflow : current);
      setUndo(undefined);
      window.history.replaceState(null, '', `${loops}&workflow=${workflow.id}`);
      setNotice({ messages: [`Saved version ${workflow.version}.`] });
    } catch (error) {
      setNotice({ messages: [error instanceof Error ? error.message : 'Unable to save the workflow.'], error: true });
    } finally { setSaving(false); }
  }

  function connect(edge: StepEdge) {
    if (!canConnect(draft, edge)) {
      setNotice({ messages: ['Choose a valid target that does not create a cycle.'], error: true });
      return;
    }
    change(current => ({
      ...current, edges: [...current.edges.filter(item => item.from !== edge.from || item.port !== edge.port), edge]
    }));
  }

  function connectFromInspector(event: FormEvent<HTMLFormElement>, step: Step) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const port = form.get('port') as Port, to = String(form.get('target'));
    if (to) connect({ from: step.id, to, port });
  }

  return <div className="workflow-editor" data-side={showAside ? 'open' : 'closed'}>
    <div className="workflow-main" inert={compact && showAside}>
      <div className="workflow-editor-head">
        <div><Link href={loops} onClick={event => { if (dirty && !window.confirm('Leave without saving workflow changes?')) event.preventDefault(); }}>← Loops</Link>
          <div className="workflow-model-title">
            {model && (!historical || draft.nodes.some(node => node.type === 'agent')) && <SieModelBadge model={model}/>}
            <h1>{draft.name || 'Untitled workflow'}</h1>
          </div>
          <span className="muted">{historical ? `Version ${saved?.version} · history` : dirty || !saved ? 'Unsaved draft' : `Saved · v${saved.version}`}</span>
        </div>
        <div className="workflow-actions">
          {saved && <Link href={`/?tab=executions&workflow=${saved.id}`}>Executions</Link>}
          <button className="workflow-quiet" onClick={validate}>Validate</button>
          {!historical && <button onClick={save} disabled={saving || (!!saved && !dirty)}>{saving ? 'Saving…' : 'Save workflow'}</button>}
          <button className="workflow-quiet" aria-expanded={panel === 'run'} onClick={() => {
            if (panel !== 'run') setRunKey(Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join(''));
            openInspector(panel === 'run' ? undefined : 'run');
          }}>Run workflow</button>
          {!historical && <button className="workflow-quiet" ref={assistantToggle} aria-controls={assistantId} aria-expanded={showAssistant} onClick={() => toggleAssistant(!showAssistant)}>AI assistant</button>}
        </div>
      </div>
      {notice && <div className={notice.error ? 'notice workflow-notice' : 'workflow-notice success'} role={notice.error ? 'alert' : 'status'}>
        {notice.messages.map(message => <div key={message}>{message}</div>)}
      </div>}
      <div className="workflow-studio" ref={studio}>
          <WorkflowCanvas workflow={draft} historical={historical} selected={panel === 'step' ? selected : undefined}
            onSelect={selectStep} onConnect={connect} onPositions={moveSteps}/>
          <div className="workflow-toolbar" role="group" aria-label="Canvas tools">
            {!historical && <>
              <Dropdown aria-label="Step type to add" value={stepType} onChange={event => setStepType(event.target.value as StepType)}>
                {Object.entries(stepLabels).filter(([type]) => type !== 'trigger' || !draft.nodes.some(step => step.type === 'trigger')).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
              </Dropdown>
              <button className="workflow-quiet" onClick={addStep} disabled={draft.nodes.length >= 50}>+ Add step</button>
            </>}
            <button className="workflow-quiet" aria-label="Zoom out" onClick={() => void zoomOut()}>−</button>
            <span>{Math.round(zoom * 100)}%</span>
            <button className="workflow-quiet" aria-label="Zoom in" onClick={() => void zoomIn()}>+</button>
            <button className="workflow-quiet" onClick={fit}>Fit</button>
            {!historical && <button className="workflow-quiet" onClick={arrange} disabled={draft.nodes.length < 2}>Arrange</button>}
            <button className="workflow-quiet" aria-expanded={panel === 'settings'} onClick={() => openInspector(panel === 'settings' ? undefined : 'settings')}>Workflow settings</button>
            {undo && <button className="workflow-quiet" onClick={() => { change(undo); setAppliedProposal(undefined); fit(); }}>Undo draft</button>}
          </div>
      </div>
    </div>
    <div className="workflow-side" role="complementary" aria-label="Workflow tools" hidden={!showAside}
      onKeyDown={event => { if (event.key === 'Escape' && showAssistant) toggleAssistant(false); }}>
      {!historical && <div className="workflow-side-header">
        <Tabs label="Workflow tools" value={activeSide} onChange={value => {
          if (value === 'assistant') setAssistantOpen(true);
          setSide(value);
        }} items={[
          ...(panel ? [{ id: 'step' as const, label: 'Step' }] : []),
          { id: 'assistant', label: <><Sparkles size={14} aria-hidden="true"/> Assistant</> }
        ]}/>
        {showAssistant && <button type="button" className="workflow-dismiss" aria-label="Close assistant" onClick={() => toggleAssistant(false)}><X size={17} aria-hidden="true"/></button>}
      </div>}
      <div className="workflow-side-body" hidden={showAssistant}>
          {panel ? <section key={panel === 'step' ? picked?.id : panel} className="workflow-inspector" aria-labelledby="workflow-inspector-title"
            onKeyDown={event => { if (event.key === 'Escape') closeInspector(); }}>
            <div className="workflow-inspector-heading">
              <div>{picked && panel === 'step' && <Icon name={stepIcons[picked.type]}/>}
                <h2 id="workflow-inspector-title">{{ step: 'Step settings', settings: 'Workflow settings', run: 'Run workflow' }[panel]}</h2>
              </div>
              <button ref={inspectorClose} aria-label="Close inspector" className="workflow-dismiss" onClick={closeInspector}>×</button>
            </div>
            {panel === 'step' && picked && <>
              <p>{stepHints[picked.type]}</p>
              <label>Step name<input value={picked.name} maxLength={80} readOnly={historical} onChange={event => updateStep(picked.id, { name: event.target.value })}/></label>
              {picked.type === 'trigger' && <label>Start workflow<Dropdown value={triggerKind} disabled={historical} onChange={event => updateStep(picked.id, { config: event.target.value })}><option value="">Manually</option><option value="github:opened">When a GitHub issue is opened</option><option value="posthog:created">When PostHog creates an issue</option><option value="posthog:issue">From a selected PostHog error</option><option value="webhook:task">When an integration sends a task</option></Dropdown></label>}
              {triggerKind === 'posthog:created' && <p>Connect a PostHog issue-created webhook to this saved workflow to start runs automatically.</p>}
              {picked.type === 'classify' && classifyPolicy && <>
                <label>Maximum complexity
                  <Dropdown value={classifyPolicy.maxComplexity} disabled={historical} onChange={event => updateClassify({ maxComplexity: Number(event.target.value) })}>
                    <option value={1}>1 · Tiny, obvious fix</option><option value={2}>2 · Small, focused fix</option><option value={3}>3 · Moderate change</option><option value={4}>4 · Larger change</option><option value={5}>5 · Complex or risky</option>
                  </Dropdown>
                </label>
                <label className="workflow-check"><input type="checkbox" checked={classifyPolicy.autoMerge} disabled={historical} onChange={event => updateClassify({ autoMerge: event.target.checked })}/> Allow auto-merge when the classifier says no human input is needed</label>
                <p className="muted">Errors above this complexity or needing human input pause for review and do not create a GitHub issue. Complexity asks the model for an integer from 1 to 5.</p>
              </>}
              {picked.type === 'github-issue' && <>
                <label>Labels
                  <Dropdown value="" disabled={historical || !labels?.length || issueLabels.length >= 20 || issueLabels.length === labels.length}
                    onChange={event => setIssueLabels([...issueLabels, event.target.value])}>
                    <option value="" disabled>{!labels ? 'Labels unavailable' : !labels.length ? 'No repository labels' : 'Add a label'}</option>
                    {labels?.filter(label => !issueLabels.includes(label)).map(label => <option key={label} value={label}>{label}</option>)}
                  </Dropdown>
                </label>
                {!!issueLabels.length && <div className="ui-chips" aria-label="Issue labels" role="group">
                  {issueLabels.map(label => <button className="ui-chip" type="button" key={label} disabled={historical} aria-label={`Remove label ${label}`}
                    onClick={() => setIssueLabels(issueLabels.filter(item => item !== label))}>{label} <span aria-hidden="true">×</span></button>)}
                </div>}
                {!historical && <p className="muted">{!repository ? <>Check GitHub App access in <Link href="/?tab=connectors">Connectors</Link> to choose labels.</>
                  : !labels ? 'Unable to load GitHub labels. Refresh to try again.'
                    : !labels.length ? `No labels found in ${repository.name}.` : `Labels from ${repository.name}. The PR’s auto-merge label is added when the classifier approves auto-merge.`}</p>}
              </>}
              {!['trigger', 'pr', 'classify', 'github-issue'].includes(picked.type) && <label>{picked.type === 'check' ? 'Commands' : picked.type === 'replay' ? 'Replay settings' : 'Instructions'}
                <textarea value={picked.config} maxLength={4000} rows={6} readOnly={historical} onChange={event => updateStep(picked.id, { config: event.target.value })}/>
              </label>}
              {picked.type === 'pr' && <>
                <label>Auto-merge issue label
                  <Dropdown value={autoMergeLabel} disabled={historical || (!autoMergeLabel && !labels?.length)}
                    onChange={event => updateStep(picked.id, { config: event.target.value ? `auto-merge:${event.target.value}` : '' })}>
                    <option value="">Disabled</option>
                    {autoMergeLabel && !labels?.includes(autoMergeLabel) && <option value={autoMergeLabel} disabled>
                      {autoMergeLabel}{!historical && labels && ' (unavailable)'}
                    </option>}
                    {labels?.map(label => <option key={label} value={label}>{label}</option>)}
                  </Dropdown>
                </label>
                {!historical && <p className="muted">{!repository ? <>Check GitHub App access in <Link href="/?tab=connectors">Connectors</Link> to select a label.</>
                  : !labels ? 'Unable to load GitHub labels. Refresh to try again.'
                    : !labels.length ? `No labels found in ${repository.name}.` : `Labels from ${repository.name}`}</p>}
              </>}
              <div className="workflow-actions workflow-position">
                {(['x', 'y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()} position
                  <PositionInput value={picked[axis]} readOnly={historical} onChange={value => updateStep(picked.id, { [axis]: value })}/>
                </label>)}
              </div>
              <h3>Connections</h3>
              {draft.edges.filter(edge => edge.from === picked.id).map(edge => <div className="workflow-edge-row" key={edge.port}>
                <span>{edge.port} → {draft.nodes.find(step => step.id === edge.to)?.name}</span>
                {!historical && <button className="workflow-quiet" onClick={() => change({ ...draft, edges: draft.edges.filter(item => item !== edge) })}>Remove</button>}
              </div>)}
              {!draft.edges.some(edge => edge.from === picked.id) && <p>No outgoing connections.</p>}
              {!historical && !!stepOutputs(picked.type).length && draft.nodes.some(step => step.type !== 'trigger' && step.id !== picked.id) &&
                <form key={picked.id} onSubmit={event => connectFromInspector(event, picked)}>
                  <label>Output<Dropdown name="port">{stepOutputs(picked.type).map(port => <option key={port}>{port}</option>)}</Dropdown></label>
                  <label>Connect to<Dropdown name="target" required defaultValue=""><option value="" disabled>Select a step</option>{draft.nodes.filter(step => step.type !== 'trigger' && step.id !== picked.id).map(step => <option key={step.id} value={step.id}>{step.name}</option>)}</Dropdown></label>
                  <button className="workflow-quiet">Connect steps</button>
                </form>}
              {!historical && <button className="workflow-delete workflow-quiet" onClick={() => {
                change({ ...draft, nodes: draft.nodes.filter(step => step.id !== picked.id), edges: draft.edges.filter(edge => edge.from !== picked.id && edge.to !== picked.id) });
                setSelected(undefined); setPanel(undefined);
              }}>Delete step</button>}
            </>}
            {panel === 'settings' && <>
              <label>Workflow name<input value={draft.name} maxLength={80} readOnly={historical} onChange={event => change({ ...draft, name: event.target.value })}/></label>
              <label>Description<textarea value={draft.description} maxLength={300} rows={3} readOnly={historical} onChange={event => change({ ...draft, description: event.target.value })}/></label>
              <label>Retries after an execution error<input type="number" value={draft.retries} min={0} max={2} readOnly={historical} onChange={event => change({ ...draft, retries: Number(event.target.value) })}/></label>
              <label>Time limit per attempt (minutes)<input type="number" value={draft.minutes} min={1} max={30} readOnly={historical} onChange={event => change({ ...draft, minutes: Number(event.target.value) })}/></label>
              <label>Run on<Dropdown value={draft.machine ?? ''} disabled={historical} onChange={event => change({ ...draft, machine: event.target.value || undefined })}>
                <option value="">Cloud sandbox</option>
                {draft.machine && !devices.some(device => device.id === draft.machine) && <option value={draft.machine}>Saved machine · not connected</option>}
                {devices.filter(device => !device.shelved || device.id === draft.machine).map(device => {
                  const allowed = machines.some(machine => machine.device_id === device.id && machine.online && machine.snapshot.workflows === true);
                  return <option key={device.id} value={device.id}>{device.name}{!device.online ? ' · offline' : allowed ? '' : ' · workflows off'}</option>;
                })}
              </Dropdown></label>
              {draft.machine && <p>Every step runs on that computer, including repository install scripts. Turn it on there with /settings workflows on.</p>}
              {historical && <Link href={`${loops}&workflow=${saved?.id}`}>Open latest version</Link>}
            </>}
            {panel === 'run' && (!saved || dirty ? <p>Save your changes before starting a run.</p>
              : !repository ? <p>Check GitHub App access in <Link href="/?tab=connectors">Connectors</Link> to choose an issue.</p>
              : posthogWorkflow ? <>
                <p>{repository.name} · v{saved.version}</p>
                {!posthogErrors.length && posthogState === 'loading' ? <p role="status">Loading PostHog errors…</p>
                  : posthogState === 'disconnected' ? <p>Connect PostHog in <Link href="/?tab=connectors">Connectors</Link> to choose an active error.</p>
                  : posthogState === 'failed' ? <p role="alert">Unable to load PostHog errors. {posthogProblem} <button type="button" className="workflow-quiet" onClick={() => loadPosthog(0)}>Try again</button></p>
                  : !posthogErrors.length ? <p role="status">No active PostHog errors found. {posthogNext !== null && <button type="button" className="workflow-quiet" onClick={() => loadPosthog(posthogNext, posthog?.scope)}>Load more</button>}</p>
                  : <form method="post" action="/api/runs">
                    <input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="repository" value={repository.id}/>
                    <input type="hidden" name="request_key" value={runKey}/><input type="hidden" name="workflow" value={saved.id}/>
                    <input type="hidden" name="workflow_version" value={saved.version}/>
                    <input type="hidden" name="posthog_scope" value={posthog?.scope ?? ''}/>
                    <input type="hidden" name="posthog_offset" value={pickedPosthog?.offset ?? 0}/>
                    <label>PostHog error<Dropdown name="posthog_issue" required value={pickedPosthog?.id ?? ''} onChange={event => setPickedPosthog(posthogErrors.find(issue => issue.id === event.target.value))}>
                      <option value="" disabled>Select an active PostHog error</option>
                      {posthogErrors.map(issue => <option key={issue.id} value={issue.id}>{issue.name} — {issue.description.slice(0, 80) || 'No description'}</option>)}
                    </Dropdown></label>
                    {posthogNext !== null && <button type="button" className="workflow-quiet" disabled={posthogState === 'loading'} onClick={() => loadPosthog(posthogNext, posthog?.scope)}>{posthogState === 'loading' ? 'Loading…' : 'Load more PostHog errors'}</button>}
                    {posthog?.host && posthog?.projectId && <p className="muted">PostHog project {posthog.projectId} · the classifier runs before any GitHub issue is created.</p>}
                    <button disabled={!pickedPosthog}>Start run</button>
                  </form>}
              </> : issueError ? <p role="alert">Unable to load GitHub issues. Refresh and try again.</p>
              : !issues.length && !sources.length ? <p>No open issues or previous executions found in {repository.name}.</p>
              : <form method="post" action="/api/runs">
                <input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="repository" value={repository.id}/>
                <input type="hidden" name="request_key" value={runKey}/><input type="hidden" name="workflow" value={saved.id}/>
                <input type="hidden" name="workflow_version" value={saved.version}/>
                <p>{repository.name} · v{saved.version}</p>
                {!!sources.length && !!issues.length && <label>Start from<Dropdown value={sourceMode ? 'feedback' : 'issue'} onChange={event => setSourceMode(event.target.value === 'feedback')}>
                  <option value="issue">Open issue</option><option value="feedback">Feedback on an execution</option>
                </Dropdown></label>}
                {sources.length && (sourceMode || !issues.length) ? <>
                  <label>Previous execution<Dropdown name="source_run" required defaultValue=""><option value="" disabled>Select an execution</option>{sources.map(source =>
                    <option key={source.id} value={source.id}>Run #{source.id} · {source.title || `Issue #${source.number}`}</option>)}</Dropdown></label>
                  <label>Feedback<textarea name="feedback_notes" maxLength={2000} rows={4} placeholder="Your feedback, a colleague's comments, or a GitHub review or issue link"/></label>
                  <p className="muted">Write your own feedback or paste what someone told you. You can also add a GitHub link.</p>
                </> : <label>Open issue<Dropdown name="issue" required defaultValue=""><option value="" disabled>Select an issue</option>{issues.map(issue =>
                  <option key={issue.number} value={issue.number}>#{issue.number} {issue.title}</option>)}</Dropdown></label>}
                <button>Start run</button>
              </form>)}
          </section> : null}
      </div>
      {!historical && <WorkflowAssistant hidden={!showAssistant} id={assistantId} csrf={csrf} appliedProposal={appliedProposal} onApply={applyProposal}/>}
    </div>
  </div>;
}

function WorkflowAssistant({ hidden, id, csrf, appliedProposal, onApply }: {
  hidden?: boolean;
  id: string;
  csrf: string;
  appliedProposal?: Workflow;
  onApply: (proposal: Workflow) => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [proposal, setProposal] = useState<Workflow>();
  const [submitted, setSubmitted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);

  async function generate(value: string) {
    const message = value.trim();
    if (!message || busy) return;
    if (body.current) body.current.scrollTop = 0;
    setSubmitted(message);
    setPrompt('');
    setBusy(true); setError(''); setProposal(undefined);
    try {
      const response = await fetch('/api/workflows/draft', { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: message });
      if (!response.ok) throw new Error(await response.text());
      setProposal(await response.json());
    } catch (error) {
      setError(error instanceof Error && error.message ? error.message : 'Unable to generate a draft.');
      setPrompt(current => current || message);
    }
    finally { setBusy(false); }
  }

  return <section id={id} hidden={hidden} className="workflow-assistant" aria-label="Workflow assistant">
    <div className="workflow-assistant-body" ref={body}>
      {!submitted && <>
        <p>Describe a workflow to draft its steps and review them before applying.</p>
        <div className="workflow-suggestions">
          {assistantSuggestions.map(suggestion => <button key={suggestion} type="button" className="workflow-suggestion" onClick={() => {
            setPrompt(suggestion);
            field.current?.focus();
          }}>{suggestion}<ArrowUpRight size={14} aria-hidden="true"/></button>)}
        </div>
      </>}
      {submitted && <p className="workflow-assistant-message">{submitted}</p>}
      {busy && <p className="muted" role="status">Drafting workflow…</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      {proposal && <div className="workflow-proposal">
        <h3 aria-live="polite">{proposal.name}</h3>
        <p>{proposal.description}</p>
        <ol>{proposal.nodes.map(step => <li key={step.id}>
          <strong>{step.name}</strong><span>{stepLabels[step.type]}</span>
          {step.config && <details><summary>{step.type === 'check' ? 'View commands' : 'View instructions'}</summary>
            <pre>{step.config}</pre>
          </details>}
        </li>)}</ol>
      </div>}
    </div>
    <div className="workflow-assistant-footer">
      {proposal && <div className="workflow-assistant-review">
        {appliedProposal === proposal ? <span role="status">Draft applied</span>
          : <button type="button" onClick={() => onApply(proposal)}>Apply to canvas</button>}
      </div>}
      <form className="composer-box workflow-assistant-form" onSubmit={event => { event.preventDefault(); void generate(prompt); }}>
        <label htmlFor={`${id}-prompt`} className="sr-only">Describe a workflow</label>
        <div className="composer-field"><textarea ref={field} id={`${id}-prompt`} rows={2} maxLength={2000} value={prompt}
          onChange={event => setPrompt(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Describe a workflow…"/></div>
        <div className="composer-bar">
          <span className="composer-hint">Shift + Enter for a new line</span>
          <button type="submit" className="composer-send" disabled={busy || !prompt.trim()} aria-label="Generate workflow" title="Generate workflow">
            {busy ? <LoaderCircle className="workflow-assistant-spinner" size={18} aria-hidden="true"/> : <ArrowUp size={18} aria-hidden="true"/>}
          </button>
        </div>
      </form>
    </div>
  </section>;
}
