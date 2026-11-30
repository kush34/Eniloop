# GitHub connection setup

The Next.js app in `src/` provides a GitHub App sign-in and a persisted repository selection. The HTML prototype remains in `prototype/`.

1. Register a GitHub App. Set its callback URL to `http://localhost:3000/api/auth/callback` and grant repository Contents and Issues read-only permissions. Install the app on the repositories to connect; organization installations may need administrator approval.
2. Run `npm install` and `npm install --prefix milestone`. Fill in the untracked `.env` file (or copy `.env.sample` to `.env`) with:

   ```dotenv
   BASE_URL=http://localhost:3000
   GITHUB_CLIENT_ID=your-app-client-id
   GITHUB_CLIENT_SECRET=your-app-client-secret
   GITHUB_APP_SLUG=your-app-slug
   DATABASE_URL=postgresql://localhost/eniloo
   CREDENTIAL_ENCRYPTION_KEY=your-32-byte-hex-key
   SIE_BASE_URL=http://localhost:8080
   SIE_API_KEY=
   SIE_MODEL=Qwen/Qwen3-Reranker-0.6B
   ```

3. Create a dedicated PostgreSQL database and apply `milestone/schema.sql` with `psql "$DATABASE_URL" -f milestone/schema.sql`. For an existing milestone database, apply the `CREATE TABLE repository_connections` and `CREATE TABLE auth_sessions` statements if those tables do not already exist. Generate the encryption key with `openssl rand -hex 32`, and keep the same secret key for the app and worker. Losing it makes stored credentials unreadable.

For an existing database, stop the worker and apply `psql "$DATABASE_URL" -f milestone/migrate-job-attempts.sql` before restarting it. Earlier attempts cannot be reconstructed.

To run an E2B sandbox smoke test after each inspection, set `E2B_SMOKE_TEST=true` and `E2B_API_KEY` in `.env`. This creates a short-lived sandbox with internet access disabled, runs a fixed command, records its output in the timeline, and destroys the sandbox. It does not yet check out the repository or run an agent. Sandbox creation may incur E2B charges.
4. Start a trusted SIE server at the configured URL (see the [SIE quickstart](https://github.com/superlinked/sie#quickstart)). Run `npm run dev` and visit `http://localhost:3000`. Sign in, install or configure the app if necessary, refresh, and select a repository.

The selected repository and encrypted GitHub user token persist in Postgres. Browser sessions remain in memory, so sign in again after a restart; signing in refreshes the saved credential when the repository is still accessible. GitHub access is checked when selecting a repository and again by the worker. Tokens expire and require another sign-in. `npm run dev` and `npm start` launch the worker alongside the web app; stopping either process stops both. The worker uses the same `DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY`. In deployments that manage services independently, run the worker separately and supervise both processes. Runs must identify the requester by their numeric GitHub user ID and the repository by its full name. Select an open issue and start a run to snapshot it, pin the default branch commit, and queue inspection. The picker shows issues among the first 100 open items. Run status and the execution timeline appear on Home; refresh to see updates. No repository code is executed. Use HTTPS for non-local deployments; `BASE_URL` must be the exact public origin.
