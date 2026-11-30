# EniLoo design system

Status: initial design specification, based on the [interface research](reports/EniLoo%20interface%20design%20research.md) and [product brief](readme.md). This defines the first prototype; it does not describe an implemented or usability-tested interface.

## 1. Design direction

EniLoo is a quiet engineering workspace for understanding an agent run and deciding what to do next. Its signature experience is a continuous, inspectable chain: ticket → implementation → checks → feedback → proposed improvement → replay → approval.

Use a light-first neutral interface with a restrained indigo accent, compact aligned lists, readable evidence, and explicit action labels. Familiar developer-tool interactions should make the workflow easy to learn. Brand expression comes through proportion, typography, language, and precision.

### Principles

- Put the next decision first. Prioritize blocked runs, review requests, and improvements awaiting approval.
- Keep evidence beside the claim it supports. Let users inspect the exact source without losing their place.
- Separate observation from interpretation. Explain uncertainty and missing evidence in plain language.
- Reveal detail progressively. Start with results; expand logs, diffs, and provenance on demand.
- Preserve context. Keep ticket, PR, commit, and run identity visible while users investigate.
- Make authority explicit. Approval of a future workflow improvement and merging a PR are separate actions.

Avoid decorative charts, oversized metric cards, gradients, glass effects, emoji icons, all-monospace interfaces, and nested cards around every paragraph. Display measurements only when backed by real data; clearly label synthetic demo content.

## 2. Color tokens

Use semantic tokens in components. Do not scatter raw colors through individual screens. These values define the initial light theme; a dark theme is deferred until tested on the same populated run.

| Token | Value | Use |
| --- | --- | --- |
| `color.canvas` | `#F8FAFC` | Application background |
| `color.surface` | `#FFFFFF` | Main work surfaces, menus, dialogs |
| `color.surface-subtle` | `#F1F5F9` | Sidebar, table headings, code background |
| `color.text` | `#0F172A` | Titles and primary content |
| `color.text-secondary` | `#475569` | Supporting prose and metadata |
| `color.text-muted` | `#64748B` | Low-priority text on white or canvas only |
| `color.border-subtle` | `#E2E8F0` | Structural separators; never the sole control boundary |
| `color.border-control` | `#64748B` | Input boundaries and meaningful UI outlines |
| `color.accent` | `#4338CA` | Primary buttons, links, selected navigation text |
| `color.accent-hover` | `#3730A3` | Primary action hover |
| `color.accent-pressed` | `#312E81` | Primary action pressed |
| `color.accent-subtle` | `#EEF2FF` | Selected navigation and related emphasis |
| `color.on-accent` | `#FFFFFF` | Text on solid accent surfaces |
| `color.focus` | `#4338CA` | Keyboard focus ring |

Semantic status pairs:

| Meaning | Foreground | Background | Examples |
| --- | --- | --- | --- |
| Successful verification | `#166534` | `#F0FDF4` | Fix verified, expected failure reproduced |
| Attention or uncertainty | `#92400E` | `#FFFBEB` | Clarification needed, inconclusive, stale evidence |
| Failure or destructive action | `#B91C1C` | `#FEF2F2` | Unexpected check failure, replay setup failed |
| Informational progress | `#1D4ED8` | `#EFF6FF` | Running, replay queued |
| Neutral | `#475569` | `#F1F5F9` | Not run, skipped, cancelled, disabled |

Every state includes a written label; color is supplementary. Use dark status foregrounds for text and meaningful icons. Raw test output may show a red failure while its replay interpretation reads “Expected failure reproduced.” Show both explicitly.

## 3. Typography and iconography

Use the native system sans-serif stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. Use `ui-monospace, SFMono-Regular, Consolas, monospace` for code, commands, filenames, and commit identifiers.

| Role | Size / line height | Weight |
| --- | --- | --- |
| Page title | 24 / 32px | 600 |
| Section title | 18 / 26px | 600 |
| Subsection title | 16 / 24px | 600 |
| Evidence and explanatory prose | 16 / 24px | 400 |
| Lists, controls, table cells | 14 / 20px | 400; 500 for labels |
| Secondary metadata | 12 / 18px | 400 |
| Code and logs | 13 / 20px | 400 |

Use sentence case. Avoid uppercase labels, negative tracking on small text, and bold paragraphs. Reserve 12px metadata for nonessential details. Use tabular numerals for durations and comparable counts. Limit narrative evidence to approximately 65–75 characters per line; allow tables and diffs to use the available width.

Use one consistent outline icon set, with 16px icons in rows and 20px icons in major controls. Icons accompany labels unless the action is universally recognizable and has an accessible name. Tooltips supplement labels; they never contain essential instructions.

## 4. Spacing, shape, and layers

| Token family | Values | Application |
| --- | --- | --- |
| Spacing | 4, 8, 12, 16, 24, 32, 48px | Use 8–12px inside controls; 16–24px within sections; 32px between major sections |
| Radius | 4px code; 6px controls; 8px panels and dialogs | Fully rounded shapes only for compact status badges |
| Borders | 1px | Separate regions without heavy framing |
| Control heights | 36px compact; 40px default; 44px touch | Expand icon-button hit areas independently of icon size |
| Row heights | 48px default; 40px compact | Minimum heights; grow for wrapping content |
| Layers | Base 0; sticky 10; popover 20; modal 30; toast 40 | Keep evidence and approval controls below dialogs |

Surfaces are flat. Use borders, spacing, and an overlay scrim to distinguish layers. Avoid decorative shadows. A dialog backdrop may use `rgba(15, 23, 42, 0.32)`.

## 5. Application shell and responsive behavior

- Desktop, 1200px and wider: 224px sidebar; flexible main column; 32px content padding. An optional 360px evidence inspector opens only when requested. If the main content would become narrower than 640px, use an overlay inspector instead.
- Medium, 768–1199px: sidebar becomes a navigation drawer; use 24px content padding. Evidence opens in a dismissible overlay with proper dialog focus handling.
- Narrow, below 768px: use 16px padding, single-column sections, full-width inspector, and at least 44px touch targets. Stack replay comparisons with repeated case labels.
- At 320 CSS pixels and at zoom, preserve all essential actions and information. Keep necessary horizontal scrolling inside code, diff, or table regions rather than the whole page.

Use Loops as the landing page. Sidebar order: Loops, Tickets, Rules; Settings at the bottom. Show the connected repository identity without a switcher in the one-repository MVP. Active navigation uses an accent-tinted background, icon, and stronger text.

Use stable URLs for runs and shareable anchors for evidence and replay sections. Preserve filters and scroll position when returning to a list. Sticky run context and approval controls must not obscure focused elements or consume most of a narrow viewport.

## 6. Page patterns

| Page | Structure and content | Main action |
| --- | --- | --- |
| Loops | Search; Needs attention, Running, All filters; aligned run rows | Open the next run needing a decision |
| Tickets | GitHub issues; requirements and acceptance criteria; linked PRs and past runs in a detail drawer | Run ticket |
| Run details | Persistent identity header; local navigation; task-focused content | Determined by current state |
| Rules | Approved improvements; trigger, scope, version, enabled state, approval history, supporting replay | Inspect or disable a rule |
| Settings → Connections | GitHub access, repository, check configuration, webhook and worker health | Connect or repair access |

Run rows show ticket title and issue number first, followed by execution phase, actionable blocker or outcome, and last update. Dates have an exact timestamp available on focus as well as hover. Do not make the whole row the only navigation mechanism; provide an explicit ticket or run link.

### Run detail layout

The header identifies ticket, run, repository, tested commit, PR, phase, and next action. Prioritize the title and action; group secondary identifiers below them.

Use four local sections: Summary, Changes & checks, Feedback & improvement, Activity. Within Feedback & improvement, use anchored subsections in this order:

1. Linked feedback and affected commit.
2. Observed evidence, likely explanation, and missing evidence.
3. Proposed improvement, exact change, trigger, and scope.
4. Replay results and limitations.
5. Approval decision and its effect on future runs.

Activity is a chronological audit trail of meaningful events. It does not replace check results or diagnosis. Full logs remain collapsed until requested.

## 7. Component contracts

| Component | Required behavior |
| --- | --- |
| Button | One visually primary action per task region. Use explicit verb labels. Pending actions show progress and prevent duplicate submission. |
| Secondary action | Outline for independent alternatives; text action for low-priority navigation. Destructive actions use clear labels and destructive styling. |
| Input | Persistent label, useful hint when needed, inline error tied to the field. Preserve entered values after errors. Placeholder text never substitutes for a label. |
| Filter bar | Search plus a small number of visible filters. Display active filters and offer Clear filters. Preserve state in the URL where useful. |
| Table or list | Consistent alignment; textual statuses; explicit links; visible sorting controls when supported. No essential hover-only actions. |
| Status badge | Icon and concise label. Keep phase, check outcome, replay verdict, and approval in separate labeled fields. |
| Evidence reference | Source type, exact excerpt, author/time where available, commit or file, and link to the original. Open an inspector without resetting the current context. |
| Disclosure | A real button with expanded state. Preview the result or error before the full output. |
| Dialog or drawer | Clear title and close control, keyboard focus containment when modal, Escape dismissal, focus restored to the opener. |
| Toast | Supplementary confirmation only. Important failures and decisions remain visible inline. |
| Code or diff | File and commit identity, copy action, bounded scrolling, textual addition/deletion markers. Offer wrapping for logs. |

## 8. State and evidence semantics

Store and display these as independent dimensions. A single green status must never imply all four succeeded.

| Dimension | Representative labels |
| --- | --- |
| Execution phase | Queued, Implementing, Checking, Awaiting review, Merged, Cancelled |
| Check conclusion | Passed, Failed, Running, Skipped, Cancelled, Not run, Stale |
| Replay verdict | Expected failure reproduced, Fix verified, Failure not caught, Inconclusive, Setup failed, Not run, Stale |
| Improvement approval | Not requested, Awaiting approval, Approved, Rejected, Superseded |

A blocked condition names the reason and recovery action rather than replacing all state with “Failed.” A disabled approved rule remains historically approved; show its separate enabled state.

Diagnosis claims link directly to supporting excerpts. Distinguish contradictory and missing evidence. SIE results appear under Related evidence with their relevance explained; retrieval rank is not a confidence score or proof of causation. Use specific uncertainty such as “Tentative: affected commit is unknown,” without invented confidence percentages.

### Replay comparison

Show the case, expected behavior, baseline result, revised result, tested commit, rule/proposal version, and expandable output. Raw command outcome and interpreted verdict remain distinct.

| Case | Required observation | Interpretation |
| --- | --- | --- |
| Buggy commit with proposed regression test | Fails on the intended assertion | Expected failure reproduced |
| Fixed commit with the same test | Passes | Fix verified |
| Either commit with environment or dependency failure | Test cannot execute correctly | Replay blocked: setup failed |
| Unseen related case for a reusable rule | Related mistake caught or missing question asked | Report expected versus observed behavior |
| Valid change for a reusable rule | Good work proceeds | Report any false block explicitly |

Display exact versions, commands, case provenance, and whether a case was unseen during rule development. When relevant code, test, or proposal changes, mark prior evidence stale. Keep historical results inspectable and require a fresh replay for the new version.

Summaries use explicit denominators, for example “2 of 3 known failures caught; 1 of 1 valid changes allowed.” Label demo samples and avoid generalizing them into reliability or productivity claims.

### Approval

Place the decision beside the replay evidence. Show the exact change, trigger, repository scope, version, limitations, and effect on future runs.

- Main action: **Approve for future runs**.
- Alternative: **Reject improvement**, with a reason captured in the run.
- Separate navigation: **Open PR in GitHub**. Merging stays in GitHub for the MVP.
- Require maintainer permission and a completed, current replay that meets the proposal's stated criteria. Insufficient evidence, failed criteria, and stale or blocked replays show the reason approval is unavailable and a recovery action.
- Record approver, time, and version. Preserve decisions after a rule is disabled or superseded. Authorization is enforced by the backend as well as communicated by the UI.

## 9. Loading, empty, error, and live states

- Initial loading: skeletons preserve layout. Keep existing content visible during refresh and show when it was last updated.
- First use: explain the next real step, such as Connect GitHub or Run your first ticket. Do not populate production with fabricated results.
- Empty filter: explain that nothing matches and offer Clear filters.
- Failure: state what failed, any preserved progress, and a specific recovery action. Distinguish connection errors, check failures, and insufficient evidence.
- Live updates: announce meaningful changes politely without reading every log line. Never steal focus, reorder an active list unexpectedly, or force-scroll evidence being read.
- Logs: Follow live is explicit and can be paused. Restore the user's position when returning from an inspector.
- Long content: allow titles, labels, and diagnosis text to wrap. Truncated identifiers retain a way to inspect and copy the full value.

## 10. Interaction, motion, and accessibility

Target WCAG 2.2 AA. Normal text needs at least 4.5:1 contrast, large text 3:1, and meaningful UI boundaries/icons 3:1. Do not use muted text on tinted surfaces without checking that combination. Color never carries information alone.

All actions work with the keyboard. Use semantic headings, buttons, links, table headers, and form labels. Tabs follow the WAI keyboard pattern; route navigation uses links. Provide a skip link to main content. Focus uses a 2px `color.focus` ring with a 2px surface-colored offset and remains visible around sticky content.

Targets are at least 24×24 CSS pixels, using larger targets by default and 44×44 for touch. Respect browser zoom and text enlargement. Never require dragging, hover, double-click, or animation to reach essential content.

Use 120ms color/opacity transitions for control feedback and 160ms for opening an inspector. Avoid entrance animation on lists, delayed keyboard feedback, continuous decorative movement, and auto-animated live row reordering. Honor reduced motion by removing transforms and using immediate state changes. Motion never delays access to content.

## 11. Writing style

Use short, specific sentences naming the object and action. Prefer “Replay blocked: test fixture unavailable” and “Add the fixture and rerun” over “Something went wrong.” Name the tested commit and distinguish current results from historical results.

Avoid vague labels such as “AI magic,” “Learn,” “Improve,” or “Approve” when the action has a narrower meaning. Use “Proposed verification step,” “Run replay,” and “Approve for future runs.” Explain limitations close to the affected result.

## 12. Validation and implementation order

Build the regression run first, then its successful replay and approval, then an uncertain or blocked case. Extend shared patterns to Loops, Tickets, Rules, and Connections afterward.

Before treating the system as validated:

- Ask maintainers to identify the next action and locate the supporting evidence.
- Verify they distinguish expected test failure from a broken replay, and rule approval from PR merging.
- Exercise original failure, unseen related case, and valid-change comparisons for reusable rules.
- Check keyboard use, focus restoration, contrast, 200% text enlargement, and 320px reflow.
- Inspect long titles, multiple failing checks, disconnected GitHub, delayed updates, empty filters, and stale evidence.
- Confirm no mock result, sample count, or uncertainty statement appears as an established product claim.

The token values and breakpoints are initial implementation defaults. Revise them when populated screens or usability observations expose a problem; preserve the evidence and approval semantics throughout.

## Research references

- [Full EniLoo research brief](reports/EniLoo%20interface%20design%20research.md): rationale and additional sources.
- [Linear custom views](https://linear.app/docs/custom-views): filtered work navigation.
- [GitHub status checks](https://docs.github.com/en/pull-requests/reference/status-checks): distinct check conclusions.
- [Google PAIR: explainability and trust](https://pair.withgoogle.com/guidebook-v2/chapter/explainability-trust/): inspectable evidence and trust calibration.
- [Carbon data tables](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines): comparable rows and progressive disclosure.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and [WAI tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): accessibility requirements and interaction patterns.
