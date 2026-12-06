export const stepLabels = Object.freeze({
  trigger: 'GitHub issue',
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
  nodes: Step[];
  edges: Edge[];
};
export type SavedWorkflow = Workflow & { id: string; version: number };

export type ReplayResult = { commit: string; exitCode: number; excerpt: string };
export type StepResult =
  | { type: 'agent'; summary: string }
  | { type: 'check'; passed: boolean; exitCode: number; excerpt: string }
  | { type: 'replay'; passed: boolean; buggy: ReplayResult; fixed: ReplayResult };
export type StepOutput = { stepId: string; stepName: string } & StepResult;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isStepType = (value: unknown): value is StepType => typeof value === 'string' && Object.hasOwn(stepLabels, value);

export function stepOutputs(type: StepType): Port[] {
  if (type === 'check' || type === 'replay') return ['pass', 'fail'];
  return type === 'pr' ? [] : ['next'];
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
    if (step.type === 'trigger' && step.config && !/^(github:opened|webhook:task)(:\d+:\d+)?$/.test(step.config)) errors.add(`“${step.name}” has an invalid trigger.`);
    if (step.type === 'pr' && step.config && !/^auto-merge:[^\r\n]{1,80}$/u.test(step.config)) errors.add(`“${step.name}” has an invalid auto-merge label.`);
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
  if (triggers.length !== 1) errors.add('A workflow needs exactly one GitHub issue trigger.');
  for (const edge of edges as unknown[]) {
    const from = isRecord(edge) ? edge.from : undefined, to = isRecord(edge) ? edge.to : undefined, port = isRecord(edge) ? edge.port : undefined;
    const source = typeof from === 'string' ? byId.get(from) : undefined, target = typeof to === 'string' ? byId.get(to) : undefined;
    const key = `${from}:${port}`;
    if (!source || !target || source === target || target.type === 'trigger' || !(stepOutputs(source.type) as unknown[]).includes(port) || outputs.has(key)) {
      errors.add('Connect valid steps using one connection per output. A draft pull request ends its branch.');
    } else outputs.set(key, target);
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
