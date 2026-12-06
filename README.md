# Eniloop

Eniloop turns GitHub issues into coding-agent runs and lets maintainers build delivery workflows with checks, approval steps, and pull requests. See the [setup guide](docs/SETUP.md) to connect GitHub, PostgreSQL, E2B, and Superlinked SIE.

## Where Eniloop uses Superlinked SIE

| Feature | Model served by SIE | What SIE does |
| --- | --- | --- |
| Repository path ranking | `Qwen/Qwen3-Reranker-0.6B` by default (`SIE_MODEL`) | The [issue worker](milestone/worker.ts) calls `SIEClient.score` with the issue title and body against up to 500 eligible paths from the pinned commit. The worker fetches up to five top-ranked files. |
| Issue planning | The run's selected generation model, or `SIE_CODE_MODEL` | The [issue worker](milestone/worker.ts) sends the issue and inspected files to `SIEClient.chatCompletions` and records the generated implementation plan in the run timeline. |
| Workflow drafting | `SIE_CODE_MODEL` | The [workflow assistant](src/app/api/workflows/draft/route.ts) calls `/v1/chat/completions` to turn a description into a workflow graph, then validates it before offering it in the editor. |
| Workflow execution and coding | The run's generation model, with `SIE_CODE_MODEL` for runs started from Loops | Each [workflow Agent step](milestone/run-workflow.ts) uses the [coding agent](milestone/agent.ts) to call `SIEClient.chatCompletions` with tools. The agent executes those tool calls in an offline E2B checkout. Standalone issue runs use the same agent. |
| Direct chat and run Q&A | The model saved on the chat or run. Older runs without a saved model use `SIE_CODE_MODEL`. | The [chat backend](src/lib/thread-chat.ts) calls `/v1/chat/completions` with `stream: true` and forwards SIE's text deltas into the thread. |

Set `SIE_BASE_URL` to your SIE server and set `SIE_API_KEY` if it requires authentication. `SIE_CODE_MODEL` is required and must be a deployed, tool-capable generation model. The [sample configuration](.env.sample) uses `Qwen/Qwen3.5-4B`. The [startup check](milestone/check-models.ts) verifies that the server advertises scoring for the ranker and token generation with tool calling for the coding model. The [Superlinked quickstart](https://superlinked.com/docs/quickstart) and [SIE cookbook](https://github.com/superlinked/cookbook) cover server setup and examples.

## What to show in the demo

1. In **Loops**, open a workflow with an Agent step and show the model and Superlinked marks taking turns in front. Use the AI assistant to draft a workflow from a description, then apply the generated steps to the canvas.
2. Run a saved workflow with an Agent step on a small test issue. Show **Waiting for SIE** and the sandbox command events in the execution timeline, followed by the resulting diff or draft PR.
3. For scoring and planning, start a standalone issue run from **Home** with `#<issue number>`. Show the SIE-ranked file inspection and the generated plan in the timeline.
4. From **Home**, select a model and send a prompt without an issue number. Show the reply streaming with the rotating model and Superlinked marks in the caret.
