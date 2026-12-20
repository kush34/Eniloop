export const stepLabels = Object.freeze({
  trigger: 'Trigger',
  classify: 'Classify error',
  'github-issue': 'Create GitHub issue',
  agent: 'Agent',
  check: 'Verification',
  replay: 'Regression replay',
  approval: 'Human approval',
  pr: 'Draft pull request'
});

export type StepType = keyof typeof stepLabels;
export type Port = 'next' | 'pass' | 'fail';
export type Step = { id: string; type: StepType; name: string; config: string; x: number; y: number };
export type Edge = { from: string; to: string; port: Port };
export type Workflow = {
  name: string;
  description: string;
  retries: number;
  minutes: number;
  /** Stable device id of the machine that runs the workflow; empty means the cloud sandbox. */
  machine?: string;
  nodes: Step[];
  edges: Edge[];
};
export type SavedWorkflow = Workflow & { id: string; version: number };

export function isPostHogTrigger(config: string) {
  return /^posthog:(issue|created)(:|$)/.test(config);
}

export type ReplayResult = { commit: string; exitCode: number; excerpt: string };
export type ClassifyPolicy = { maxComplexity: number; autoMerge: boolean };
export type ClassifyResult = {
  verdict: 'suitable' | 'needs_context' | 'unsuitable';
  reason: string;
  missing: string[];
  complexity: number;
  humanInput: 'none' | 'review' | 'required';
  pass: boolean;
  autoMerge: boolean;
};
export type StepResult =
  | { type: 'agent'; summary: string }
  | { type: 'check'; passed: boolean; exitCode: number; excerpt: string }
  | { type: 'replay'; passed: boolean; buggy: ReplayResult; fixed: ReplayResult }
  | ({ type: 'classify' } & ClassifyResult)
  | { type: 'github-issue'; number: number; url: string };
export type StepOutput = { stepId: string; stepName: string } & StepResult;

export const deviceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isStepType = (value: unknown): value is StepType => typeof value === 'string' && Object.hasOwn(stepLabels, value);

export function stepOutputs(type: StepType): Port[] {
  if (type === 'check' || type === 'replay' || type === 'classify') return ['pass', 'fail'];
  return type === 'pr' ? [] : ['next'];
}

export function parseClassifyPolicy(config: string): ClassifyPolicy {
  const policy: ClassifyPolicy = { maxComplexity: 2, autoMerge: true };
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const complexity = /^max_complexity=([1-5])$/.exec(line);
    if (complexity) { policy.maxComplexity = Number(complexity[1]); continue; }
    const auto = /^auto_merge=(true|false)$/.exec(line);
    if (auto) { policy.autoMerge = auto[1] === 'true'; continue; }
    throw new Error('Use max_complexity=1-5 and auto_merge=true|false, one per line.');
  }
  return policy;
}

export function parseIssueLabels(config: string): string[] {
  const labels = config.split(/[\n,]/).map(label => label.trim()).filter(Boolean);
  if (labels.length > 20) throw new Error('Enter at most 20 GitHub labels, separated by commas.');
  for (const label of labels) {
    const control = Array.from(label).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; });
    if (label.length > 80 || control) throw new Error('Each GitHub label must be 1–80 characters on one line.');
  }
  return [...new Set(labels)];
}

export const isWorkflow = (value: unknown): value is Workflow => !validateWorkflow(value).length;

export function parseReplay(config: string): { buggy: string; fixed: string; marker: string; command: string } {
  const [buggy, fixed, marker, ...command] = config.split(/\r?\n/);
  return { buggy: buggy?.trim() ?? '', fixed: fixed?.trim() ?? '', marker: marker?.trim() ?? '', command: command.join('\n').trim() };
}

// Used by the editor, API, and worker so they agree on what a saved graph can do.
export function validateWorkflow(workflow: unknown): string[] {
  if (!isRecord(workflow) || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges)) return ['Invalid workflow.'];
  const { nodes, edges, name, description, retries, minutes } = workflow;
  if (!nodes.length || nodes.length > 50 || edges.length > 100) return ['A workflow must contain 1–50 steps and at most 100 connections.'];
  const errors = new Set<string>();
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof description !== 'string' || description.length > 300) errors.add('Enter a workflow name and keep the description within 300 characters.');
  if (typeof retries !== 'number' || !Number.isInteger(retries) || retries < 0 || retries > 2 || typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 30) errors.add('Set 0–2 retries and a time limit between 1 and 30 minutes.');
  const { machine } = workflow;
  if (machine !== undefined && (typeof machine !== 'string' || (machine !== '' && !deviceId.test(machine)))) errors.add('Choose a connected machine or the cloud sandbox.');
  const byId = new Map<string, Step>();
  for (const node of nodes as unknown[]) {
    if (!isRecord(node) || typeof node.id !== 'string' || !/^[\w-]{1,80}$/.test(node.id) || byId.has(node.id) || !isStepType(node.type) ||
        typeof node.name !== 'string' || !node.name.trim() || node.name.length > 80 || typeof node.x !== 'number' || !Number.isSafeInteger(node.x) ||
        typeof node.y !== 'number' || !Number.isSafeInteger(node.y) || typeof node.config !== 'string' || node.config.length > 4000) {
      errors.add('Each step needs a unique ID, supported type, name, configuration, and position.');
      continue;
    }
    const step: Step = { id: node.id, type: node.type, name: node.name, config: node.config, x: node.x, y: node.y };
    byId.set(step.id, step);
    if (step.type === 'trigger' && step.config && !/^(github:opened|webhook:task|posthog:(issue|created))(:\d+:\d+)?$/.test(step.config)) errors.add(`“${step.name}” has an invalid trigger.`);
    if (step.type === 'pr' && step.config && !/^auto-merge:[^\r\n]{1,80}$/u.test(step.config)) errors.add(`“${step.name}” has an invalid auto-merge label.`);
    if (step.type === 'classify') {
      try { parseClassifyPolicy(step.config); } catch (error) { errors.add(`“${step.name}”: ${error instanceof Error ? error.message : 'Invalid classification policy.'}`); }
    }
    if (step.type === 'github-issue') {
      try { parseIssueLabels(step.config); } catch (error) { errors.add(`“${step.name}”: ${error instanceof Error ? error.message : 'Invalid issue labels.'}`); }
    }
    if (['agent', 'check', 'approval'].includes(step.type) && !step.config.trim()) errors.add(`Configure “${step.name}”.`);
    if (step.type === 'replay') {
      const { buggy, fixed, marker, command } = parseReplay(step.config);
      if (!/^[0-9a-f]{40}$/.test(buggy) || !/^[0-9a-f]{40}$/.test(fixed) || buggy === fixed || !marker || !command) {
        errors.add(`“${step.name}” needs distinct full commit SHAs, an expected failure string, and a test command.`);
      }
    }
  }
  const triggers = [...byId.values()].filter(n => n.type === 'trigger');
  const [trigger] = triggers;
  const outputs = new Map<string, Step>();
  if (triggers.length !== 1) errors.add('A workflow needs exactly one trigger.');
  for (const edge of edges as unknown[]) {
    const from = isRecord(edge) ? edge.from : undefined, to = isRecord(edge) ? edge.to : undefined, port = isRecord(edge) ? edge.port : undefined;
    const source = typeof from === 'string' ? byId.get(from) : undefined, target = typeof to === 'string' ? byId.get(to) : undefined;
    const key = `${from}:${port}`;
    if (!source || !target || source === target || target.type === 'trigger' || !(stepOutputs(source.type) as unknown[]).includes(port) || outputs.has(key)) {
      errors.add('Connect valid steps using one connection per output. A draft pull request ends its branch.');
    } else outputs.set(key, target);
  }
  if (trigger && triggers.length === 1 && !isPostHogTrigger(trigger.config) &&
      [...byId.values()].some(step => step.type === 'classify' || step.type === 'github-issue')) {
    errors.add('Classification and GitHub issue steps need a PostHog error trigger.');
  }
  if (trigger && triggers.length === 1) {
    const active = new Set<string>(), visited = new Set<string>();
    const visit = (step: Step): void => {
      if (active.has(step.id)) { errors.add('Connections cannot form a cycle.'); return; }
      if (visited.has(step.id)) return;
      active.add(step.id);
      visited.add(step.id);
      for (const port of stepOutputs(step.type)) {
        const next = outputs.get(`${step.id}:${port}`);
        if (next) visit(next);
      }
      active.delete(step.id);
    };
    visit(trigger);
    if (visited.size !== byId.size) errors.add('Every step must be reachable from the trigger.');
    if (byId.size === 1) errors.add('Connect at least one step after the trigger.');
  }
  return [...errors];
}
