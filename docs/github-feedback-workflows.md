# GitHub conversations and workflow improvements

This design is partially implemented. For supported GitHub comment commands, see [Setup](SETUP.md). It extends the existing
[feedback loop](feedback-loop.md): individual feedback proposals still contain a
rule change, with a regression test only for bug feedback. A proposal with a test
requires a passing replay before approval.

## 1. Respond to review on the same pull request

- A maintainer mentions the configured bot in a PR conversation, submitted review,
  or inline review comment. The request and its GitHub URL are recorded against
  the originating run, together with the author and affected commit when known.
- As on an issue, `#workflow-name` explicitly selects a workflow. Without that
  tag, the bot follows the person's instructions in the PR conversation. A
  workflow started from a PR operates on that PR; its publishing step updates the
  same branch rather than opening a second PR.
- The worker checks that the sender currently has repository write access, that
  the PR belongs to an Eniloo run, and that the PR and its branch are still
  open and accessible. Bot-authored events are ignored. Feedback is data for the
  agent, not authority to change its tools or permissions.
- Each request becomes an idempotent follow-up job. Follow-ups on a PR run in
  order; the worker checks out the current PR head and applies changes there. It
  verifies the head has not changed before pushing a fast-forward update to the
  same branch. If the head changed, it stops or retries from the new head rather
  than overwriting another contributor's work.
- The worker runs applicable checks and records their results. After the push it
  replies with a concise summary and check status, linking the update to the
  request. It may mention the requester and request their review when requested
  or appropriate; GitHub rejection of a review request is shown as such. A
  failed job reports the failure without claiming changes were made.
- A retry must recover after a push or comment succeeds but acknowledgement is
  lost, without creating duplicate commits or comments. Closed PRs, revoked
  permissions, branch protection, and conflicting updates remain visible as
  actionable failures.

## 2. Start work from an issue

- A maintainer mentions the bot in an open issue with the requested work; an
  explicit assignment to the bot can also start work. The issue and instruction
  are captured as the run input, with the triggering event and requester recorded.
- A mention containing `#workflow-name` selects that workflow. Resolve the name
  within the connected repository and report missing or ambiguous matches instead
  of launching every matching workflow. Pin the selected immutable version and
  the issue's base commit for the run.
- Without a workflow name, start an agent conversation rather than implicitly
  running a workflow. The agent can inspect the issue, supplied examples and
  logs, and repository code, then answer with its findings and uncertainty.
  Investigation must not automatically publish a fix or PR. Preserve the
  conversation and evidence so a later human instruction can ask the agent to
  implement a fix and create a PR. State clearly if a production system or log
  source is inaccessible; do not imply that it was inspected.
- The sender's current repository permissions are checked before enqueueing and
  before external writes. Duplicate webhook deliveries or repeated processing
  of one event create one run; a later distinct instruction is a separate event.
  The resulting PR links back to the issue.

## 3. Learn across workflow runs

- An analysis job examines human review and conversation feedback linked to
  multiple runs of the same workflow, including repeated review rounds and
  stalled or failed runs. It groups related observations while retaining source
  links, authors, workflow versions, PRs, and commit attribution. Missing data,
  contradictory feedback, and uncertainty remain visible; repetition alone is
  not proof of a cause.
- The agent produces a reviewable suggestion: the workflow and versions
  analyzed, the observed pattern and evidence, a proposed explanation, the exact
  workflow changes, and why those changes may help. It also identifies tradeoffs
  and how the change could be evaluated on past cases and future runs.
- The suggested graph is validated with the same validation as a manually saved
  workflow. A maintainer must approve the exact proposal before a new workflow
  version is created. The original version remains available; the proposal does
  not silently change active behavior.
- If the analysis also generates an individual feedback proposal, it follows
  the existing rule and optional regression-test contract. A workflow suggestion
  is not evidence that a regression replay passed and does not approve a rule.

## Integration and verification

The webhook accepts issue-open events, issue and PR conversation comments, and
inline PR comments. The worker supports direct instructions, same-repository issue
references, and explicitly named workflows. It can publish to an existing PR at
its pinned head. Assignment triggers, submitted review events, ordered PR
follow-ups, and cross-run workflow suggestions remain proposed features. Existing saved
workflow versions and manually submitted feedback must remain readable.

Cover event authentication and authorization, duplicate and out-of-order
deliveries, PR head races and retries, review comments on multiple commits,
issue routing ambiguity, evidence attribution, graph validation, and approval
and replay gates. Verify the full path against a real GitHub App and sandbox;
unit tests alone cannot establish GitHub permissions or branch behavior.
