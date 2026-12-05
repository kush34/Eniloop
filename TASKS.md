# Tasks

## Two-day focus: regression loop end to end

### Day 1 morning — finish open work
[ x ] Run the tests for the uncommitted GitHub events, delivery deduplication, publish and worker changes. Fix any failures.
[ ] Apply `milestone/migrate-github-deliveries.sql` and check webhook deduplication against a real delivery.
[ x ] Commit the open changes.
[ ] Choose the demo repository and one real bug that passed existing CI.

### Day 1 afternoon — feedback and proposal
- [x] Feedback: link a PR review comment or bug report to a run, with its source URL and the affected commit (store "unknown" if it can't be identified).
- [x] Proposal: have the agent write a regression test for the feedback and save it as a numbered version.
- [x] Show the feedback and proposal on the run page.

### Day 2 morning — replay
- [x] Run the proposed test on the buggy commit; it must fail on the intended check.
- [x] Run it on the fixed commit; it must pass.
- [x] Store the commands, output, commits and result for each case. Show "setup failed" and "inconclusive" separately from "failure reproduced".
- [x] Mark the replay out of date when the proposal or commits change.

### Day 2 afternoon — approval and rule
- [x] Approve or reject one exact proposal version; record who and when, and the reason for a rejection.
- [x] Block approval on the server when the replay is missing, failed or out of date.
- [x] Turn an approved proposal into a rule (existing Rules tab) and confirm the next run picks it up.

### Day 2 evening — demo
- [ ] Run the full flow once: ticket → PR → feedback → proposal → replay → approval → rule applied on the next run.
- [ ] Write short demo notes, including one blocked or uncertain case.

## Later
- [x] Show a toast when a workflow completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [x] Play a sound when a thread completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [ ] Set up CI for WiseMon and protect `main` with required passing checks and up-to-date branches. Verify auto-merge waits for CI and blocks failed checks.
- [x] Add a standalone diff viewer for run commits and pull requests. Parse the stored unified diff into files, hunks and numbered lines, and show collapsible per-file changes compared with the pinned default branch (main by default).
- [ ] Add a PR button to the thread footer (next to Settings, Executions and Tickets in `thread-panel.tsx`), like T3 Code. It lists the pull requests created from runs with their GitHub state (open, merged, checks) and lets a maintainer merge one from the app. The merge is checked on the server: maintainer only, CSRF token, PR head SHA unchanged, and GitHub confirms before the thread shows "Merged". Reuse the checks in `milestone/publish.ts`.
- [ ] Add a Limits button to the thread footer that shows the user's usage limits. There are no limits yet, so show them as unlimited (∞) for now.
- [ ] Show a toast for thread actions: when a thread is settled or unsettled, snoozed or un-snoozed (`thread-preferences.tsx`). Include an Undo action where it makes sense.
- [ ] Show a toast when a workflow needs input (awaiting approval) as well as when it completes or fails, with a link to the thread. This extends the existing completion toast task above and `completion-notifications.tsx`; use the same Settings toggle.
- [ ] Add a manual refresh control for run details so users can fetch the latest logs and status on demand. Ensure the executions list and run page reflect persisted terminal states, so failed or stopped runs do not remain shown as queued.
- [x] Show the CI workflows triggered on a run's PR in the run detail page: each GitHub Actions check with its status (passed, failed, running) and duration, linking to the workflow run. Refresh with the run timeline.
- [x] Add a blue Merge button to the run detail header, after Copy logs, like T3 Code. Use the same server-checked merge as the thread footer PR button (maintainer only, CSRF token, head SHA unchanged, GitHub confirms).
- [ ] Make the Repository and Issue values in the run Details panel clickable links to the GitHub repository and issue or pull request.
- [x] Let an `@bot` mention in a GitHub comment trigger work. The webhook accepts issue and PR conversation comments and inline PR review comments. `@bot #workflow-name` runs that saved workflow; without a tag the agent investigates or applies the requested changes on the same PR. Only maintainers, de-duplicated per comment, with the result posted back to the conversation. Assignment triggers, submitted review events, ordered PR follow-ups, and cross-run workflow suggestions remain open.
- [ ] Reply directly to the GitHub comment that mentioned the bot, including inline PR review threads, using the bot's GitHub App installation credentials. Use the review-comment reply API for inline comments and the regular issue-comment API for conversation comments; verify the App has the required write permissions.
