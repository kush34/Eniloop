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

## How Eniloop uses Superlinked SIE

[Superlinked SIE](https://superlinked.com/docs/quickstart) is the inference layer behind Eniloop's repository-aware agent. It provides the relevance ranking that finds the files worth reading and the tool-calling generation that turns them into a plan and drives the coding agent. SIE is open source and ships Docker images, so Eniloop can point at a hosted endpoint or one you run yourself; the [hosting notes](docs/reports/SIE%20and%20sandbox%20hosting.md) cover image and model compatibility.

SIE serves the models Eniloop uses for ranking and generation:

| Task | How Eniloop uses SIE |
| --- | --- |
| Find relevant files | Scores up to 500 eligible repository paths against an issue and inspects up to five of the best matches. The default ranker is `Qwen/Qwen3-Reranker-0.6B` (`SIE_MODEL`). |
| Plan and write code | Uses a generation model to plan the work and direct the coding agent's tools in an E2B sandbox. |
| Draft workflows | Turns a description into a workflow for you to review in the editor. |
| Chat | Streams responses in direct chats and answers questions about runs. |

### Why we like SIE

- **One backend, two jobs.** The reranker narrows a repository to the files worth reading; the generation model turns that context into a plan and drives the coding agent's tools.
- **Open source and self-hostable.** SIE runs from Docker images you host yourself and avoids per-token API fees, though hardware, storage, electricity, and operations still cost money. The [SIE and sandbox hosting notes](docs/reports/SIE%20and%20sandbox%20hosting.md) cover the tradeoffs and current limitations.
- **Models stay swappable.** `SIE_MODEL` and `SIE_CODE_MODEL` let you choose separate ranking and generation models, while startup checks confirm the server provides scoring and tool calling before a run depends on them.

Set `SIE_BASE_URL` to your SIE server and `SIE_API_KEY` if authentication is required. Set `SIE_CODE_MODEL` to a deployed generation model that supports tool calling; the [sample configuration](.env.sample) uses `Qwen/Qwen3.5-4B`. Runs can use their selected generation model; workflow drafts and runs started from Loops use `SIE_CODE_MODEL`. Older runs without a saved model also use it for chat. At startup, Eniloop checks that the server provides the required scoring and generation capabilities. See the [SIE cookbook](https://github.com/superlinked/cookbook) for more examples.

## Try it out

1. In **Home**, start a run with a small test issue using `#<issue number>`. Follow the file inspection, plan, and agent activity in the timeline.
2. Review the resulting diff or pull request.
3. In **Loops**, describe a workflow to the assistant, review its draft, and apply it to the canvas. Add an Agent step if needed, then run the saved workflow on a test issue.
4. In **Home**, switch to Chat mode, select a model, and ask a question without starting a coding run.
