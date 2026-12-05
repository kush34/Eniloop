# Feedback loop: how review feedback improves the workflow

Decided 2026-12-05. Read this before working on feedback, proposals, replay, approval or rules.

## Flow

```
Workflow run → PR → human feedback (PR review, comment or bug report)
  → feedback linked to the run (source URL, affected commit or "unknown")
  → agent writes a proposal, saved as a numbered version (v1, v2, …)
  → user approves or rejects one exact version (who, when, reason for a rejection)
  → approved: the rule change becomes a new version of a rule in the Rules tab
  → the next run follows the enabled rules
```

## A proposal has two parts

1. **Rule change (always):** a title and instructions that change how the agent works.
   Example: the review says "the code is fine, but use more unit tests" → the rule says
   "Add unit tests for every new or changed function."
2. **Regression test (optional):** only when the feedback reports a bug.

## Approval

- **Bug feedback (has a test):** approval is blocked on the server unless the replay
  passed: the test fails on the buggy commit and passes on the fixed one. A replay
  that is missing, failed or out of date blocks approval.
- **Habit feedback (rule only):** nothing can be replayed, so approval needs no replay.
  The user reviews the rule text and decides.

## Applying rules

- An approved proposal adds a new version to `approved_rules`. It keeps the source run,
  who approved it, when, and the replay summary if there was one.
- The worker must add the enabled rules for the repository to the agent's instructions
  on every run. This is not built yet: the worker does not read `approved_rules` today.

## Status (2026-12-05)

- Built: feedback linking; the regression test proposal with numbered versions
  (`regression_proposals`); the feedback and proposal on the run page.
- Not built: the rule-change part of the proposal, replay, approve and reject,
  approval blocking, and adding rules to the agent's instructions.
