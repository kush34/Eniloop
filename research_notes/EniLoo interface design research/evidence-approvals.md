# Evidence, replay, and approval UX

## How should EniLoo present evidence and uncertainty?

### Takeaway
Build a compact decision workspace around observable evidence. Explain conclusions locally and disclose gaps; avoid making generated explanations look like proof.

### Cited Findings
- Microsoft recommends accessible explanations for AI actions, but warns that explanations themselves can increase trust and encourage over-reliance. It identifies local explanations, example-based explanations, and what-if explanations as available patterns. — [Microsoft HAX guideline 11](https://www.microsoft.com/en-us/haxtoolkit/guideline/make-clear-why-the-system-did-what-it-did/)
- Google PAIR advises calibrating trust, exposing relevant data sources, focusing explanation on what users need to decide, and progressively disclosing detail. Numerical confidence can be difficult to interpret and should be tested with the audience. — [Google PAIR: Explainability and Trust](https://pair.withgoogle.com/guidebook-v2/chapter/explainability-trust/)

### Inferences
- Recommended run header: issue title; repository; original PR; tested commit; present state; next required action. A compact relationship line connects ticket → run → PR → feedback → proposal → replay, each item navigable.
- Diagnosis should have three distinct parts: **Observed evidence**, **Likely explanation**, and **Missing evidence**. Link each material claim to an exact review comment, issue excerpt, diff line, or check output. Use short excerpts with an expandable source inspector rather than many floating cards.
- Show the artifacts used by SIE under **Related evidence**. Say why each item is relevant in plain language and identify repository and source. Retrieval relevance is not causal proof or confidence in the diagnosis.
- Use uncertainty labels such as **Supported**, **Tentative**, and **Unable to determine**, accompanied by concrete reasons. Do not invent an “87% confidence” badge without calibrated measurement. Permit maintainers to correct an attribution and record their explanation.
- Evidence drawer: source URL, author, timestamp, file/line or commit, snapshot excerpt, and whether the evidence supports or contradicts the claim. Preserve the snapshot used for the decision if the source later changes.

### Gaps
- These sources support trust calibration, not EniLoo's particular layout. Exact terminology and source-inspector usability require prototype testing with maintainers.

## How should replay results demonstrate an improvement?

### Takeaway
Use a baseline comparison with inspectable cases. Keep repository CI, failure reproduction, and improvement evaluation separate.

### Cited Findings
- LangSmith's comparison view supports experiment comparison, filters, compact/full/diff modes, counts of improvements and regressions, and row-level panels with side-by-side traces. A selected source experiment defines the comparison baseline. — [LangSmith comparison documentation](https://docs.langchain.com/langsmith/compare-experiment-results)
- GitHub status checks report repository-defined conditions. Check details can include logs, tests, annotations, and code-line links. Conclusions distinguish success, skipped, neutral, cancelled, timed out, and failed; skipped jobs can permit merging. — [GitHub status checks](https://docs.github.com/en/pull-requests/reference/status-checks)
- Required checks must apply to the relevant latest commit; older results do not meet that requirement. GitHub distinguishes checks on a PR head from those on a test merge commit. — [GitHub troubleshooting required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)

### Inferences
- Recommended **Replay** tab: a short verdict above an outcome table, then expandable diffs and logs. Show baseline/revised workflow versions and commit hashes. A green “CI passed” badge must never imply the original requirement was satisfied.
- For regression tests, show two explicit rows: **Buggy commit: fails for expected reason** and **Fixed commit: passes**. An environment setup crash does not count as catching the bug. Show command, assertion, expected outcome, actual outcome, and duration.
- For reusable rules, show original failure, an unseen related failure, and a valid change. Columns: case, expected behavior, baseline result, revised result, evidence. Distinguish **caught mistake**, **missed mistake**, **allowed valid change**, and **blocked valid change**.
- Report denominators: “2/3 known failures caught; 1/1 valid changes allowed.” Separate unseen cases from the original development case. Clearly label a small demo sample; do not imply general reliability.
- Preserve **Not run**, **Inconclusive**, **Infrastructure failure**, and **Stale** states. When the proposal or relevant commit changes, mark the former replay stale rather than silently keeping its successful verdict.

### Gaps
- No inspected source establishes a universal minimum case count or accuracy threshold for approving coding-agent rules. EniLoo's three-case scheme comes from its product brief and needs later expansion.

## How should approval and blocked actions work?

### Takeaway
Make the maintainer's decision specific: what changes, where it applies, what was tested, and what remains uncertain.

### Cited Findings
- Google PAIR recommends actionable paths forward after failure, feedback opportunities alongside both erroneous and apparently correct output, and enough context for users to resume control. It also warns about confusion when connected systems have unclear authority. — [Google PAIR: Errors and Graceful Failure](https://pair.withgoogle.com/guidebook-v2/chapter/errors-failing/)

### Inferences
- Approval panel includes exact proposal diff/version, trigger, repository scope, replay summary, unresolved limitations, and **Approve for future runs** / **Request changes**. Place it next to the supporting evidence. Persist approver, decision time, approved version, and rationale.
- Keep PR merge approval and future-workflow approval distinct. MVP PR action is **Open PR in GitHub**; EniLoo records the merge after confirmation.
- Use a steady action area whose available action follows state: **Run ticket**, **Review PR**, **Run replay**, **Review improvement**. Avoid several competing filled buttons.
- Blocked example: “Replay blocked: test fixture unavailable. Add the fixture and rerun.” Include the unmet condition and recovery action. Keep cancellation, rejection, execution failure, and insufficient evidence distinct.
- Approved lessons need visible scope, version, evidence, and disable/revert controls; editing an approved proposal creates a new reviewable version.

### Gaps
- Approval policies, role definitions, and thresholds are product decisions. Research does not justify a complex enterprise governance system for the hackathon MVP.
