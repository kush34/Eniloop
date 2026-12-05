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

Do not run full test suites or long builds unless the change risk justifies it.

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
