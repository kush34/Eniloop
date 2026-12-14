# Eniloop — From GitHub issues to working code

<p align="center">
  <img src="public/brand/logo.png" alt="Eniloop logo" width="160">
</p>

<p align="center">
  <a href="https://github.com/kush34/Eniloop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/kush34/Eniloop/ci.yml?style=flat-square&label=ci" alt="CI status"></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-15-black?style=flat-square&logo=next.js" alt="Next.js 15"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
</p>

Eniloop helps you turn a GitHub issue or task into a code change. Give its coding agent a task, follow its progress, and review the resulting changes or pull request.

[Setup guide](docs/SETUP.md) · [Architecture](docs/system-diagram.md) · [How SIE is used](#how-eniloop-uses-superlinked-sie) · [Demo](#try-it-out)

## What you can do

- **Run a coding agent:** Start from an issue or describe a task. The agent inspects the repository, plans its work, and makes changes in an E2B sandbox.
- **Build workflows:** In Loops, combine agent steps with checks, approvals, and pull request steps. You can also describe a workflow and have the assistant draft it.
- **Follow and review work:** Watch the execution timeline, inspect the resulting diff, and review a pull request when one is created.
- **Ask questions:** Chat with a model or ask about a run from its thread.

## Getting started

Eniloop needs a GitHub App, PostgreSQL, an E2B account, and a Superlinked SIE server with ranking and tool-capable generation models. Follow the [setup guide](docs/SETUP.md) to configure them, start the app, and connect a repository.

Once connected, start a task from **Home**, or open **Loops** to create and run a workflow.

## CLI

From the repository, configure `SIE_BASE_URL`, `SIE_CODE_MODEL` and, when needed, `SIE_API_KEY`, then run:

```bash
npm run cli --              # Interactive session
npm run cli:dev --          # Interactive session, restart on source changes
npm run cli -- login        # Sign in with the web app's GitHub account
npm run cli -- status
npm run cli -- logout
npm run cli -- models
npm run cli -- ask "Explain this project"
npm run cli -- agent --mode supervised "Inspect this project and suggest a fix"
```

CLI sign-in uses the same GitHub App as the web app. Set `GITHUB_CLIENT_ID` to that app’s client ID and enable Device Flow in its GitHub App settings. Login displays a code to enter at GitHub; credentials are stored in the user’s configuration directory. Sign in with the same GitHub account used on the web. CLI sign-in identifies the account but does not yet synchronize local runs or enable web-controlled sessions.

For terminal development, `npm run cli:dev` watches the interactive CLI and restarts it when its imported files change. A restart interrupts active tasks; completed local sessions remain available.

The interactive screen uses OpenTUI and the project-local Bun runtime installed by npm; the other CLI commands use Node. In an interactive session, use `/new` to start another local session, `/sessions` to select a session with the arrow keys and Enter (`●` means running), or `/switch <id>` to switch directly. Use Esc or `/cancel` to stop the current session's task, including a running local command. Esc first closes an open menu or selector. Cancellation cannot undo changes already made. Sessions are saved per working directory and can run concurrently while the CLI remains open. The CLI uses the smallest available text model with a known parameter count to name a session from its first request; set `SIE_TITLE_MODEL` to choose a model explicitly. If naming fails, the request supplies the title. They are not yet shared with the web app. Use `/model` to choose a model with the arrow keys and Enter, `/mode <name>` or Shift+Tab to change permission modes, Page Up/Down or the mouse wheel to scroll, and `/exit` to quit. The local agent uses a tool-capable SIE model. `supervised` (the default) asks before every shell command; `auto` runs commands without prompting; `plan` returns a plan without tools or filesystem inspection. The agent can ask clarifying questions in an interactive terminal. Auto mode runs with your user account’s permissions; use it only for tasks you trust. Remote machine pairing and web-controlled runs are not yet available.

Each session keeps its own permission mode. Use Shift+Tab or `/mode <name>` to change it during a task. The new mode applies to upcoming actions; a running command continues, and an outstanding approval still requires an answer. Set `NO_MOTION=1` or `REDUCE_MOTION=1` to skip the terminal launch animation.

## How Eniloop uses Superlinked SIE

[Superlinked SIE](https://superlinked.com/docs/quickstart) serves the models Eniloop uses for ranking and generation:

| Task | How Eniloop uses SIE |
| --- | --- |
| Find relevant files | Scores up to 500 eligible repository paths against an issue and inspects up to five of the best matches. The default ranker is `Qwen/Qwen3-Reranker-0.6B` (`SIE_MODEL`). |
| Plan and write code | Uses a generation model to plan the work and direct the coding agent's tools in an E2B sandbox. |
| Draft workflows | Turns a description into a workflow for you to review in the editor. |
| Chat | Streams responses in direct chats and answers questions about runs. |

Set `SIE_BASE_URL` to your SIE server and `SIE_API_KEY` if authentication is required. Set `SIE_CODE_MODEL` to a deployed generation model that supports tool calling; the [sample configuration](.env.sample) uses `Qwen/Qwen3.5-4B`. Runs can use their selected generation model; workflow drafts and runs started from Loops use `SIE_CODE_MODEL`. Older runs without a saved model also use it for chat. At startup, Eniloop checks that the server provides the required scoring and generation capabilities. See the [SIE cookbook](https://github.com/superlinked/cookbook) for more examples.

## Try it out

1. In **Home**, start a run with a small test issue using `#<issue number>`. Follow the file inspection, plan, and agent activity in the timeline.
2. Review the resulting diff or pull request.
3. In **Loops**, describe a workflow to the assistant, review its draft, and apply it to the canvas. Add an Agent step if needed, then run the saved workflow on a test issue.
4. In **Home**, switch to Chat mode, select a model, and ask a question without starting a coding run.
