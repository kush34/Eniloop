# Eniloop CLI

A coding agent that works in your terminal and keeps you in control of its commands. Use it with the Eniloop web app or connect directly to your own [Superlinked Inference Engine (SIE)](https://superlinked.com/docs/quickstart) server.

[Get started](#get-started) · [Commands](#working-in-a-session) · [Superlinked](#how-the-cli-uses-superlinked) · [Remote machines](#remote-machines) · [Threads MCP](#threads-mcp)

## Get started

Requires Node.js 22 or newer.

```bash
npm install -g eniloop
eniloop login
eniloop
```

Sign in with the GitHub account you use on [eniloop.vercel.app](https://eniloop.vercel.app), after connecting a repository there. The CLI uses the built-in GitHub client ID and starts an interactive agent when you run `eniloop`. The app makes the model calls for you, so there are no server settings or keys to set up. If you host your own copy of the app, sign in with `eniloop login <app-url>` instead.

## How the CLI uses Superlinked

Superlinked SIE serves the generation model behind the CLI agent. The model responds to your requests and proposes tool calls; the CLI runs the agent loop and executes local commands according to your permission mode. The CLI also uses a text model to name sessions and summarizes older context during long tasks.

When signed in, the CLI sends the conversation, including file contents and command output the agent reads, through your Eniloop app to its SIE server. Your files and commands stay on your machine. A repository must be connected in the web app.

To use your own SIE server instead, set `SIE_BASE_URL` (plus `SIE_CODE_MODEL` and, when needed, `SIE_API_KEY`). A `SIE_BASE_URL` set in your shell overrides your sign-in. When you're signed out, these can also go in a `.env` file in the directory you run `eniloop` from.

## Working in a session

| Command | What it does |
| --- | --- |
| `/new` | Start a local session. |
| `/sessions` | Browse sessions; select one with the arrow keys and Enter. |
| `/model` | Choose a model. |
| `/mode <name>` | Choose `supervised`, `plan`, or `auto`; Shift+Tab also cycles modes. |
| `/cancel` | Stop the current task; Esc also cancels when no menu is open. |
| `/exit` | Leave the CLI. |

`supervised` asks before shell commands, `auto` runs them with your user account's permissions, and `plan` returns a plan without tools or filesystem inspection. Sessions are saved per working directory. See the [full CLI reference](https://github.com/kush34/Eniloop#use-eniloop-in-your-terminal) for settings and source-checkout commands.

In an interactive session, use `/attach <file path>` to add a UTF-8 text file, image, or supported video to your next message. Attachments are limited to 512 KiB total; images and video require a model that supports them. Attached content is sent to the model and saved in the local session history.

Tool calls collapse after a successful response by default. Use `/settings auto-collapse off` in a session or `eniloop settings set auto-collapse off` to keep them visible; use `on` to enable collapsing.

### Updates

To update, run `eniloop update`, or `/update` inside a session, which installs the latest version and restarts where you were. A machine connected with `/remote` can also be updated from the web app's Machines page. Self-update works with a global npm install; `eniloop --version` shows what you have.

Run `eniloop --help` for all commands. Full documentation is in the [repository](https://github.com/kush34/Eniloop#cli).

## Remote machines

Sign in and enter `/remote` in an interactive CLI to allow remote control. Keep that CLI open; enter `/remote` again to disconnect. From the web app, use **Machines** to find connected computers. Remote controllers can change modes and approve local commands, so connect only to an app you trust.

### Without a terminal open

On Linux and macOS, `eniloop serve on` in a project folder keeps that folder controllable from the web as a background service, so no terminal has to be open. `eniloop serve off` stops it, and `eniloop serve` runs it in the foreground.

- Sign in first. It covers one folder at a time; running `serve on` in another folder moves it there.
- Every thread starts supervised, whatever your saved default, so commands wait for your approval on the web.
- A terminal and the background service cannot share a folder. While the service runs, `eniloop` in that folder asks you to run `eniloop serve off` first.
- It keeps `PATH`, `ENILOOP_URL`, `ENILOOP_TELEMETRY` and `XDG_CONFIG_HOME` from the shell you ran `serve on` from, but no other shell variables. Run `serve on` again after changing them, switching Node versions or updating Eniloop.
- If the service stops because your sign-in was revoked, run `eniloop login` and then `serve on` again. It keeps retrying through network trouble.
- On Linux it runs while you are logged in; `loginctl enable-linger` keeps it running after you log out.

Machine presence runs as a per-user background service after sign-in on Linux, macOS, and Windows. Existing installations can run `eniloop presence install` or restart the interactive CLI. An online machine still needs an interactive CLI with `/remote` enabled, or background control, to accept thread commands. The service requires a logged-in user and connectivity to the Eniloop app. Self-hosted installations must apply `src/worker/db/migrate-machine-presence.sql`.

## Threads MCP

After signing in, connect an MCP client to the stdio command `eniloop threads-mcp`. Enable `/remote` in the interactive CLI on each machine you want to use, and keep those sessions open. For example, an MCP client that accepts a JSON server configuration can use:

```json
{ "mcpServers": { "eniloop-threads": { "command": "eniloop", "args": ["threads-mcp"] } } }
```

The server lists machines and recent CLI sessions, filters them by pool, reads their recent activity, starts tasks, queues messages, cancels running tasks, and settles, reopens, snoozes, or wakes threads. It can list, read, and organize web runs and chats, start or stop a web run, and send a message to a web chat or running web agent. A question about a run does not steer or approve its agent. Thread organization is shared with the web app. Existing installations need the database migrations `src/worker/db/migrate-thread-dispositions.sql`, `src/worker/db/migrate-web-thread-delegations.sql`, and `src/worker/db/migrate-cross-machine-threads.sql` before using these features. Starting a CLI task through MCP uses the destination CLI's default permission mode; web runs default to supervised mode and do not automatically create pull requests.

A web agent can delegate up to three children in total across web and connected CLI machines. A cross-machine child runs in the connected CLI's current project using its current model, and is always supervised. The CLI must remain connected; losing the connection stops the child, and the parent reports the failure. A child that does not start within one minute is reported as failed. Parent cancellation also stops the child, subject to relay polling delay. A CLI agent cannot yet spawn a linked child on another machine or a web worker. Child web patches stay in their own sandbox and are not applied to the parent automatically.

A queued message never answers an approval or question. Once accepted by the CLI, pending messages are saved locally and top-level sessions resume them on restart; child-session queues remain paused until that session is started again. An in-progress task interrupted by a crash is not automatically retried. Remote CLI requests are queued through the relay; a queued response does not guarantee the machine applied the request. The relay exposes recent CLI snapshots, not a complete transcript.
