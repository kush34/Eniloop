# Make EniLoo clear enough to trust

EniLoo should feel like a quiet engineering workspace whose central task is **understanding a run and deciding what to do next**. Start with a compact list of runs needing attention, then give each run a stable page connecting the ticket, PR, checks, feedback, proposed improvement, replay, and decision. Its distinctive feature should be the clarity of that evidence chain. A restrained visual system will support it: neutral surfaces, readable typography, aligned rows, and color reserved for actions and meaningful states. This research supports those interaction principles; the exact theme, dimensions, and page boundaries below are design proposals to validate with maintainers. No EniLoo usability testing has been conducted yet.

## Put the next decision ahead of dashboard metrics

Linear provides useful precedents for filtered work views and configurable issue lists. GitHub provides a precedent for moving between issue context, changed files, individual comments, and review decisions. These patterns suggest borrowing familiar navigation and inspection behaviors, while giving EniLoo its own structure around replay and improvement approval. They do not establish that copying either product’s full interface would work here. ([Linear display options](https://linear.app/docs/display-options), [Linear custom views](https://linear.app/docs/custom-views), [GitHub reviewing changes](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request))

For the one-repository MVP, make **Loops the landing page**. A separate Overview would repeat much of its information before there is enough activity to support useful trends. Put Connections under Settings, with a visible repository identity in the sidebar. Avoid a repository switcher with only one option. The primary navigation can remain Tickets, Loops, and Rules, with Settings beneath them.

| Page | Recommended contents | Primary action |
|---|---|---|
| Loops — home | Needs attention, Running, and All filters; searchable rows showing ticket, phase, blocker or result, and last update | Open the run needing a decision |
| Tickets | GitHub issue list, requirements, acceptance criteria, linked PRs and prior runs; details in a drawer initially | Run ticket |
| Run details | Persistent context, checks, feedback, diagnosis, proposed change, replay, and approval | Changes with the run’s state |
| Rules | Approved improvements, scope, trigger, version, supporting replay, and enabled state | Inspect or disable a rule |
| Settings → Connections | GitHub connection, repository access, configured check commands, webhook and worker status | Connect or repair access |

Rows should prioritize the issue title and the information that changes the next action. A run needing clarification should say so directly; a generic Failed label is insufficient. Preserve list filters and scroll when users inspect a ticket and return. Give run pages durable URLs so a maintainer can share an exact decision context.

Do not introduce productivity percentages or “bugs prevented” charts without actual measurement. The demo can show a small, explicitly labeled case set: known failures caught, missed failures, and valid changes allowed, with denominators. This is evidence about those cases, not a general reliability claim.

## Keep one run coherent while revealing detail on demand

The run page should retain a compact header with ticket title, run identifier, repository, tested commit, draft PR link, current phase, and next action. Under it, use four local sections: **Summary**, **Changes & checks**, **Feedback & improvement**, and **Activity**. Keep feedback, diagnosis, proposal, replay, and approval together inside Feedback & improvement, using anchored subsections rather than five additional top-level tabs. This preserves the causal chain while allowing the other sections to remain focused.

As a proposed desktop starting point, use a roughly 224-pixel sidebar, a flexible main column, and an evidence inspector that opens only when requested. Avoid a permanently squeezed three-column screen. Run rows benefit from horizontal alignment; diagnosis benefits from a comfortable reading width; replay benefits from a comparison table. The layout should change with the task rather than wrapping every section in the same card.

Begin each failure with a plain-language result: what failed, which command or condition was involved, and what action is available. Put full logs behind disclosure controls. Vercel’s documented build-error workflow illustrates the value of an error summary before expanded logs, including failures that happen before build output exists. ([Vercel build troubleshooting](https://vercel.com/docs/deployments/troubleshoot-a-build))

The diagnosis needs three clearly labeled parts: **Observed evidence**, **Likely explanation**, and **Missing evidence**. A material claim should open the exact supporting issue excerpt, review comment, diff line, or check output. The inspector should identify its source, author, time, file or commit, and the excerpt used. Related items retrieved through SIE belong under Related evidence; retrieval relevance must not be presented as proof of causation.

Microsoft’s human-AI guidance warns that explanations can increase trust and over-reliance. Google PAIR similarly emphasizes helping users calibrate trust and understand relevant data sources. Consequently, EniLoo should make explanations inspectable and correctable, rather than polishing generated reasoning into an apparently authoritative narrative. Prefer “Tentative: the report does not identify the affected commit” to an uncalibrated confidence percentage. ([Microsoft HAX explanation guidance](https://www.microsoft.com/en-us/haxtoolkit/guideline/make-clear-why-the-system-did-what-it-did/), [Google PAIR explainability and trust](https://pair.withgoogle.com/guidebook-v2/chapter/explainability-trust/))

## Make replay prove a specific claim before approval

Keep **execution phase, check outcome, replay verdict, and approval status separate**. GitHub distinguishes success, failure, cancellation, skipping, and other conclusions; a skipped job can still permit merging. A green CI badge therefore cannot establish that the original requirement was met or that the proposed improvement catches its failure. Relevant results must identify the commit tested, and stale results must remain visibly stale. ([GitHub status checks](https://docs.github.com/en/pull-requests/reference/status-checks), [GitHub required-check troubleshooting](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks))

For a regression test, show the claim and both observations together:

| Replay case | Expected behavior | Clear result wording |
|---|---|---|
| Buggy commit | New test fails on the intended assertion | Expected failure reproduced |
| Fixed commit | Same test passes | Fix verified |
| Either commit cannot execute the test | No conclusion about the bug | Replay blocked: setup failed |

This is an essential semantic detail: **a failing test on the buggy commit is the desired evidence**. Red output alone can make a successful reproduction look like a failed experiment. Show the underlying test status alongside the interpretation, command, assertion, commit, and expandable output. A dependency installation crash does not count as catching a regression.

For reusable clarification or verification rules, show the original failure, an unseen related failure, and a valid change. Compare expected behavior with baseline and revised results, including whether the rule blocked good work. LangSmith’s documented experiment comparisons provide a useful precedent for explicit baselines, row-level inspection, and viewing regressions alongside improvements. ([LangSmith experiment comparisons](https://docs.langchain.com/langsmith/compare-experiment-results))

Above the table, use a bounded statement such as “2/3 known failures caught; 1/1 valid changes allowed,” with the case set clearly labeled as a demo sample. Preserve Not run, Inconclusive, Infrastructure failure, and Stale states. Changing a proposal or relevant commit should invalidate the old replay’s applicability rather than silently retaining a successful verdict.

The approval area should name the exact change, trigger, scope, version, replay evidence, and remaining limitations. Its main action is **Approve for future runs**; PR merging remains **Open PR in GitHub**. Those actions must never share an ambiguous Approve label. Record who approved which version and allow an approved rule to be disabled. Do not add enterprise governance layers before the MVP needs them.

Blocked actions need a reason and a recovery path: “Replay blocked: test fixture unavailable. Add the fixture and rerun.” Insufficient evidence needs different wording from a technical execution failure. Actionable recovery and clear system authority align with Google PAIR’s guidance for graceful failure. ([Google PAIR errors and failure](https://pair.withgoogle.com/guidebook-v2/chapter/errors-failing/))

## Use visual restraint without sacrificing readability

The recommended initial aesthetic is **light-first, neutral, and precise**, with one restrained indigo accent. This is a creative direction, not a finding that light themes outperform dark ones. Dark-first is a credible alternative for teams working primarily in dark IDEs. Compare both on the same populated run before committing; preserve semantic tokens so theme changes do not alter meaning.

| Element | Proposed starting point |
|---|---|
| Typography | System sans; 14px table text, 15–16px evidence prose, 24–28px page titles |
| Technical text | Monospace for code, commands, and commit identifiers |
| Spacing | 4, 8, 12, 16, 24, and 32px scale |
| Density | 40–48px list rows; desktop controls approximately 36–40px high |
| Surfaces | Neutral page and panel backgrounds, subtle separators, minimal nesting |
| Shape | Consistent 6–8px corners, without decorative shadows |
| Color | Accent for action and selection; semantic colors accompanied by labels and icons |

These are prototype values to test. Carbon’s data-table guidance supports consistent row sizing and search/filter toolbars, with progressive disclosure for details; it does not establish one optimal density for EniLoo. Avoid KPI-card walls, decorative charts, all-monospace text, tiny gray metadata, and gradients used to signal “AI.” Brand can live in proportion, language, and a few precise details. ([Carbon data tables](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines))

Accessibility is part of this visual standard. WCAG 2.2 specifies 4.5:1 contrast for ordinary text, 3:1 for large text and relevant non-text UI, keyboard operation, visible focus, and information beyond color alone. It also covers text resizing, reflow, status messages, and minimum pointer-target requirements with defined exceptions. Start with readable text and generous targets rather than retrofitting them after the compact layout is finished. ([WCAG 2.2](https://www.w3.org/TR/WCAG22/))

Use semantic tables for comparable records and proper tab behavior for local sections. A visible ticket link should work independently of hover or double-click. On narrower screens, collapse the sidebar, stack the evidence inspector beneath the main content, and change side-by-side replay views into clearly labeled sequential sections. Necessary table or diff scrolling should stay inside its region. ([WAI tables](https://www.w3.org/WAI/tutorials/tables/), [WAI tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/))

Live execution should not move the user’s reading position. Announce meaningful changes, such as one failed check, rather than every log line; offer Follow live for logs. Use subtle feedback transitions, respect reduced-motion preferences, and avoid decorative entrance animation in repeated operational tasks. ([Primer motion guidance](https://primer.style/accessibility/design-guidance/motion-and-animation/))

## Design the risky decisions first, then expand

Begin with three populated run states: a regression that passed CI, a replay ready for approval, and a blocked or uncertain diagnosis. Establish what the maintainer must understand and do in each. Sketch the run header, evidence inspection, replay comparison, and approval language before polishing colors. Once those relationships work, create the small token system and build one high-fidelity run page. Then extend its patterns to the Loops queue, Tickets, Rules, and Connections. Finish with a clickable prototype that links the entire ticket-to-improvement journey.

Test the prototype with a small initial group of maintainers—four to six is a practical proposed starting round, not statistical validation. Ask them to find the blocked run, explain why CI missed the regression, identify whether the replay actually tested the failure, and describe exactly what approval changes. Record mistaken decisions and difficulty locating evidence, then revise the design. Include keyboard and assistive-technology use where possible; user evaluation complements standards checks. ([WAI involving users](https://www.w3.org/WAI/test-evaluate/involving-users/))

The highest-priority redesign triggers are confusion between expected test failure and replay failure, uncertainty about which commit was tested, and accidental confusion between rule approval and PR merging. Check long titles, multiple failed checks, delayed updates, disconnected GitHub, empty filters, zoom, and narrow layouts before expanding the feature set.

EniLoo’s visual quality will be judged most strongly at those decision points. A maintainer should be able to say what happened, what supports the explanation, what remains unknown, and what their next click authorizes. If the prototype makes those answers easy, the restrained aesthetic has served its purpose.
