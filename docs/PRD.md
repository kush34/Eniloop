# EniLoo product requirements

Status: Draft for MVP planning · 30 November 2026

EniLoo helps engineering teams turn GitHub issues into reviewed pull requests and use mistakes to improve future agent runs. Its core promise is an inspectable loop: ticket → implementation → checks → feedback → proposed improvement → replay → maintainer approval.

This PRD develops the proposed scope in [readme.md](readme.md) and the interaction and evidence requirements in [design.md](design.md). There is no application implementation in this repository yet. Requirements below describe intended behavior; implementation choices in the [system diagram](system-diagram.md) remain proposals.

## Problem and users

Coding agents can miss requirements or introduce regressions despite passing existing checks. Review comments and bug reports explain individual mistakes, but teams need a way to connect that feedback to the original run, test a corrective action, and decide whether it should affect later work.

The primary user is a repository maintainer who reviews agent work and controls future workflow changes. An engineer initiates runs and supplies feedback. For the MVP, use existing GitHub repository permissions rather than a separate organization role system.

## Outcome and scope

The MVP must demonstrate that a proposed improvement catches the original failure before a maintainer approves it for future runs. It must also show when evidence is insufficient.

Included:

- One connected GitHub repository; GitHub issues, pull requests, reviews, and checks.
- Manual Run ticket action, isolated cloud execution, repository checks, and a draft PR.
- A run page connecting requirements, commits, changes, checks, feedback, diagnosis, proposal, replay, and approval.
- Three improvement types: clarification rule, requirement verification step, and regression test.
- SIE reranking of related issues, review comments, and approved lessons, with source evidence visible.
- Versioned approval, scoped application to future runs, disablement, and an audit trail.

Deferred: multiple repositories, other trackers, autonomous approval, a general workflow builder, billing, and broad claims about productivity or reliability. Workflow-specific auto-merge is opt-in; other changes require normal GitHub review and merge.

## Main journey

1. A maintainer connects GitHub, selects the repository, and configures executable checks.
2. An engineer chooses an issue and starts a run. EniLoo records the issue and acceptance criteria as a versioned input snapshot.
3. A worker creates an isolated checkout, delegates implementation to a coding agent, records the diff and check outcomes, and opens a draft PR when a reviewable change is ready.
4. A maintainer reviews in GitHub, or an explicitly enabled workflow requests auto-merge for an eligible change after policy and required checks pass. EniLoo reflects GitHub-confirmed merge status.
5. A user links a review comment or regression report to the run. EniLoo shows observations, a likely explanation, supporting excerpts, and missing evidence.
6. EniLoo proposes an exact improvement and runs a replay against the identified failure.
7. A maintainer inspects the results and approves or rejects the specific proposal version. Approved, enabled improvements apply to subsequent matching runs.

## Functional requirements and acceptance criteria

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| F1 | Connect GitHub | Display repository identity, granted access, webhook health, and worker health. Missing access produces a repair action. Only authorized repository users can access runs or trigger writes. |
| F2 | Start a run | Persist issue snapshot, base commit, requested checks, requester, and applied rule versions. Repeated submission with the same request key creates one run. |
| F3 | Execute safely | Use an isolated checkout per attempt; record agent activity, artifacts, commands, and outcomes. A timeout or cancellation preserves evidence and identifies the stopped phase. |
| F4 | Produce reviewable work | Show the diff, tested commit, check names and conclusions, and draft PR link. An empty or unreviewable change explains why no PR was opened. Agent output cannot authorize merging. |
| F5 | Synchronize GitHub | Confirm merge from GitHub before updating ticket state. Duplicate events cause no duplicate actions; delayed events cannot overwrite newer confirmed state. |
| F6 | Capture feedback | Link feedback to source URL, run, and affected commit where known. Unknown attribution remains explicit. Preserve exact supporting excerpts and provenance. |
| F7 | Diagnose with evidence | Separate observed facts, interpretation, and missing or contradictory evidence. Show SIE results as related evidence; relevance rank cannot be presented as causal confidence. |
| F8 | Propose a change | Show exact change, type, trigger, repository scope, version, expected behavior, and replay criteria before execution or approval. Feedback alone cannot activate a rule. |
| F9 | Replay | Record case provenance, commands, environment identity, tested commits, proposal version, expected behavior, raw outputs, and interpreted verdicts. Setup failures cannot count as reproduced product failures. |
| F10 | Approve or reject | Enforce maintainer authorization and completed, current replay criteria on the backend. Record actor, time, exact version, and rejection reason. Changed inputs invalidate approval eligibility for the new version. |
| F11 | Apply approved improvements | New runs snapshot only approved, enabled, matching versions. Disabling a rule affects future runs and preserves historical decisions. If scope or applicability cannot be resolved, block and explain. |
| F12 | Inspect and recover | Provide Loops, Tickets, Rules, and Connections views; stable run links; bounded logs; retry and cancellation where applicable. Retrying retains the original attempt and evidence. |

## Replay and approval contract

For a regression test, run the same proposed test on the buggy commit and the fixed commit. Approval requires failure on the intended assertion on the buggy commit and a pass on the fix. Missing fixtures, dependency failures, and unavailable commits yield a blocked or inconclusive result.

For a reusable clarification or verification rule, compare baseline and revised behavior on the original case, one related case unseen during rule development, and one valid change. Record whether the intended omission was caught and whether valid work was falsely blocked. The proposed MVP gate requires the expected behavior on both failure cases and the valid control; any exception requires revising the proposal and criteria rather than bypassing the gate.

Bind replay evidence to commit, test, proposal, and relevant configuration versions. Changes make the current evidence stale and require replay. Approval activates workflow behavior only; regression tests and other repository changes still require normal GitHub review and merge. A test proposal remains pending activation until GitHub confirms its required repository change is merged.

## State model

Keep execution phase, check conclusion, replay verdict, and approval status independent:

- Execution: Queued → Implementing → Checking → Awaiting review → Merged; cancellation is terminal for the attempt. Record blockers separately with a recovery action.
- Checks: Not run, Running, Passed, Failed, Skipped, Cancelled, Stale.
- Replay: Not run, Expected failure reproduced, Fix verified, Failure not caught, Inconclusive, Setup failed, Stale. A replay contains per-case results and an aggregate gate outcome.
- Approval: Not requested, Awaiting approval, Approved, Rejected, Superseded. Enabled or disabled is a separate rule property.

Failed implementation attempts and PRs closed without merge retain an explicit outcome and their history. Merge status never implies that a later improvement is approved.

## Data and system requirements

Core records: repository connection, ticket snapshot, run, execution attempt, job, PR linkage, check result, evidence reference, diagnosis, improvement version, replay case/result, approval decision, rule activation, and audit event. Each artifact identifies its originating run and relevant commit/version.

Use Next.js for the dashboard and API, Postgres for durable state and jobs, and one cloud worker for the MVP. Keep agent execution and replay outside request handlers. Store large logs and diffs as artifacts with references in Postgres. See [system-diagram.md](system-diagram.md) for component boundaries and flows.

Required operational behavior:

- Durable job leases and bounded retries; interrupted work is recoverable without duplicate PRs or approvals.
- GitHub webhook signature verification, delivery deduplication, and reconciliation after missed events.
- Backend permission checks, encrypted integration credentials, redacted logs, and no integration secrets exposed to agent prompts.
- Treat repository content and retrieved feedback as untrusted input. Tools enforce allowed actions regardless of agent instructions.
- Worker checkout and process isolation, resource limits, and restricted credentials. The concrete sandbox and network policy must be selected before running untrusted repositories.
- Audit external writes, execution attempts, replay results, and approval decisions. Record timestamps and surface stale integration state.
- Keyboard-accessible controls, written status labels, responsive evidence views, and the accessibility targets defined in design.md.

## MVP validation and success measures

Demonstrate three real cases: a missing requirement, a missed explicit requirement, and a regression that passed existing CI. Lead with the regression: show the new test fail for the intended reason on the buggy commit and pass on the fix. Include at least one uncertain diagnosis or blocked action.

Report observed counts with denominators: original failures caught, unseen related failures caught, valid changes allowed, replay setup failures, and approved improvements actually applied to later runs. Capture run/replay duration and reviewer decision time as exploratory measurements. These are demo observations, not established reliability or productivity claims.

Release acceptance:

- A complete ticket-to-draft-PR journey and GitHub-confirmed merge synchronization work on the selected repository.
- Each improvement type has traceable feedback, a versioned proposal, recorded replay, and an approval decision.
- Unauthorized approval, stale replay approval, duplicate webhook delivery, interrupted worker recovery, and rule disablement behave as specified.
- A maintainer can identify the next action, inspect its evidence, and distinguish expected test failure, setup failure, PR merge, and workflow approval.

## Delivery sequence

1. Establish GitHub access, durable run/job records, isolated execution, checks, and a draft PR.
2. Build the regression case end to end: feedback, proposed test, paired replay, approval, and activation.
3. Add clarification and verification proposals, unseen/control cases, and SIE evidence reranking.
4. Complete recovery states, permission enforcement, audit history, and the three-case demo.

## Decisions still needed

- Select the demo repository, representative issues, and reproducible replay fixtures.
- Choose coding-agent provider, worker hosting, sandbox, artifact storage, and credential management.
- Define exact repository check commands, run budgets, timeouts, retention/deletion policy, and deployment targets.
- Decide the representation and enforcement mechanism for clarification and verification rules.
- Confirm the proposed reusable-rule gate with maintainers and define who can change check configuration.

No delivery date, budget, performance SLA, or production security readiness is established by this draft.

## Workflow auto-merge policy

A repository maintainer may opt a workflow into auto-merge for a narrowly defined class of changes, such as approved UI-only paths and labels. Define eligible paths, change scope and required checks explicitly; a label or agent assessment alone is not sufficient. The service evaluates the actual diff and current commit against the approved policy, respects GitHub branch protection and required reviews, and falls back to human review when eligibility is uncertain, checks fail, or policy is unmet. Re-evaluate on changes to the PR or base branch, record the decision and policy version, and only mark merged after GitHub confirms it. No bypass of repository rules.

## Run interruptions, concurrency and feedback

- Clarification: when requirements are unclear, pause the attempt, preserve progress and ask in the thread. Move it to Needs attention; after a response, queue continuation with the answer recorded. Contradictions and cross-repository work require explicit clarification.
- Concurrent work: before starting a run that may overlap active work, identify the related runs and ask the user whether to proceed. If approved, run both in isolated checkouts; recheck current base and merge conflicts before any merge. Detection can miss overlap; do not claim otherwise.
- Workflow feedback: collect attributable worker feedback with links to executions and source comments. Notify the user in-app and surface it in the workflow editor, where they can inspect it and decide whether to update the flow. Feedback does not automatically change or approve a workflow.
- Limits: configure per-workflow retry, elapsed-time and usage or spend limits; snapshot them per run. Stop safely and preserve evidence on reaching a limit, identify the limit and offer an authorized next action. Define units, provider metering and treatment of active operations before implementation.
- Access interruption: pause work and external writes when required access is lost, preserve completed progress and artifacts, and ask an authorized user to restore access. Revalidate user and repository permissions and current state before resuming; never treat a user message as proof of restored access. Restrict artifacts to authorized users even while access is unavailable.
