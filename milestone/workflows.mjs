export const stepLabels = Object.freeze({
  trigger: 'GitHub issue',
  agent: 'Agent',
  check: 'Verification',
  replay: 'Regression replay',
  approval: 'Human approval',
  pr: 'Draft pull request'
});

export function stepOutputs(type) {
  if (type === 'check' || type === 'replay') return ['pass', 'fail'];
  return type === 'pr' ? [] : ['next'];
}

export function parseReplay(config) {
  const [buggy, fixed, marker, ...command] = config.split(/\r?\n/);
  return { buggy: buggy?.trim(), fixed: fixed?.trim(), marker: marker?.trim(), command: command.join('\n').trim() };
}

// Used by the editor, API, and worker so they agree on what a saved graph can do.
export function validateWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object' || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges)) return ['Invalid workflow.'];
  const { nodes, edges, name, description, retries, minutes } = workflow;
  if (!nodes.length || nodes.length > 50 || edges.length > 100) return ['A workflow must contain 1–50 steps and at most 100 connections.'];
  const errors = new Set();
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof description !== 'string' || description.length > 300) errors.add('Enter a workflow name and keep the description within 300 characters.');
  if (!Number.isInteger(retries) || retries < 0 || retries > 2 || !Number.isInteger(minutes) || minutes < 1 || minutes > 30) errors.add('Set 0–2 retries and a time limit between 1 and 30 minutes.');
  const byId = new Map();
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string' || !/^[\w-]{1,80}$/.test(node.id) || byId.has(node.id) || typeof node.type !== 'string' || !Object.hasOwn(stepLabels, node.type) ||
        typeof node.name !== 'string' || !node.name.trim() || node.name.length > 80 || !Number.isSafeInteger(node.x) ||
        !Number.isSafeInteger(node.y) || typeof node.config !== 'string' || node.config.length > 4000) {
      errors.add('Each step needs a unique ID, supported type, name, configuration, and position.');
      continue;
    }
    byId.set(node.id, node);
    if (node.type === 'trigger' && node.config && !/^(github:opened|webhook:task)(:\d+:\d+)?$/.test(node.config)) errors.add(`“${node.name}” has an invalid trigger.`);
    if (node.type === 'pr' && node.config && !/^auto-merge:[^\r\n:]{1,80}$/.test(node.config)) errors.add(`“${node.name}” has an invalid auto-merge label.`);
    if (['agent', 'check', 'approval'].includes(node.type) && !node.config.trim()) errors.add(`Configure “${node.name}”.`);
    if (node.type === 'replay') {
      const { buggy, fixed, marker, command } = parseReplay(node.config);
      if (!/^[0-9a-f]{40}$/.test(buggy) || !/^[0-9a-f]{40}$/.test(fixed) || buggy === fixed || !marker || !command) {
        errors.add(`“${node.name}” needs distinct full commit SHAs, an expected failure string, and a test command.`);
      }
    }
  }
  const triggers = [...byId.values()].filter(n => n.type === 'trigger');
  if (triggers.length !== 1) errors.add('A workflow needs exactly one GitHub issue trigger.');
  const outputs = new Map();
  for (const edge of edges) {
    const source = byId.get(edge?.from), target = byId.get(edge?.to);
    const key = `${edge?.from}:${edge?.port}`;
    if (!source || !target || source === target || target.type === 'trigger' || !stepOutputs(source.type).includes(edge.port) || outputs.has(key)) {
      errors.add('Connect valid steps using one connection per output. A draft pull request ends its branch.');
    } else outputs.set(key, edge);
  }
  if (triggers.length === 1) {
    const active = new Set(), visited = new Set();
    function visit(id) {
      if (active.has(id)) { errors.add('Connections cannot form a cycle.'); return; }
      if (visited.has(id)) return;
      active.add(id);
      visited.add(id);
      for (const port of stepOutputs(byId.get(id).type)) {
        const next = outputs.get(`${id}:${port}`);
        if (next) visit(next.to);
      }
      active.delete(id);
    }
    visit(triggers[0].id);
    if (visited.size !== byId.size) errors.add('Every step must be reachable from the trigger.');
    if (byId.size === 1) errors.add('Connect at least one step after the trigger.');
  }
  return [...errors];
}
