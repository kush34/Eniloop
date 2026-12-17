import { parseReplay, validateWorkflow, type ClassifyResult, type Port, type ReplayResult, type Step, type StepOutput, type StepResult, type Workflow } from './workflows.ts';

const contextLimit = 3;

// Saved when a run pauses for approval. `failed` and `patch` come from older or resumed checkpoints.
export type Checkpoint = {
  approval?: string;
  next: string | null;
  workspaceFailed?: boolean;
  replayFailed?: boolean;
  outputs?: StepOutput[];
  verified?: boolean;
  failed?: boolean;
  patch?: string;
  classification?: ClassifyResult;
};
export type ReplayOutcome = { passed: boolean; buggy: ReplayResult; fixed: ReplayResult };
export interface WorkflowActions {
  assertActive(): Promise<void>;
  event(kind: string, message: string): Promise<void>;
  beginStep?(step: Step): Promise<string>;
  classify(step: Step, upstream: StepOutput[]): Promise<ClassifyResult>;
  createIssue(step: Step, upstream: StepOutput[], classification?: ClassifyResult): Promise<{ number: number; url: string }>;
  agent(step: Step, upstream: StepOutput[]): Promise<string>;
  check(step: Step): Promise<{ exitCode: number; output: string; unchanged?: boolean }>;
  replay(step: Step): Promise<ReplayOutcome>;
  pause(step: Step, checkpoint: Checkpoint): Promise<void>;
  publish(step: Step, verified: boolean, classification?: ClassifyResult): Promise<boolean | void>;
}
export type RunAt = (sha: string, command: string) => Promise<{ exitCode: number; output: string }>;

// Keep the beginning and end since test runners often report failures at the end.
export function outputExcerpt(value: string, limit = 1200): string {
  const text = value.replaceAll('\0', '').trim();
  if (text.length <= limit) return text;
  const separator = '\n[… output shortened …]\n';
  const head = Math.floor((limit - separator.length) / 2);
  return text.slice(0, head) + separator + text.slice(-(limit - head - separator.length));
}

export async function executeWorkflow(workflow: Workflow, checkpoint: Checkpoint | null, actions: WorkflowActions): Promise<'completed' | 'failed' | 'paused'> {
  const errors = validateWorkflow(workflow);
  if (errors.length) throw new Error(errors.join(' '));
  const nodes = new Map(workflow.nodes.map(step => [step.id, step]));
  const edges = new Map(workflow.edges.map(edge => [`${edge.from}:${edge.port}`, edge.to]));
  let id: string | null | undefined = checkpoint ? checkpoint.next : workflow.nodes.find(step => step.type === 'trigger')?.id;
  let outputs: StepOutput[] = (checkpoint?.outputs ?? []).slice(-contextLimit);
  const previousCheck = outputs.findLast(result => result.type === 'check');
  const previousReplay = outputs.findLast(result => result.type === 'replay');
  let workspaceFailed = checkpoint?.workspaceFailed ?? (previousCheck ? !previousCheck.passed : checkpoint?.failed === true && previousReplay?.passed !== false);
  let replayFailed = checkpoint?.replayFailed ?? (previousReplay?.passed === false);
  let verified = checkpoint?.verified === true;
  let classification = checkpoint?.classification;

  while (id) {
    await actions.assertActive();
    const step = nodes.get(id);
    if (!step) throw new Error(`Workflow step ${id} does not exist.`);
    let port: Port = 'next';
    let result: StepResult | undefined;
    const instruction = actions.beginStep ? await actions.beginStep(step) : (await actions.event('step_id', step.id), '');
    await actions.event('step', step.name);
    if (step.type === 'classify') {
      const outcome = await actions.classify(step, outputs);
      classification = outcome;
      result = { type: 'classify', ...outcome };
      port = outcome.pass ? 'pass' : 'fail';
    } else if (step.type === 'github-issue') {
      const created = await actions.createIssue(step, outputs, classification);
      result = { type: 'github-issue', ...created };
    } else if (step.type === 'agent') {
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
      await actions.pause(step, { approval: step.id, next: edges.get(`${id}:next`) ?? null, workspaceFailed, replayFailed, outputs, ...(verified ? { verified: true } : {}), ...(classification ? { classification } : {}) });
      return 'paused';
    } else if (step.type === 'pr') {
      if (workspaceFailed || replayFailed) {
        await actions.event('error', 'The draft pull request was blocked because verification failed.');
        return 'failed';
      }
      if (await actions.publish(step, verified, classification) === false) return 'failed';
    }
    if (result) outputs = [...outputs, { stepId: step.id, stepName: step.name, ...result }].slice(-contextLimit);
    id = edges.get(`${id}:${port}`);
  }
  return workspaceFailed || replayFailed ? 'failed' : 'completed';
}

export async function replayRegression(config: string, runAt: RunAt): Promise<ReplayOutcome> {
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
