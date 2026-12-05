# Tasks

## Two-day focus: regression loop end to end

### Day 1 morning — finish open work
- [ ] Run the tests for the uncommitted GitHub events, delivery deduplication, publish and worker changes. Fix any failures.
- [ ] Apply `milestone/migrate-github-deliveries.sql` and check webhook deduplication against a real delivery.
- [ ] Commit the open changes.
- [ ] Choose the demo repository and one real bug that passed existing CI.

### Day 1 afternoon — feedback and proposal
- [ ] Feedback: link a PR review comment or bug report to a run, with its source URL and the affected commit (store "unknown" if it can't be identified).
- [ ] Proposal: have the agent write a regression test for the feedback and save it as a numbered version.
- [ ] Show the feedback and proposal on the run page.

### Day 2 morning — replay
- [ ] Run the proposed test on the buggy commit; it must fail on the intended check.
- [ ] Run it on the fixed commit; it must pass.
- [ ] Store the commands, output, commits and result for each case. Show "setup failed" and "inconclusive" separately from "failure reproduced".
- [ ] Mark the replay out of date when the proposal or commits change.

### Day 2 afternoon — approval and rule
- [ ] Approve or reject one exact proposal version; record who and when, and the reason for a rejection.
- [ ] Block approval on the server when the replay is missing, failed or out of date.
- [ ] Turn an approved proposal into a rule (existing Rules tab) and confirm the next run picks it up.

### Day 2 evening — demo
- [ ] Run the full flow once: ticket → PR → feedback → proposal → replay → approval → rule applied on the next run.
- [ ] Write short demo notes, including one blocked or uncertain case.

## Later
- [ ] Show a toast when a workflow completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [ ] Play a sound when a thread completes. Add a Settings toggle, enabled by default, to turn it on or off.
- [ ] Set up CI for WiseMon and protect `main` with required passing checks and up-to-date branches. Verify auto-merge waits for CI and blocks failed checks.
- [ ] Add a diff viewer for run commits (do this once all tasks above are done). Parse the stored `diff` event patch (unified git diff) into files, hunks and lines, and show a collapsible per-file view with line numbers and +/− colouring instead of the raw text in `home.tsx` and the `page.tsx` timeline. Write the parser in-house with a test; consider `react-diff-view` later if split view or syntax highlighting is needed.
- [ ] Add a PR button to the thread footer (next to Settings, Executions and Tickets in `thread-panel.tsx`), like T3 Code. It lists the pull requests created from runs with their GitHub state (open, merged, checks) and lets a maintainer merge one from the app. The merge is checked on the server: maintainer only, CSRF token, PR head SHA unchanged, and GitHub confirms before the thread shows "Merged". Reuse the checks in `milestone/publish.ts`.
- [ ] Add a Limits button to the thread footer that shows the user's usage limits. There are no limits yet, so show them as unlimited (∞) for now.
- [ ] Show a toast for thread actions: when a thread is settled or unsettled, snoozed or un-snoozed (`thread-preferences.tsx`). Include an Undo action where it makes sense.
- [ ] Show a toast when a workflow needs input (awaiting approval) as well as when it completes or fails, with a link to the thread. This extends the existing completion toast task above and `completion-notifications.tsx`; use the same Settings toggle.
- [ ] Let an `@bot` mention in a GitHub comment trigger workflows. Today the webhook (`src/app/api/webhooks/github/route.ts`) only handles `issues` with action `opened`, and the only trigger is `github:opened:<repo>:<installation>` (`milestone/github-events.ts`). Subscribe the GitHub App to Issue comment events with comment read access, accept `issue_comment` `created`, and ignore the bot's own comments. Add a mention trigger (e.g. `github:mention:<repo>:<installation>`) in the workflow editor and dispatch by trigger type. Start with running every mention-triggered workflow on the repo, and consider `@bot run <workflow>` to pick one. Require the workflow owner and the commenter to be maintainers, de-duplicate on the comment ID, and pass the comment text to the agent as extra instructions. Add tests and update `docs/SETUP.md`.
