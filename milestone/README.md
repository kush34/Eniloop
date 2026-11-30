# Read-only worker foundation

This is an incomplete first milestone, separate from the design prototype. It provides PostgreSQL run, job and event tables and a separate worker that leases jobs, reads a pinned GitHub tree and records a basic inspection plan. The Next.js browser flow provides GitHub App sign-in and persisted repository selection. It provides issue selection and an authenticated enqueue API; run status and timeline display are still pending. It does not inspect file contents, create a workspace, run an agent or execute repository code. A temporary directory would not constitute a security boundary; a real sandbox must be selected and configured before execution is added.

For development only, use a dedicated PostgreSQL database, apply `schema.sql` with `psql`, run `npm install` here, and start `DATABASE_URL=... CREDENTIAL_ENCRYPTION_KEY=... npm run worker` with the same database and encryption key as the Next.js app. The worker checks the saved user credential and repository access before inspection. Never expose the database directly to users: operational controls are not implemented.

The enqueue operation verifies the user's current GitHub access, atomically inserts the issue snapshot, pinned commit and job, and uses `request_key` to prevent duplicates. The worker retains events per attempt and retries at most three times. A failed attempt is not evidence of a successful inspection. This worker only fetches the GitHub tree; a truncated tree fails explicitly.

## GitHub connection

Use the Next.js app and follow `docs/SETUP.md`. The separate `server.mjs` is an older development prototype and does not persist connections. The Next.js app provides issue selection and enqueues runs; status and timeline display are still pending. Runs inserted by trusted tooling must use the numeric GitHub user ID as `requester`, and the connected full repository name as `repository`. The worker refuses runs without a matching unexpired connection and rechecks GitHub access before reading the tree.
