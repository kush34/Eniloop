# Eniloop CLI

Interactive coding agent for your terminal, powered by [Superlinked SIE](https://superlinked.com/docs/quickstart).

```bash
npm install -g eniloop --allow-scripts=bun
export SIE_BASE_URL=https://your-sie-server
export SIE_CODE_MODEL=your-generation-model
eniloop
```

Requires Node 22 or newer. `--allow-scripts=bun` lets the bundled Bun runtime finish installing; npm 12 blocks install scripts by default. `SIE_API_KEY` is optional, and `GITHUB_CLIENT_ID` is needed for `eniloop login`. These can also go in a `.env` file in the directory you run `eniloop` from.

To update, run `eniloop update`, or `/update` inside a session, which installs the latest version and restarts where you were. A machine connected with `/remote` can also be updated from the web app's Machines page. Self-update works with a global npm install; `eniloop --version` shows what you have.

Run `eniloop --help` for all commands. Full documentation is in the [repository](https://github.com/kush34/Eniloop#cli).
