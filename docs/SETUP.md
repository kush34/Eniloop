# GitHub connection setup

The Next.js app in `src/` provides a GitHub App sign-in and a persisted repository selection. The HTML prototype remains in `prototype/`.

1. Register a GitHub App. Set its callback URL to `http://localhost:3000/api/auth/callback` and grant repository Contents and Issues read-only permissions. Install the app on the repositories to connect; organization installations may need administrator approval.
2. Run `npm install`. Fill in the untracked `.env` file (or copy `.env.sample` to `.env`) with:

   ```dotenv
   BASE_URL=http://localhost:3000
   GITHUB_CLIENT_ID=your-app-client-id
   GITHUB_CLIENT_SECRET=your-app-client-secret
   GITHUB_APP_SLUG=your-app-slug
   DATABASE_URL=postgresql://localhost/eniloo
   CREDENTIAL_ENCRYPTION_KEY=your-32-byte-hex-key
   ```

3. Create a dedicated PostgreSQL database and apply `milestone/schema.sql` with `psql "$DATABASE_URL" -f milestone/schema.sql`. For an existing milestone database, apply only the `CREATE TABLE repository_connections` statement. Generate the encryption key with `openssl rand -hex 32`, and keep the same secret key for the app and worker. Losing it makes stored credentials unreadable.
4. Run `npm run dev` and visit `http://localhost:3000`. Sign in, install or configure the app if necessary, refresh, and select a repository.

The selected repository and encrypted GitHub user token persist in Postgres. Browser sessions remain in memory, so sign in again after a restart; signing in refreshes the saved credential when the repository is still accessible. GitHub access is checked when selecting a repository and again by the worker. Tokens expire and require another sign-in. The worker uses the same `DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY`; run it from `milestone/` after installing its dependencies. Runs must identify the requester by their numeric GitHub user ID and the repository by its full name. Select an open issue and start a run to snapshot it, pin the default branch commit, and queue inspection. The picker shows issues among the first 100 open items. Run status and a timeline are not yet displayed. No repository code is executed. Use HTTPS for non-local deployments; `BASE_URL` must be the exact public origin.
