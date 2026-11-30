# EniLoo

**Workflow** — Engineering teams turn tracker tickets into pull requests and use review feedback and regressions to improve future runs.\
**Input** — A GitHub issue, a connected repository, and feedback from a PR review or linked bug report.\
**Action** — EniLoo implements the ticket, runs checks, opens a draft PR, and proposes an improvement when something goes wrong.\
**Proof** — Repository checks verify the implementation. A replay shows whether the proposed improvement catches the original failure.

## The idea

EniLoo is a web app for engineering teams that use coding agents. When a reviewer catches a mistake or a merged PR causes a regression, EniLoo traces the problem back to the ticket, PR, and checks. It proposes a specific change, verifies it against the original failure, and asks a maintainer to approve it for future runs.

## How it works

1. **Run a ticket.** Connect GitHub and select an issue. A cloud worker delegates implementation to a coding agent in an isolated checkout, runs repository checks, and opens a draft PR.
2. **Review and merge.** A maintainer reviews and merges the PR after required checks pass. EniLoo updates the ticket after GitHub confirms the merge.
3. **Capture feedback.** Link a review comment or regression report to the original run. EniLoo uses the ticket, diff, and check results to explain what contributed. It records uncertainty when the evidence falls short.
4. **Replay and approve.** EniLoo tests the proposed improvement against the original case, shows the results, and asks a maintainer to approve the change.

| What went wrong                          | Proposed improvement                                                                   | Evidence it works                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The ticket omitted a requirement         | Clarify the acceptance criteria or add a scoped clarification rule for recurring gaps. | The replay asks the missing question before implementation.                            |
| The agent missed an explicit requirement | Add a verification step tied to that requirement.                                      | The new check catches the missed requirement.                                          |
| The test suite missed a regression       | Add a regression test.                                                                 | The same test fails for the expected reason on the buggy commit and passes on the fix. |

Test reusable rules on a similar case they have never seen and on one valid change. Record whether the rule catches the related mistake and lets good work through.

## Product structure

| Area            | What it owns                                                                      |
| --------------- | --------------------------------------------------------------------------------- |
| **Connections** | Tracker, repository, and CI integrations. GitHub covers all three in the MVP.     |
| **Tickets**     | Requirements, status, linked PRs, and follow-up issues.                           |
| **Loops**       | Workflows and individual runs, including actions, checks, feedback, and replays.  |
| **Rules**       | Triggers, required checks, merge eligibility, and approved workflow improvements. |

Approvals live on the run page. A later version can merge eligible ticket types automatically after human approval and passing checks.

## Hackathon MVP

Use a Next.js dashboard, Postgres for run and job state, and one cloud worker. Start with one GitHub repo, a manual **Run ticket** button, and one page for the PR, checks, feedback, proposal, and replay. Merge through GitHub.

Use [Superlinked Inference Engine (SIE)](https://github.com/superlinked/sie) to rerank related issues, review comments, and approved lessons. Show the evidence used in the diagnosis.

For **Track 2: Agentic Engineering**, demo three real cases, show how each was verified, report how many known failures the revised workflow catches, and include one blocked action or uncertain diagnosis. Lead with a bug that passed CI and show the new test fail on the buggy commit and pass on the fix.

[Entelligence AI Learning Loop](https://www.entelligence.ai/research/self-improving-coding-agents) is a close comparison. It traces review feedback to agent edits and proposes reusable lessons. EniLoo's demo centers on running the original case against a proposed improvement and showing the result before approval.

This README describes the proposed product and demo scope.
