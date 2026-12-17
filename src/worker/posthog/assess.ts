import type { ChatClient } from '../agent/agent.ts';
import { classifyIssue, type IssueAssessment } from './classifier.ts';
import { fetchPostHogIssues, type PostHogConfig, type PostHogIssue } from './issues.ts';

/** Fetch a page and assess active issues; errors stop the batch rather than producing a positive verdict. */
export async function assessPostHogIssues(config: PostHogConfig, repository: string, client: ChatClient, model: string, fetcher: typeof fetch = fetch): Promise<{ issue: PostHogIssue; assessment: IssueAssessment }[]> {
  const { issues } = await fetchPostHogIssues(config, fetcher);
  const assessments: { issue: PostHogIssue; assessment: IssueAssessment }[] = [];
  for (const issue of issues) {
    if (issue.status !== 'active') continue;
    assessments.push({ issue, assessment: await classifyIssue(issue, repository, client, model) });
  }
  return assessments;
}
