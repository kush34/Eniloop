<p align="center">
  <img src="public/brand/logo.png" alt="Eniloop logo" width="140">
</p>

<h1 align="center">Eniloop</h1>

<p align="center">From a GitHub issue to a change you can review.</p>

<p align="center">
  <a href="https://github.com/kush34/Eniloop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/kush34/Eniloop/ci.yml?style=flat-square&label=ci" alt="CI status"></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-15-black?style=flat-square&logo=next.js" alt="Next.js 15"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
</p>

Eniloop helps you turn a GitHub issue or task into a code change. Give its coding agent a task, follow its progress, and review the resulting changes or pull request.

**[Get started](#getting-started)** · **[CLI](packages/cli/README.md)** · **[Superlinked](#how-eniloop-uses-superlinked-sie)** · **[Architecture](docs/system-diagram.md)** · **[Setup guide](docs/SETUP.md)**

## What you can do

- **Run a coding agent:** Start from an issue or describe a task. The agent inspects the repository, plans its work, and makes changes in an E2B sandbox.
- **Build workflows:** In Loops, combine agent steps with checks, approvals, and pull request steps. You can also describe a workflow and have the assistant draft it. Start from a PostHog error to classify it, create a GitHub issue for simple crashes, and let the agent fix it.
- **Follow and review work:** Watch the execution timeline, inspect the resulting diff, and review a pull request when one is created.
- **Ask questions:** Chat with a model or ask about a run from its thread.

## Getting started

Eniloop needs a GitHub App, PostgreSQL, an E2B account, and a Superlinked SIE server with ranking and tool-capable generation models. Follow the [setup guide](docs/SETUP.md) to configure them, start the app, and connect a repository.

Once connected, start a task from **Home**, or open **Loops** to create and run a workflow.

## How Eniloop uses Superlinked SIE

[Superlinked SIE](https://superlinked.com/docs/quickstart) serves the models Eniloop uses for ranking and generation:

| Task | How Eniloop uses SIE |
| --- | --- |
| Find relevant files | Scores eligible repository paths against an issue and inspects up to five of the best matches. Ranking fails if a repository has more than 500 eligible files. The default ranker is `Qwen/Qwen3-Reranker-0.6B` (`SIE_MODEL`). |
| Plan and write code | Uses a generation model to plan the work and direct the coding agent's tools in an E2B sandbox. |
| Draft workflows | Turns a description into a workflow for you to review in the editor. |
| Chat | Streams responses in direct chats and answers questions about runs. |

SIE provides inference; Eniloop handles the agent loop, tool execution, permissions, and run state. For web runs, commands execute in E2B. The CLI executes commands locally, subject to its selected permission mode.

Set `SIE_BASE_URL` to your SIE server and `SIE_API_KEY` if authentication is required. Set `SIE_CODE_MODEL` to a deployed generation model that supports tool calling; the [sample configuration](.env.sample) uses `Qwen/Qwen3.5-4B`. Runs can use their selected generation model; workflow drafts and runs started from Loops use `SIE_CODE_MODEL`. Older runs without a saved model also use it for chat. At startup, Eniloop checks that the server provides the required scoring and generation capabilities. See the [SIE cookbook](https://github.com/superlinked/cookbook) for more examples.

## Use Eniloop in your terminal

Install the published CLI with npm:

```bash
npm install -g eniloop
eniloop
```

See the [CLI guide](packages/cli/README.md) for interactive commands, remote machines, and MCP integration.

<details>
<summary>More CLI and development details</summary>

### Updates and sign-in

Update a global install with `eniloop update`, or enter `/update` in an interactive session to install the latest version, restart and return to that session. When a machine is connected with `/remote` and a newer version is available, its row on the web app's **Machines** page offers **Update**, which does the same. You can update once no session is running, and a failed install restarts the current version and reports the error. The restarted CLI registers as a new machine, so links to its earlier remote threads show it as offline. Source checkouts update with `git pull`.

Sign in once, then start the CLI:

```bash
eniloop login
eniloop
```

The CLI uses [eniloop.vercel.app](https://eniloop.vercel.app) by default. For another deployment, or for local development, sign in with `eniloop login <app-url>`, which saves the address.

A signed-in CLI works as a client of the web app: the app makes the model calls with its own SIE server and key, so the CLI needs no `SIE_*` variables. This requires a repository connected in the web app. Your files and commands stay on your machine, while the conversation, including file contents and command output the agent reads, is sent through the app to the model.

To call a SIE server directly instead, set `SIE_BASE_URL`, `SIE_CODE_MODEL` and, when needed, `SIE_API_KEY`. A `SIE_BASE_URL` set in your shell overrides your sign-in. One in a project `.env` file is used only when you're signed out.

From a source checkout, run:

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

CLI sign-in uses the same GitHub App as the web app, so enable Device Flow in its GitHub App settings. `login` uses the bundled GitHub client ID for the default app; custom deployments provide their own client ID. Login displays a code to enter at GitHub; credentials are stored in the user’s configuration directory. Sign in with the same GitHub account used on the web. CLI sign-in identifies the account for model access and remote control.

### Agent modes

For new E2B agent runs, choose **Agent**, **Plan**, or **Supervised** in the composer or on the active thread. Press Shift+Tab while focused in either view to cycle modes. Agent runs sandbox commands automatically; Plan produces a plan without executing agent shell commands or publishing changes; Supervised asks for approval before each agent-requested sandbox command and skips automatic dependency installation. Changing mode does not approve a pending command. A supervised run keeps its sandbox for up to 30 minutes while waiting. Existing runs keep their original behavior. For an existing database, apply `psql "$DATABASE_URL" -f src/worker/db/migrate-agent-modes.sql`.

### Session settings and context

Tool calls automatically collapse after a successful response. Set `/settings auto-collapse off` inside a session or `eniloop settings set auto-collapse off` to keep them visible; use `on` to enable collapsing again.

The CLI shows the last request’s prompt tokens below the transcript, along with the model context window when reported by the server. It announces compaction, and `/context` shows the saved summary and byte-based compaction budgets. The CLI automatically summarizes older conversation context during long tasks and keeps the complete saved transcript. Summaries can omit details, so the agent may need to re-read files. A single current message or repository instruction set that exceeds the context budget cannot be compacted; reduce it or start a new session.

The CLI saves your selected `/mode` and `/model` as defaults for future sessions and CLI invocations. Use `eniloop settings` to inspect them, `eniloop settings set mode plan` or `eniloop settings set model <model>` to change them, and `eniloop settings reset` to clear them. Settings are stored in `$XDG_CONFIG_HOME/eniloop/settings.json` (or `~/.config/eniloop/settings.json`). A saved model takes precedence over `SIE_CODE_MODEL`; `agent --mode` overrides the saved mode for that invocation. Existing sessions retain their own modes.

### Remote machines

To control a machine remotely, sign in with `eniloop login` and enter `/remote` in an interactive CLI. That CLI must stay open while it is controlled. Use `/remote` again to disconnect. On Linux and macOS, `eniloop serve on` in a project folder keeps it controllable with no terminal open, as a background service; see [Without a terminal open](packages/cli/README.md#without-a-terminal-open). The web app address is the saved one, then `ENILOOP_URL` from your shell, then `https://eniloop.vercel.app`. Remote mode stays enabled across CLI restarts until you enter `/remote` again. On the web, Machines lists connected computers; choose a machine on Home to start a thread, and open its sessions from the Home thread list. In the CLI, `/sessions` includes sessions on other connected machines. From another signed-in CLI configured with the same app URL, use `eniloop remote machines` to list machines and sessions, then `eniloop remote new <machine-id>`, `eniloop remote send <machine-id> <session-id> <text>`, `eniloop remote cancel <machine-id> <session-id>`, or `eniloop remote mode <machine-id> <session-id> <supervised|plan|auto>`. Send `yes` or `no` when a supervised command requests approval. New sessions appear in the thread list after the next refresh.

### Running workflows on your machine

A workflow normally runs in a cloud sandbox. To run every step (checkout, agent, checks, replay) on one of your own computers instead, open the workflow's settings, set **Run on** to that machine and save. On that computer, keep the CLI connected with `/remote` and enter `/settings workflows on`. Steps run inside `~/.eniloop/workflows/<run>` on macOS and Linux and the directory is removed when the run ends. This is not an isolated sandbox: commands, including repository install scripts such as `npm ci`, run as your user, and a workflow started by a GitHub or PostHog event can run what its agent decides on your computer. Turn the setting off with `/settings workflows off`. Each step waits for the CLI's next poll, so runs are slower than in the cloud, and the machine must stay online until the run finishes. Existing databases need `psql "$DATABASE_URL" -f src/worker/db/migrate-machine-exec.sql`.

Machine presence runs as a per-user background service after CLI sign-in (systemd on Linux, launchd on macOS, or Task Scheduler on Windows). Existing CLI installations enable it when starting the interactive CLI, or can run `eniloop presence install`. Presence requires a logged-in user and a connection to the Eniloop app; an online machine still needs an interactive CLI with `/remote` enabled, or background control, to accept thread commands. On existing databases, apply `psql "$DATABASE_URL" -f src/worker/db/migrate-machine-presence.sql` before upgrading the CLI. Remote control is opt-in per running CLI and uses the signed-in GitHub account. The app relays recent session activity and tasks through its database; only connect machines to an app you trust. Remote controllers can change modes and approve local commands. The web and CLI show the 30 most recent sessions and up to 20 recent entries per session, subject to a shared snapshot size limit. For an existing database, apply `psql "$DATABASE_URL" -f src/worker/db/migrate-remote-control.sql` before using this feature.

### Working from a checkout

If `npm run cli:dev` reports an invalid sign-in, run `npm run cli -- login` from the checkout, complete GitHub device authorization, and retry.

For terminal development, `npm run cli:dev` watches the interactive CLI and restarts it when its imported files change. A restart interrupts active tasks; completed local sessions remain available.

The interactive screen uses OpenTUI and the project-local Bun runtime installed by npm; the other CLI commands use Node. In an interactive session, use `/new` to start another local session, `/sessions` to select a session with the arrow keys and Enter (`●` means running), or `/switch <id>` to switch directly. Use Esc or `/cancel` to stop the current session's task, including a running local command. Esc first closes an open menu or selector. Cancellation cannot undo changes already made. Sessions are saved per working directory and can run concurrently while the CLI remains open. The CLI uses the smallest available text model with a known parameter count to name a session from its first request; set `SIE_TITLE_MODEL` to choose a model explicitly. If naming fails, the request supplies the title. They are not yet shared with the web app. Use `/model` to choose a model with the arrow keys and Enter, `/mode <name>` or Shift+Tab to change permission modes, Page Up/Down or the mouse wheel to scroll, and `/exit` to quit. The local agent uses a tool-capable SIE model. `supervised` (the initial default) asks before every shell command; `auto` runs commands without prompting; `plan` returns a plan without tools or filesystem inspection. The agent can ask clarifying questions in an interactive terminal. Auto mode runs with your user account’s permissions; use it only for tasks you trust.

Each session keeps its own permission mode. Use Shift+Tab or `/mode <name>` to change it during a task. The new mode applies to upcoming actions; a running command continues, and an outstanding approval still requires an answer. Set `NO_MOTION=1` or `REDUCE_MOTION=1` to skip the terminal launch animation.

### Releasing the CLI

The npm package lives in `packages/cli` and is bundled from `src/cli`. To release, bump `version` in `packages/cli/package.json`, merge to `master`, then push a matching tag:

```bash
git tag cli-v0.1.3 && git push origin cli-v0.1.3
```

`.github/workflows/publish-cli.yml` runs CI and publishes with npm trusted publishing, so the repository holds no npm token.

One-time setup. Trusted publishers are added from a package's settings page on npm, so publish once first:

1. Publish the first version by hand: `npm ci && npm login && (cd packages/cli && npm publish)`.
2. On npmjs.com, open the `eniloop` package settings and add a GitHub Actions trusted publisher: owner `kush34`, repository `Eniloop`, workflow `publish-cli.yml`, with `npm publish` allowed.

A new trusted publisher expires unless it publishes successfully within 2 days, so add it when the next release is ready.

</details>

## Telemetry

Eniloop sends product analytics and error tracking to PostHog using `@posthog/next` and the official PostHog SDKs. Browser pageviews, UI events, uncaught browser errors and React error-boundary errors are captured client-side. Next.js server request errors are captured through `onRequestError`, and key product actions (runs, chats, workflows, rule changes, proposals and connector changes) are captured server-side. Events are linked to the signed-in GitHub user.

To enable it, set these optional variables in `.env.local` and your hosting provider:

```bash
NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

Use the project token (`phc_...`), not a personal API key (`phx_...`). The legacy names `POSTHOG_PROJECT_TOKEN` and `POSTHOG_INGEST_HOST` are also accepted. When no token is set, telemetry is disabled and the app keeps working. Browser SDK traffic is proxied through `/ingest` by `src/middleware.ts`. Events are sent directly to PostHog; Eniloop no longer stores a `telemetry_events` table (an existing one can be dropped).

The CLI reports uncaught crashes and command failures once you are signed in, to the app you signed in to, which forwards them to PostHog. Set `ENILOOP_TELEMETRY=0` to opt out; prompts and file contents are never sent, and common credential patterns and URL query strings are redacted.

## Try it out

1. In **Home**, start a run with a small test issue using `#<issue number>`. Follow the file inspection, plan, and agent activity in the timeline.
2. Review the resulting diff or pull request.
3. In **Loops**, describe a workflow to the assistant, review its draft, and apply it to the canvas. Add an Agent step if needed, then run the saved workflow on a test issue.
4. In **Home**, switch to Chat mode, select a model, and ask a question without starting a coding run.
