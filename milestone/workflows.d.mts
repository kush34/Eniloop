export const stepLabels: {
  trigger: 'GitHub issue';
  agent: 'Agent';
  check: 'Verification';
  replay: 'Regression replay';
  approval: 'Human approval';
  pr: 'Draft pull request';
};
export type StepType = keyof typeof stepLabels;
export type Port = 'next' | 'pass' | 'fail';
export type Step = { id: string; type: StepType; name: string; config: string; x: number; y: number };
export type Workflow = {
  name: string;
  description: string;
  retries: number;
  minutes: number;
  nodes: Step[];
  edges: { from: string; to: string; port: Port }[];
};
export type SavedWorkflow = Workflow & { id: string; version: number };
export function stepOutputs(type: StepType): Port[];
export function validateWorkflow(value: unknown): string[];
export function parseReplay(config: string): { buggy: string; fixed: string; marker: string; command: string };

type ReplayResult = { commit: string; exitCode: number; excerpt: string };
export type StepResult =
  | { type: 'agent'; summary: string }
  | { type: 'check'; passed: boolean; exitCode: number; excerpt: string }
  | { type: 'replay'; passed: boolean; buggy: ReplayResult; fixed: ReplayResult };
export type StepOutput = { stepId: string; stepName: string } & StepResult;
