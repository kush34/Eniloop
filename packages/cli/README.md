# Eniloop CLI

Interactive coding agent for your terminal, powered by [Superlinked SIE](https://superlinked.com/docs/quickstart).

```bash
npm install -g eniloop --allow-scripts=bun
eniloop login
eniloop
```

Requires Node 22 or newer. `--allow-scripts=bun` lets the bundled Bun runtime finish installing; npm 12 blocks install scripts by default. Sign in with the GitHub account you use on [eniloop.vercel.app](https://eniloop.vercel.app), after connecting a repository there. The CLI uses the built-in GitHub client ID and starts an interactive agent when you run `eniloop`. The app makes the model calls for you, so there are no server settings or keys to set up. If you host your own copy of the app, sign in with `eniloop login <app-url>` instead.

To use your own SIE server instead, set `SIE_BASE_URL` (plus `SIE_CODE_MODEL` and, when needed, `SIE_API_KEY`). A `SIE_BASE_URL` set in your shell overrides your sign-in. When you're signed out, these can also go in a `.env` file in the directory you run `eniloop` from.

In an interactive session, use `/attach <file path>` to add a UTF-8 text file, image, or supported video to your next message. Attachments are limited to 512 KiB total; images and video require a model that supports them. Attached content is sent to the model and saved in the local session history.

Tool calls collapse after a successful response by default. Use `/settings auto-collapse off` in a session or `eniloop settings set auto-collapse off` to keep them visible; use `on` to enable collapsing.

To update, run `eniloop update`, or `/update` inside a session, which installs the latest version and restarts where you were. A machine connected with `/remote` can also be updated from the web app's Machines page. Self-update works with a global npm install; `eniloop --version` shows what you have.

Run `eniloop --help` for all commands. Full documentation is in the [repository](https://github.com/kush34/Eniloop#cli).
