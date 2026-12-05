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

Feedback may also be the run owner's own observations or a colleague's comments
relayed as text, including feedback given in conversation. The run owner can share
the feedback link for a finished, issue-linked workflow run with a colleague who
signs in and connects the same GitHub repository. The resulting follow-up appears
in both the original owner's and submitter's run lists. The form records the submitter and an optional name for the person
being quoted. Feedback is not collected automatically from conversations or other
services. A GitHub link can supply a source URL and,
where identifiable, the affected commit. Otherwise those fields are "unknown".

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
- The worker adds enabled rules for the repository to the agent's instructions on new runs.

## Status (2026-12-05)

- Implemented: feedback linking, numbered rule and optional test proposals, replay,
  approval and rejection, and applying enabled rules on new runs. Real GitHub and
  sandbox end-to-end verification remains necessary.
