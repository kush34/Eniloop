# GitHub connection setup

The Next.js app in `src/` provides a GitHub App sign-in and a persisted repository selection. The HTML prototype remains in `prototype/`.

1. Register a GitHub App. Set its callback URL to `http://localhost:3000/api/auth/callback` and grant repository **Contents: read and write**, **Pull requests: read and write**, and **Issues: read-only** permissions (Metadata read-only is automatic). Install the app on the repositories to connect; existing installations must accept changed permissions and organization installations may need administrator approval. The signed-in user also needs permission to push branches and create pull requests.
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
   SIE_CODE_MODEL=Qwen/Qwen3.5-4B
   ```

3. Create a dedicated PostgreSQL database and apply `milestone/schema.sql` with `psql "$DATABASE_URL" -f milestone/schema.sql`. For an existing milestone database, apply the `CREATE TABLE repository_connections` and `CREATE TABLE auth_sessions` statements if those tables do not already exist. Generate the encryption key with `openssl rand -hex 32`, and keep the same secret key for the app and worker. Losing it makes stored credentials unreadable.

For an existing database, stop the worker and apply `psql "$DATABASE_URL" -f milestone/migrate-job-attempts.sql` before restarting it. Earlier attempts cannot be reconstructed.

For an existing database, also apply `psql "$DATABASE_URL" -f milestone/migrate-stop-runs.sql` before starting the app and worker. Set `SIE_CODE_MODEL` to a generation model served by your SIE server with tool calling enabled. The example model must be deployed on that server.

For Rules on an existing database, apply `psql "$DATABASE_URL" -f milestone/migrate-rules.sql`. The Rules tab initially shows an empty state. Repository maintainers can add rules manually and change their saved enablement. New manual rules start disabled. Recording replay-backed approvals and applying rules during executions require the rule replay and worker integration.

Set `E2B_API_KEY` in `.env` to run the coding agent. Each attempt creates an offline sandbox, checks out the pinned commit, runs agent commands, records a diff, publishes a branch and opens a pull request, and destroys the sandbox. Sandbox creation may incur E2B charges. The sandbox cannot download dependencies; it must already contain the tools needed by the repository. Branch protections or repository policy may prevent publication.

Use **Stop run** on an active execution to prevent retries and revoke its lease. The worker checks for a revoked lease every two seconds and shuts down an active sandbox; an in-flight model request may take longer to return.
4. Start a trusted SIE server at the configured URL with the ranking model and a generation model available (see the [SIE quickstart](https://github.com/superlinked/sie#quickstart)). Run `npm run dev` and visit `http://localhost:3000`. Startup fails if SIE cannot be reached or either model is unavailable or lacks the required capabilities. Sign in, install or configure the app if necessary, refresh, and select a repository. Execution pages refresh automatically every 10 seconds while visible.

The selected repository and encrypted GitHub user token persist in Postgres. GitHub access is checked when selecting a repository and again by the worker. Tokens expire and require another sign-in. `npm run dev` and `npm start` launch the worker alongside the web app; stopping either process stops both. The worker uses the same `DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY`. In deployments that manage services independently, run the worker separately and supervise both processes. Runs must identify the requester by their numeric GitHub user ID and the repository by its full name. Select an open issue and start a run to snapshot it, pin the default branch commit, and queue execution. The picker shows issues among the first 100 open items. Run status and the execution timeline appear on Home; refresh to see updates. Use HTTPS for non-local deployments; `BASE_URL` must be the exact public origin.
