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
