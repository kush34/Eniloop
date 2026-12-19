'use client';

import { useState } from 'react';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';
import { PromptBox } from '../components/prompt-box';
import { Dropdown } from '../components/dropdown';
import { ThreadPrompt } from './thread-prompt';

export function ThreadSteer({ runId, workflow, csrf, repository, issue, model, status, onChanged }: { runId: string; workflow: SavedWorkflow; csrf: string; repository: string; issue: number | null; model: string; status: string; onChanged: () => void }) {
  const stages = workflow.nodes.filter(node => node.type === 'agent');
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState('');
  const [sending, setSending] = useState<{ text: string; stage: string } | null>(null);
  const pending = !!sending;
  const [notice, setNotice] = useState('');
  const active = ['inspecting', 'awaiting_approval'].includes(status);

  async function submit(prompt: string) {
    if (!active || pending) return;
    const matches = stages.filter(stage => prompt.startsWith(`@${stage.name} `));
    const longest = Math.max(0, ...matches.map(stage => stage.name.length));
    const candidates = matches.filter(stage => stage.name.length === longest);
    const stage = candidates.find(item => item.id === selected) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const text = stage && prompt.slice(stage.name.length + 1).trim();
    if (!stage || !text) { setValue(prompt); setNotice('Select an agent stage and write an instruction after its @name.'); return; }
    setSending({ text, stage: stage.name }); setNotice('');
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, stepId: stage.id, text }) });
      if (!response.ok) throw new Error(await response.text());
      setSelected(''); setNotice(`Instruction queued for ${stage.name}.`); onChanged();
    } catch (error) { setValue(prompt); setNotice(error instanceof Error ? error.message : 'Unable to send the instruction.'); }
    finally { setSending(null); }
  }

  return <div className="home-prompt thread-steer">
    {sending && <ThreadPrompt text={sending.text} status={`Sending to ${sending.stage}…`}/>}
    <label htmlFor="thread-steer">Steer a future agent stage</label>
    <PromptBox value={value} onValueChange={setValue} onSubmit={submit} disabled={!active || pending || !stages.length} efforts={[{ id: 'quick', label: 'Send' }]} placeholder="@stage-name Add an instruction for this run" inputProps={{ id: 'thread-steer', maxLength: 2200, 'aria-describedby': 'thread-steer-help' }} hint={null}/>
    <div className="composer-selects thread-steer-selects">
      <label>Stage<Dropdown aria-label="Agent stage" value={selected} disabled={!active || pending || !stages.length} onChange={event => { const stage = stages.find(item => item.id === event.target.value); setSelected(event.target.value); if (stage) setValue(`@${stage.name} `); }}><option value="">Choose stage</option>{stages.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</Dropdown></label>
      <label>Repository<Dropdown aria-label="Repository" value={repository} disabled><option value={repository}>{repository}</option></Dropdown></label>
      {issue !== null && <label>Issue<Dropdown aria-label="Issue" value={String(issue)} disabled><option value={String(issue)}>#{issue}</option></Dropdown></label>}
      <label>Model<Dropdown aria-label="Model" value={model} disabled><option value={model}>{model || 'Default model'}</option></Dropdown></label>
    </div>
    <p id="thread-steer-help" className="composer-hint">{status === 'queued' ? 'Wait for the workflow to start before sending an instruction.' : !active ? 'This run has finished. Instructions can only be sent to stages that have not started.' : !stages.length ? 'This workflow has no agent stages.' : 'Choose a stage or type @ followed by its name. Instructions apply if that stage runs; run settings cannot be changed.'}</p>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
