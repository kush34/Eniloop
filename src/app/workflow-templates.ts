import type { Workflow } from '../worker/workflows/workflows.ts';

export const softwareTemplates = [
  { id: 'starter', name: 'Issue to draft PR', description: 'Implement an issue, run checks, and open a draft for review.', instruction: 'Inspect the issue and implement the smallest change that meets its acceptance criteria.' },
  { id: 'bug-fix', name: 'Bug fix with regression test', description: 'Fix a reported bug and add a focused test before opening a PR.', instruction: 'Reproduce the reported bug, implement a minimal fix, and add a focused regression test.' },
  { id: 'feature-review', name: 'Feature with human review', description: 'Review an implementation plan before the agent makes changes.', instruction: 'Implement the approved plan and meet the issue acceptance criteria.', review: true },
  { id: 'documentation', name: 'Documentation update', description: 'Update documentation and verify the change before review.', instruction: 'Update the relevant documentation to address the issue. Keep examples accurate and consistent with the repository.' },
  { id: 'posthog-crash', name: 'PostHog crash to fix', description: 'Classify a PostHog error, create a GitHub issue for simple crashes, fix it, and open a draft PR. Pick a PR label to allow auto-merge.', instruction: 'Investigate and fix the PostHog error in the repository. Add or update a focused test that verifies the fix.' },
] as const;

export const businessTemplates = [
  { name: 'WhatsApp sales and negotiation', description: 'Respond to inquiries, negotiate within price limits, and prepare orders.', requires: 'WhatsApp, inventory and payments' },
  { name: 'Appointment booking', description: 'Answer booking requests, offer available times, and send confirmations.', requires: 'Messaging and calendar' },
  { name: 'Lead qualification and quotes', description: 'Collect customer requirements and prepare a quote for approval.', requires: 'Messaging and CRM' },
  { name: 'Customer support and returns', description: 'Look up an order and route return requests for review.', requires: 'Messaging and order management' },
  { name: 'Invoice follow-up', description: 'Check invoice status and follow up on overdue payments.', requires: 'Email and invoicing' },
] as const;

export function createWorkflowTemplate(id: string): Workflow | undefined {
  const template = softwareTemplates.find(item => item.id === id);
  if (!template) return;
  if (template.id === 'posthog-crash') {
    return {
      name: template.name, description: template.description, retries: 2, minutes: 30,
      nodes: [
        { id: 'error', type: 'trigger', name: 'New PostHog issue', config: 'posthog:created', x: 44, y: 88 },
        { id: 'classify', type: 'classify', name: 'Classify error', config: 'max_complexity=2\nauto_merge=true', x: 274, y: 88 },
        { id: 'create-issue', type: 'github-issue', name: 'Create GitHub issue', config: '', x: 504, y: 88 },
        { id: 'implement', type: 'agent', name: 'Implement', config: template.instruction, x: 734, y: 88 },
        { id: 'verify', type: 'check', name: 'Run checks', config: 'npm test', x: 964, y: 88 },
        { id: 'draft-pr', type: 'pr', name: 'Open draft PR', config: '', x: 1194, y: 32 },
        { id: 'review', type: 'approval', name: 'Review classification or checks', config: 'Add the missing context or inspect failed checks, then decide whether to continue.', x: 734, y: 200 },
      ],
      edges: [
        { from: 'error', to: 'classify', port: 'next' },
        { from: 'classify', to: 'create-issue', port: 'pass' },
        { from: 'classify', to: 'review', port: 'fail' },
        { from: 'create-issue', to: 'implement', port: 'next' },
        { from: 'implement', to: 'verify', port: 'next' },
        { from: 'verify', to: 'draft-pr', port: 'pass' },
        { from: 'verify', to: 'review', port: 'fail' },
      ],
    };
  }
  const review = 'review' in template && template.review;
  const workflow: Workflow = {
    name: template.name, description: template.description, retries: 2, minutes: 30,
    nodes: [
      { id: 'issue', type: 'trigger', name: 'GitHub issue', config: '', x: 44, y: 88 },
      ...(review ? [
        { id: 'plan', type: 'agent' as const, name: 'Plan', config: 'Inspect the issue and repository and propose an implementation plan without making changes.', x: 274, y: 88 },
        { id: 'approval', type: 'approval' as const, name: 'Review plan', config: 'Review the proposed plan before implementation.', x: 504, y: 88 },
      ] : []),
      { id: 'implement', type: 'agent', name: 'Implement', config: template.instruction, x: review ? 734 : 274, y: 88 },
      { id: 'verify', type: 'check', name: 'Run checks', config: 'npm test', x: review ? 964 : 504, y: 88 },
      { id: 'draft-pr', type: 'pr', name: 'Open draft PR', config: '', x: review ? 1194 : 734, y: 32 },
      { id: 'review', type: 'approval', name: 'Review failed checks', config: 'Review the check output and decide whether to close this run.', x: review ? 1194 : 734, y: 179 },
    ],
    edges: [
      ...(review ? [{ from: 'issue', to: 'plan', port: 'next' as const }, { from: 'plan', to: 'approval', port: 'next' as const }, { from: 'approval', to: 'implement', port: 'next' as const }] : [{ from: 'issue', to: 'implement', port: 'next' as const }]),
      { from: 'implement', to: 'verify', port: 'next' }, { from: 'verify', to: 'draft-pr', port: 'pass' }, { from: 'verify', to: 'review', port: 'fail' },
    ],
  };
  return workflow;
}
