# Tasks

## Two-day focus: regression loop end to end

### Day 1 morning — finish open work
- [x] Test the GitHub events, delivery deduplication, publish and worker changes. Fix any failures.
- [ ] Apply `src/worker/db/migrate-github-deliveries.sql` and verify webhook deduplication against a real delivery.
- [x] Commit the GitHub events, delivery deduplication, publish and worker changes.
- [ ] Choose the demo repository and one real bug that passed existing CI.

### Day 1 afternoon — feedback and proposal
- [x] Feedback: link a PR review comment or bug report to a run, with its source URL and the affected commit (store "unknown" if it can't be identified).
- [x] Save each proposal as a numbered version with a rule change. Include a regression test only for bug feedback.
- [x] Show the feedback and proposal on the run page.

### Day 2 morning — replay
- [x] Run the proposed test on the buggy commit; it must fail on the intended check.
- [x] Run it on the fixed commit; it must pass.
- [x] Store the commands, output, commits and result for each case. Show "setup failed" and "inconclusive" separately from "failure reproduced".
- [x] Mark the replay out of date when the proposal or commits change.

### Day 2 afternoon — approval and rule
- [x] Approve or reject one exact proposal version; record who and when, and the reason for a rejection.
- [x] Require a passing, current replay on the server for proposals with a regression test. Allow rule-only proposals to be approved without a replay.
- [x] Turn an approved proposal into a versioned rule in the Rules tab and load enabled rules on new runs.

### Day 2 evening — demo
- [ ] Run the full flow against a real GitHub App and sandbox: ticket → PR → feedback → proposal → replay → approval → rule applied on the next run.
- [ ] Write short demo notes, including one blocked or uncertain case.

## Later
- [x] Show a toast when a workflow completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [x] Play a sound when a thread completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [ ] Set up CI for WiseMon and protect `main` with required passing checks and up-to-date branches. Verify auto-merge waits for CI and blocks failed checks.
- [x] Add a standalone diff viewer for run commits and pull requests. Parse the stored unified diff into files, hunks and numbered lines, and show collapsible per-file changes compared with the pinned default branch (main by default).
- [ ] Add a PR button to the thread footer (next to Settings, Executions and Tickets in `thread-panel.tsx`), like T3 Code. It lists the pull requests created from runs with their GitHub state (open, merged, checks) and lets a maintainer merge one from the app. The merge is checked on the server: maintainer only, CSRF token, PR head SHA unchanged, and GitHub confirms before the thread shows "Merged". Reuse the checks in `src/worker/github/publish.ts`.
- [ ] Add a Limits button to the thread footer that shows the user's usage limits. There are no limits yet, so show them as unlimited (∞) for now.
- [ ] Show a toast for thread actions: when a thread is settled or unsettled, snoozed or un-snoozed (`thread-preferences.tsx`). Include an Undo action where it makes sense.
- [ ] Extend the existing linked completion toast to workflows awaiting approval or ending in failure. Use the same Settings toggle in `completion-notifications.tsx`.
- [x] Add manual refresh for run details and use persisted run status in both the execution list and run page.
- [x] Show the CI workflows triggered on a run's PR in the run detail page: each GitHub Actions check with its status (passed, failed, running) and duration, linking to the workflow run. Refresh with the run timeline.
- [x] Add a blue Merge button to the run detail header, after Copy logs, like T3 Code. Use the same server-checked merge as the thread footer PR button (maintainer only, CSRF token, head SHA unchanged, GitHub confirms).
- [x] Link the Repository and Issue values in the run Details panel to GitHub.
- [x] Let an `@bot` mention in a GitHub comment trigger work. The webhook accepts issue and PR conversation comments and inline PR review comments. `@bot #workflow-name` runs that saved workflow; without a tag the agent investigates or applies the requested changes on the same PR. Only maintainers, de-duplicated per comment, with the result posted back to the conversation. Assignment triggers, submitted review events, ordered PR follow-ups, and cross-run workflow suggestions remain open.
- [x] Post run results to the GitHub issue or PR conversation using the GitHub App installation token, with duplicate replies suppressed.
- [ ] Reply in the originating inline PR review thread using GitHub's review-comment reply API. Verify that a real GitHub App installation can post both conversation results and inline replies with Issues and Pull requests write access.
- [ ] Verify on Vercel that a long standalone coding run resumes across worker invocations in the same attempt and reaches a terminal status in Executions.
