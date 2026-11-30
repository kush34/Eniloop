# Developer tool UX patterns

## How should EniLoo organize everyday work?

### Takeaway
Use a compact work queue and predictable list-to-detail navigation. For a single-repository MVP, a separate metrics Overview is unlikely to justify its navigation cost; make Loops the landing page with an attention filter.

### Cited Findings
- Linear lets users group, order, and choose visible issue properties, with list or board layouts and personal or workspace defaults. This is a documented product pattern, not evidence that all customization is beneficial. — [Linear display options](https://linear.app/docs/display-options)
- Linear supports filtered project views representing the current state of work, including at-risk views; its Peek interaction previews items from many lists with the space bar. — [Linear custom views](https://linear.app/docs/custom-views)

### Inferences
- Recommended primary navigation: Tickets, Loops, Rules; put Connections in Settings. For the initial one-repo version, show the repository in the sidebar header without a dropdown that has only one choice.
- Land on Loops with Needs attention, Running, and All filters. Make attention states concrete: replay ready for approval, check failure, clarification required, blocked action. A contextual count is useful when backed by real run state.
- Prefer aligned rows over a dashboard of cards: ticket identifier and title, phase, outcome or blocker, last updated, owner. Show only useful columns at the default width.
- Ticket details can initially open in a drawer, preserving filters and scroll; run details deserve a durable URL and full-width workspace. Provide visible navigation controls before adding keyboard shortcuts.
- Do not build an independent Overview until customers need cross-repository summaries or real aggregate trends. The hackathon's replay results can appear in an explicit demo evidence view or the relevant run, with denominators and case labels. Do not fabricate activity, productivity gains, or percentage improvements.

### Gaps
- No direct user testing or EniLoo usage data exists in this assignment. Navigation choices are hypotheses for a prototype, not validated findings.

## How should reviewers inspect a run without losing context?

### Takeaway
Borrow GitHub's relationship between context, exact artifacts, and review decisions. Retain a persistent run header, and reveal detailed evidence only where needed.

### Cited Findings
- GitHub's review guidance emphasizes understanding linked issue context, reviewing individual files, line comments, and a final review summary. Users can switch unified/split diffs, filter files, and mark files Viewed; changed files become unviewed again. — [GitHub reviewing proposed changes](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request)

### Inferences
- Run header: ticket title, run identifier, repository, tested commit, draft PR link, current phase, and one context-appropriate primary action. Keep the issue and PR accessible throughout.
- Use roughly four local tabs: Summary, Changes & checks, Feedback & improvement, Activity. Seven or eight equal tabs would fragment the learning loop. Within Feedback & improvement, maintain a coherent sequence of feedback → evidence → diagnosis → proposed change → replay → decision.
- Show an immediate result sentence before raw logs: what happened, where, and what action is possible. Details such as full output, retrieved evidence, and execution history can expand in place or in a right inspector.
- Link diagnosis statements to specific review comments, lines, commit versions, and check executions. Keep human feedback and machine inference visually distinguishable through labels and authorship.
- Approval should name the object and consequence: “Approve rule for future runs” differs from “Open PR in GitHub.” If the proposal changes, mark previous replay/approval as outdated rather than silently reusing them. This is a recommended integrity rule inspired by artifact-specific review.
- Use two-column comparisons only where comparison aids a decision, particularly before/after proposal diffs and replay evidence. Avoid a permanently squeezed three-panel layout.

### Gaps
- These official docs establish existing mechanics, not proof that their complete layouts suit EniLoo. Wireframes and task testing must resolve density and tab boundaries.

## How should execution and failure be represented?

### Takeaway
Separate lifecycle, verification outcomes, and next action. A green overall badge must not conceal skipped checks or an inconclusive replay.

### Cited Findings
- GitHub distinguishes checks that are running from completed conclusions including success, failure, cancelled, skipped, neutral, and timed out. A skipped job may report success and not block merging. — [GitHub status checks](https://docs.github.com/en/pull-requests/reference/status-checks)
- Vercel exposes deployment error summaries before expandable build logs; a failure may happen before logs exist, and its UI still presents the error. — [Vercel troubleshooting build errors](https://vercel.com/docs/deployments/troubleshoot-a-build)

### Inferences
- Give the run a phase (Implementing, Checking, Awaiting review) and a separately labeled outcome (Passed, Failed, Inconclusive). Rule approval has its own status. Never equate CI passing, PR merge eligibility, successful replay, and approved improvement.
- A compact timeline should show completed/current/pending steps and timestamps. Do not show fake percentage completion for agent work with unknown duration.
- Failure summaries should name the failed command or unavailable prerequisite, tested commit, and Retry/View logs/Fix connection action as appropriate. Preserve useful status when live streaming disconnects and show last updated time.
- For a successful regression replay, label the buggy-commit failure “Expected failure reproduced” and the fixed-commit pass “Fix verified.” Plain red/green alone is misleading because failure is the desired result on the buggy version.
- Preserve skipped, not run, environmental error, and inconclusive results explicitly. Approval should present unverified cases and affected scope, not just an aggregate score.

### Gaps
- Worker and replay protocols have not yet been specified; the eventual status model must reflect actual backend events and GitHub payloads.
