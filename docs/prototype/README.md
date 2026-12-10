# EniLoo HTML design prototype

Open `index.html` directly in a browser. No install or build is required.

Based on the supplied SVG: sidebar destinations including Home, workflow nodes, ticket/rule/verification tables, connectors, and the Kush profile. The reference's dark canvas is retained with readable neutral surfaces and a warm orange accent and charcoal workspace theme from the supplied screenshot.

Working interactions: navigation, workflow node selection, run search and filters, ticket-run dialog, run detail with paired replay results, local approval, rule toggles, and connector search. Actions only change in-memory sample data and reset on reload. Nothing connects to GitHub or runs an agent.

GitHub is the MVP connector; other platforms drawn in the reference are shown as planned. All records and replay results are fictional design examples. An approved workflow change and a GitHub merge remain separate decisions.

This file is a visual implementation reference, not the production app. Keep the existing product and design specifications as requirements when porting components to Next.js.

Run `node docs/prototype/check.cjs` for a dependency-free behavior smoke check. It checks rendering and state logic in a minimal DOM stub; responsive layout, browser focus behavior, and visual contrast require a real browser review.

## Home and loop decisions

Home is the default screen. It contains a task composer and the thread panel. Start a local demo loop, then choose Complete demo run to preview completion.

- Merge: enabled for an unmerged review-ready run with passing sample checks. Simulates merging only.
- Rerun with feedback: queues a new attempt that continues the previous work.
- Redo with feedback: queues a new attempt from a fresh checkout.

Both feedback actions require written feedback and retain the original run. This prototype records the chosen mode; it does not execute a checkout or agent. All state resets on reload.

## Visual workflow editor

The canvas fills the page. The title and actions, the zoom and add-step tools, and the step or workflow settings panel float over it. No step is selected when the editor opens. An AI chat sits beside the canvas; at 1050px and narrower it opens over the canvas.

The AI chat is a design mock with no model connected. It matches a few keywords (plan, implement, tests, regression test, lint, types, build, approval, pull request) to draw a sample workflow. Intended flow: the user describes a workflow, reviews the proposal, chooses Apply (which replaces the canvas steps; Undo is available until the next edit), then saves. For implementation, replace `generateWorkflow(prompt)` with a model call that returns the same workflow shape, and validate its output before offering Apply.

Open Loops and choose Table or Cards, then Edit workflow. New workflow creates a draft with a trigger. The editor supports trigger, agent, verification, human approval, and draft-PR steps. Select a node to edit its name, instructions/commands, and position; apply changes in the inspector. Drag nodes to move them or use X/Y fields with the keyboard. Use the inspector to connect steps, choose pass/fail outputs for verification, or remove connections. Add and delete steps from the editor.

Validate checks the trigger, reachability, required configuration, and cycles. Save workflow records a version in browser localStorage when available; it falls back to session memory with a notice when storage is unavailable. Workflows are separate from past execution records. Applied and typed edits are retained per workflow while switching within this session. Save to retain definitions after reloading. Node connections are edited through the inspector rather than dragging connection handles.

This is an n8n-style editing prototype, not an n8n integration or runnable automation engine. Node settings are design data; they do not invoke agents, execute commands, or change GitHub. Saved workflow definitions use this prototype's own format and are not n8n exports. Existing demo execution actions remain independent of workflow definitions.

## Navigation and thread sidebar

Executions is a separate navigation destination for run search, filters, checks, and run details. Loops contains workflow definitions and the visual editor.

The thread panel appears only on Home and open threads. Its layout follows the supplied T3 Code reference. At 800px and narrower it stacks above the Home content.

This panel is a design mock. Implementation notes:

| Part | Intended behaviour | In this prototype |
| --- | --- | --- |
| Search | Filter threads by title, ticket, issue and stage | Visual only |
| New thread icon | Open the task composer | Links to Home |
| Thread card | Project, time; title (one line); run ID and issue, stage label | Sample data; the open thread is highlighted |
| Needs attention | Awaiting review or approval, blocked, failed. Always listed, no heading | Same |
| Working, Settled | Fold rows below the list. Working starts open, Settled closed. Remember the choice | The choice resets on each redraw; Settled opens when it holds the open thread |
| Footer icons | Shortcuts to Settings, Executions, Tickets (hidden at 800px and narrower) | Links |

## Composer and conversations

Home contains only the new-task composer; Running and Completed lists have been removed from the main pane. All threads are selected from the secondary sidebar. Selecting a thread keeps that sidebar visible and opens its conversation. Messages are stored per thread in session memory, with an explicitly simulated worker reply. A new task or feedback attempt opens its own thread. Inspect execution opens the detailed run page; merge and feedback actions remain available in the thread.

Chat is not connected to a model or worker. Messages reset on reload; saved workflow definitions still use local browser storage.

## Settings and sidebar states

Settings is a main navigation destination. The main sidebar has three views: Full (icons and labels), Collapsed (icons only, with names on hover), and Hidden. Cycle through them with the button at the left of the top bar or Ctrl+B / Cmd+B (ignored while typing or in a dialog), or pick one in Settings. The choice is saved in browser localStorage when available. At 700px and narrower, navigation stays a horizontal bar and the sidebar controls are not shown. The Home Threads panel is not affected.

## Auto-merge workflow outcome

The editor offers an Auto-merge pull request step and the demo assistant recognizes explicit auto-merge requests. Configure eligible paths and labels, required checks, and a human-review fallback in the step. This is a design mock: it does not evaluate policy or merge. Production must enforce a maintainer-approved policy and GitHub branch protections independently of agent output.

## Run decisions and limits

An active thread offers demo controls for a clarification request and access interruption. Answering a clarification queues the simulated run; access repair is not simulated. Duplicate active runs for the same selected issue ask before starting; overlap across different issues or manual tasks is not detected. Workflow settings include illustrative retry, time and USD usage limits, saved with the workflow but not enforced. The editor shows sample workflow feedback linked to an execution; feedback collection and notifications are not connected.
