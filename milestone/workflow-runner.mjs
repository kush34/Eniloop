import { parseReplay, validateWorkflow } from './workflows.mjs';

const contextLimit = 3;

// Keep the beginning and end since test runners often report failures at the end.
export function outputExcerpt(value, limit = 1200) {
  const text = value.replaceAll('\0', '').trim();
  if (text.length <= limit) return text;
  const separator = '\n[… output shortened …]\n';
  const head = Math.floor((limit - separator.length) / 2);
  return text.slice(0, head) + separator + text.slice(-(limit - head - separator.length));
}

export async function executeWorkflow(workflow, checkpoint, actions) {
  const errors = validateWorkflow(workflow);
  if (errors.length) throw new Error(errors.join(' '));
  const nodes = new Map(workflow.nodes.map(step => [step.id, step]));
  const edges = new Map(workflow.edges.map(edge => [`${edge.from}:${edge.port}`, edge.to]));
  let id = checkpoint ? checkpoint.next : workflow.nodes.find(step => step.type === 'trigger').id;
  /** @type {import('./workflows.mjs').StepOutput[]} */
  let outputs = (checkpoint?.outputs ?? []).slice(-contextLimit);
  const previousCheck = outputs.findLast(result => result.type === 'check');
  const previousReplay = outputs.findLast(result => result.type === 'replay');
  let workspaceFailed = checkpoint?.workspaceFailed ?? (previousCheck ? !previousCheck.passed : checkpoint?.failed === true && previousReplay?.passed !== false);
  let replayFailed = checkpoint?.replayFailed ?? (previousReplay?.passed === false);
  let verified = checkpoint?.verified === true;

  while (id) {
    await actions.assertActive();
    const step = nodes.get(id);
    let port = 'next';
    /** @type {import('./workflows.mjs').StepResult | undefined} */
    let result;
    const instruction = actions.beginStep ? await actions.beginStep(step) : (await actions.event('step_id', step.id), '');
    await actions.event('step', step.name);
    if (step.type === 'agent') {
      verified = false;
      const summary = await actions.agent(instruction ? { ...step, config: `${step.config}\n\nPS: ${instruction}` } : step, outputs);
      result = { type: 'agent', summary: outputExcerpt(summary, 800) };
    } else if (step.type === 'check') {
      const { exitCode, output, unchanged } = await actions.check(step);
      workspaceFailed = exitCode !== 0;
      verified = !workspaceFailed && unchanged !== false;
      result = { type: 'check', passed: !workspaceFailed, exitCode, excerpt: outputExcerpt(output) };
      port = workspaceFailed ? 'fail' : 'pass';
    } else if (step.type === 'replay') {
      const { passed, buggy, fixed } = await actions.replay(step);
      replayFailed = !passed;
      result = { type: 'replay', passed, buggy, fixed };
      port = replayFailed ? 'fail' : 'pass';
    } else if (step.type === 'approval') {
      await actions.pause(step, { approval: step.id, next: edges.get(`${id}:next`) ?? null, workspaceFailed, replayFailed, outputs, ...(verified ? { verified: true } : {}) });
      return 'paused';
    } else if (step.type === 'pr') {
      if (workspaceFailed || replayFailed) {
        await actions.event('error', 'The draft pull request was blocked because verification failed.');
        return 'failed';
      }
      if (await actions.publish(step, verified) === false) return 'failed';
    }
    if (result) outputs = [...outputs, { stepId: step.id, stepName: step.name, ...result }].slice(-contextLimit);
    id = edges.get(`${id}:${port}`);
  }
  return workspaceFailed || replayFailed ? 'failed' : 'completed';
}

export async function replayRegression(config, runAt) {
  const { buggy, fixed, marker, command } = parseReplay(config);
  const before = await runAt(buggy, command);
  const after = await runAt(fixed, command);
  const passed = typeof before.exitCode === 'number' && before.exitCode > 0 && before.exitCode < 126 &&
    before.output.includes(marker) && after.exitCode === 0;
  return {
    passed,
    buggy: { commit: buggy, exitCode: before.exitCode, excerpt: outputExcerpt(before.output, 550) },
    fixed: { commit: fixed, exitCode: after.exitCode, excerpt: outputExcerpt(after.output, 550) }
  };
}
