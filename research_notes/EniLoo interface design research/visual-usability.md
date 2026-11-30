# Visual clarity and accessible operation

## What visual direction and density should EniLoo use?

### Takeaway
Recommend a quiet, light-first engineering workspace with restrained indigo actions, neutral surfaces, strong text, aligned rows, and carefully separated evidence. This is a design proposal, not evidence that light themes are universally superior.

### Cited Findings
- Carbon treats tables as tools for locating resources and supports sorting, search/filter toolbars, and progressive disclosure. Its default row size is 40px, with 32px compact and 48px spacious alternatives; it stresses consistent component sizes. [Carbon data tables](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)
- WCAG requires ordinary text contrast of at least 4.5:1, large text 3:1, meaningful non-text UI contrast 3:1, and information beyond color alone. Text must resize to 200%; reflow generally supports a 320 CSS pixel viewport, with exceptions for genuinely two-dimensional content. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

### Inferences
- Proposed starter tokens: 14px table text, 15–16px evidence prose, 12–13px secondary metadata, 24–28px page titles; system sans throughout and monospace only for code, commands, and commit IDs. Use 1.5 line-height for diagnosis prose. These are starting values to test, not standardized optimal sizes.
- Proposed spacing: 4/8/12/16/24/32px; 40–48px list rows depending on content, 36–40px desktop controls, more generous mobile controls, 6–8px corners. Prefer subtle separators and whitespace over nested cards and shadows. Ensure text scaling expands containers.
- Light-first makes the initial reading-heavy evidence/review screen visually coherent with document-like content; dark-first can fit teams who spend most of their day in dark IDEs and CI consoles. Neither preference proves better usability. Test both on the same populated screen; retain semantic color tokens so a dark option can follow without redesigning the hierarchy.
- Keep most UI neutral. Use the accent for primary actions/selection; green for successful checks, amber for warning/uncertainty, red for failures, neutral for pending/canceled. Every badge has text and an icon. In a replay, an expected failing test on the buggy commit must be labeled “Expected failure reproduced,” so raw red test output is not confused with a failed experiment.
- Favor tables for comparable runs and tickets; reserve open reading sections for diagnosis and proposals. Avoid KPI-card walls, decorative charts, gradient-heavy AI branding, tiny gray text, and all-monospace layouts.

### Gaps
- No consulted source establishes a best theme, font, corner radius, or density for EniLoo. These require testing with the intended maintainers.

## How should navigation, updates, and narrow layouts remain usable?

### Takeaway
Use semantic components and predictable focus. Keep live agent activity informative without moving the reader or turning the page into a constantly changing console.

### Cited Findings
- WAI specifies table header/data relationships with native table markup and recommends captions to identify topics. Visual alignment alone does not convey relationships to assistive technology. [WAI tables tutorial](https://www.w3.org/WAI/tutorials/tables/)
- The APG tabs pattern uses arrow-key navigation within the tab list and Tab to leave it. Automatic activation is recommended only when panels appear without noticeable latency; otherwise use manual activation. [WAI tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
- WCAG requires keyboard operation, visible focus, focus not entirely hidden by sticky content, status updates available to assistive technology without taking focus, and 24×24 CSS pixel pointer targets unless an exception applies. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
- Primer advises intentional, subtle motion; reduced-motion support; avoiding decorative movement; and user control for ongoing animation. [Primer motion guidance](https://primer.style/accessibility/design-guidance/motion-and-animation/)

### Inferences
- Use a stable left sidebar, a readable page header, and one local navigation level. Group run detail into Summary, Changes & checks, Feedback & diagnosis, and Replay & approval rather than eight narrow tabs. Give each section a shareable URL.
- Put a labeled link in each row; do not make navigation depend on double-click, hover, or undiscoverable row behavior. Provide filter chips, explicit clear filters, meaningful sort labels, and keyboard access.
- On narrow screens, collapse navigation, stack supporting metadata below the primary content, and switch side-by-side comparisons to clearly labeled sequential sections. Keep necessary diff/table horizontal scrolling within its region, not the whole page.
- Announce meaningful state changes such as “Checks complete: one failed”; do not announce every log line. Keep reading position stable, offer “Follow live” for logs, and disclose lengthy output only on demand. Show the command, tested commit, duration, and outcome before logs.
- Use a visible focus ring and reliable focus return when a drawer closes. Approval controls remain reachable without sticky bars covering content. Use short opacity/color transitions only where they communicate change; no staggered entrances during repeated operational tasks.

### Gaps
- Actual component-library semantics must be verified in the rendered implementation; using a library alone does not prove accessibility.

## How should we validate the design?

### Takeaway
Test whether a maintainer can explain the evidence and make the right decision, then refine the visual treatment around that task.

### Cited Findings
- WAI recommends evaluating with people with disabilities and older users because real use can expose issues missed by conformance checks alone. User evaluation complements standards evaluation. [WAI involving users](https://www.w3.org/WAI/test-evaluate/involving-users/)

### Inferences
- Prototype the three real demo cases plus a blocked/uncertain case. Ask maintainers to find a blocked run, explain why a green CI result missed a regression, identify whether replay proved the proposal, and determine exactly what approval changes.
- Record task completion, wrong decisions, time locating evidence, and confusion between PR approval and rule approval. Treat any mistaken approval scope or expected-failure interpretation as a redesign trigger. Proposed short research round: 4–6 maintainers, including keyboard and assistive-technology users where possible; this is a practical starting sample, not proof of usability.
- Validate populated screens, long ticket titles, multiple failures, delayed checks, empty filters, disconnected GitHub, zoom/reflow, keyboard-only use, reduced motion, and screen-reader status announcements. Check contrast in both themes if both ship.

### Gaps
- We have not yet observed EniLoo users. These recommendations are evidence-informed hypotheses, not user-tested conclusions.
