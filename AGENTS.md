# AGENTS.md

## Working Style

Be concise, practical, and implementation-focused. Prefer small, targeted changes over broad refactors. Do not scan the whole repository unless the task clearly requires it.

## Context Budget

Use token-efficient investigation.

- First inspect only the files directly related to the request.
- Prefer `rg` with targeted paths over broad searches.
- Avoid reading generated, vendored, build, cache, and dependency folders.
- Do not print huge command outputs. Limit output to the relevant lines.
- If a command produces large output, summarize the useful part and continue with narrower commands.

Avoid these paths unless explicitly needed:

- `node_modules/`
- `dist/`
- `build/`
- `.next/`
- `.turbo/`
- `coverage/`
- `.git/`
- lockfiles, unless dependency changes are required

## Before Editing

Before making edits, state the short plan and the files you expect to touch.

When editing:

- Follow existing project patterns.
- Keep changes scoped to the request.
- Do not rewrite unrelated code.
- Do not change formatting across unrelated files.
- Do not remove user changes.

## Testing

Run the smallest useful validation first.

Prefer targeted commands such as:

- a single test file
- typecheck for the touched package
- lint for touched files
- a focused build only when needed

Once your changes are complete, run every pre-commit check locally before committing or pushing. Use the checks in `.github/workflows/ci.yml` as the baseline and run any configured pre-commit hooks as well.

- `npm run lint`
- `npm run typecheck`
- `npm test` with `DATABASE_URL` and `TEST_DATABASE_URL` pointing to the same disposable PostgreSQL database initialized with `src/worker/db/schema.sql`
- `npm test --prefix src/worker`
- `node docs/prototype/check.cjs`

Fix local failures before pushing. If a check cannot run locally, report the blocker and the checks that did run.

## Final Response

Keep the final response short.

Include:

- what changed
- files touched
- checks run
- anything not completed or risky

Do not include long logs.

--- project-doc ---

# Eniloop

- Do not use Android emulators for verification on this project. This overrides any global emulator verification rule.

## Feedback loop design

- Read `docs/feedback-loop.md` before working on feedback, proposals, replay, approval or rules. A proposal always has a rule change and has a regression test only for bug feedback. Only proposals with a test need a passing replay before approval.


# git and github

use the kush34 account for pushing the code when available and account mail of the same.

<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project 269985 on https://us.posthog.com, set in `posthog.json`. Start PostHog tasks with these commands:

- Debugging errors (error tracking): `hog skills read instrument-error-tracking`
- Adding tracking for a new feature: `hog skills read instrument-product-analytics`
- Feature flags and experiments: `hog skills read instrument-feature-flags`, `hog skills read instrument-experiments`
- Logs, metrics, and tracing (APM): `hog skills read instrument-logs`, `hog skills search metrics`, `hog skills read instrument-tracing`
- Querying data from other tools (data warehouse): `hog skills read instrument-data-warehouse`
- Tracking how agents use an MCP server (MCP analytics): `hog skills read instrument-mcp-analytics`
- Checking metrics or answering product questions: `hog query run "<HogQL>"` (see `hog skills search query data` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): `hog skills read instrument-reverse-proxy`
- Anything else: `hog skills search <keywords>`
<!-- posthog:setup:end -->
