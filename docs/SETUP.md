# GitHub connection setup

The Next.js app in `src/` provides a GitHub App sign-in and a persisted repository selection. The HTML prototype remains in `prototype/`.

1. Register a GitHub App. Set its callback URL to `http://localhost:3000/api/auth/callback` and grant repository **Contents: read and write**, **Pull requests: read and write**, and **Issues: read and write** permissions (Metadata read-only is automatic). Under **Where can this GitHub App be installed?**, select **Any account** to let users install it outside the app owner's account. Leave **Request user authorization (OAuth) during installation** off for Eniloop's sign-in-first flow. Optionally set the **Setup URL** to `<BASE_URL>/?tab=connectors` to return users to the repository picker after installation. Existing installations must accept changed permissions and organization installations may need administrator approval. The signed-in user also needs permission to push branches and create pull requests.

   For CI details on private repositories, also grant the GitHub App read access to **Actions**, **Checks**, and **Commit statuses**.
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

For Rules on an existing database, apply `psql "$DATABASE_URL" -f milestone/migrate-rules.sql`. The Rules tab initially shows an empty state. Repository maintainers can add rules manually and change their saved enablement. New manual rules start disabled. Rules approved from feedback start enabled and are included in subsequent runs.

Set `E2B_API_KEY` in `.env` to run the coding agent. Each attempt creates a sandbox that can reach only package registries, checks out the pinned commit, runs agent commands, records a diff, publishes a branch and opens a pull request, and destroys the sandbox. Sandbox creation may incur E2B charges. The worker runs `npm ci` in the sandbox when the repository root has a `package-lock.json`; the agent installs anything else from the allowed registries (`PACKAGE_REGISTRIES` in `milestone/dependencies.ts`). Other hosts, including GitHub, are blocked. Branch protections or repository policy may prevent publication.

The default E2B image has Node 20, about 0.5 GB of RAM and no Rust, Go or Python tooling. Build the agent image once with `npm run build-template --prefix milestone` (needs `E2B_API_KEY`; it prints the template name, `eniloop-agent`), then set `E2B_TEMPLATE=eniloop-agent` wherever the worker runs, including Vercel and Cloud Run. The image has Node 22, pnpm, Python 3 with uv, pytest and ruff, Rust, Go, ripgrep, jq and the Postgres client, on 2 vCPUs and 4 GB of RAM. Rebuild it after editing `milestone/build-template.ts`. Without `E2B_TEMPLATE` the worker falls back to the default image.

Use **Stop run** on an active execution to prevent retries and revoke its lease. The worker checks for a revoked lease every two seconds and shuts down an active sandbox; an in-flight model request may take longer to return.
4. Start a trusted SIE server at the configured URL with the ranking model and a generation model available (see the [SIE quickstart](https://github.com/superlinked/sie#quickstart)). Run `npm run dev` and visit `http://localhost:3000`. Startup fails if SIE cannot be reached or either model is unavailable or lacks the required capabilities. Sign in and use **Install GitHub App** in Connectors to grant repository access. Return to Connectors, refresh repositories, and select one to connect. Execution pages refresh automatically every 10 seconds while visible.

The selected repository and encrypted GitHub user token persist in Postgres. GitHub access is checked when selecting a repository and again by the worker. Tokens expire and require another sign-in. `npm run dev` and `npm start` launch the worker alongside the web app; stopping either process stops both. The worker uses the same `DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY`. In deployments that manage services independently, run the worker separately and supervise both processes. Runs must identify the requester by their numeric GitHub user ID and the repository by its full name. Select an open issue and start a run to snapshot it, pin the default branch commit, and queue execution. The picker shows issues among the first 100 open items. Run status and the execution timeline appear on Home; refresh to see updates. Use HTTPS for non-local deployments; `BASE_URL` must be the exact public origin.

On Vercel, standalone coding runs register a Vercel Queues message before starting inspection. A run can hand off between inspection, planning, checkout, and agent turns. The queue keeps delivering until the job finishes, and Postgres keeps the same attempt across handoffs. If a queued sandbox reaches its 30-minute runtime, E2B pauses it and retains it for another day. `CRON_SECRET` still authenticates scheduled polls.

For a separate Cloud Run worker pool, build `Dockerfile.worker` and deploy one instance with the same `DATABASE_URL` and `CREDENTIAL_ENCRYPTION_KEY` as the app, plus `E2B_API_KEY`, `SIE_BASE_URL`, `SIE_CODE_MODEL`, optional `SIE_API_KEY` and `SIE_MODEL`, and the GitHub App variables described below. The database and SIE server must be reachable from GCP; `localhost` refers to the worker container. Use Secret Manager for sensitive values and a dedicated service identity. The worker needs GitHub and E2B outbound access.

After the worker is running and verified, set `WORKER_MODE=external` on the Vercel app and redeploy. This disables its direct scheduling, cron worker pass, and queue consumer; the separate worker polls the existing database. Drain or stop in-flight runs before switching modes. Setting this variable without a running worker leaves jobs queued. The worker processes one coding job at a time, with a 30-minute sandbox and a two-minute agent shell-command timeout. Cloud Run may interrupt instances, so an interrupted job may retry after its lease expires.

To enable queue-based scaling, set `ENILOO_WORKER_POOL_RESOURCE=projects/PROJECT_ID/locations/REGION/workerPools/POOL_NAME` and optionally `WORKER_MAX_INSTANCES` (default 4, maximum 100) on the worker. Use Cloud Run manual scaling, start at one instance, and grant the worker service account permission to read and update that worker pool. Workers elect one scaler with a PostgreSQL transaction advisory lock. Every 15 seconds it counts queued and active coding jobs and scales up to the configured maximum. It scales down to one instance only when coding, replay and webhook work are all idle, and it does not add instances while its own worker cannot run coding jobs (for example SIE is down).

Cloud Run chooses which instance to stop, so a scale-down first takes a second advisory lock. Every claim (coding jobs, replays, webhook deliveries) tries that lock in the same statement and gets nothing while it is held. The scaler then counts work again, resizes the pool, waits until Cloud Run reports the change settled (up to 5 minutes), and releases the lock. Work that arrives in the meantime waits a few seconds. If the scaler dies, its connection closes and the lock goes with it. A worker that receives `SIGTERM` stops claiming work. Scaler failures are logged and leave the current instance count in place; monitor the logs and queue age.

If SIE is unreachable or lacks the configured models, the worker still starts and keeps processing webhooks and replays. It re-checks SIE every 30 seconds, logs why, and claims coding jobs only once the check passes.

Cloud Run may still interrupt an instance for its own reasons. An interrupted coding job relies on its lease expiring and can retry rather than continue from its last command; a sandbox may live until its 30-minute timeout. Verify recovery and external GitHub writes end to end before relying on autoscaling in production.

## Tickets

In **Tickets**, choose **New ticket**, write the description in Markdown, and switch to **Preview** to check it. Creating a ticket posts a GitHub issue as the signed-in user in the connected repository. Select its labels from the repository's GitHub labels. Setting labels requires push access.

## Loops

For an existing database, apply `psql "$DATABASE_URL" -f milestone/migrate-workflows.sql` before running the updated app and worker. Fresh databases get the same tables and columns from `milestone/schema.sql`.

Open **Loops**, create or edit a workflow, then validate and save it. **Run workflow** starts the displayed saved version against an open issue in the connected repository. The workflow, issue, and base commit are pinned when the run is queued. The workflow’s **Executions** link shows its runs for the selected repository. To follow up on feedback, choose a previous execution and add review notes or a GitHub pull request, review, or comment link from the connected repository. The app loads excerpts of the linked feedback before starting the offline agent. The new execution retains a link to the original. For an existing database, apply `psql "$DATABASE_URL" -f milestone/migrate-regression-proposals.sql` and then `psql "$DATABASE_URL" -f milestone/migrate-proposal-replays.sql` before restarting the app and worker. Each proposal contains a rule and optionally a test. A test needs a known buggy commit, an expected failure marker, and a fresh successful replay before approval; older proposals without a marker need a new proposal version.

Verification runs shell commands in the sandbox checkout. For a regression replay, enter the buggy SHA, fixed SHA, expected assertion text, and test command on separate lines. The worker runs the same command in a clean sandbox for each commit. The buggy commit must fail with the expected assertion and the fixed commit must pass. Both outputs appear in the execution timeline. A failed workspace check must pass a later workspace check before publication. Replay has its own pass or fail state.

An approval step saves the current patch and pauses the run. A signed-in user with GitHub admin or maintain access can approve or reject it from the execution link after connecting the same repository. Approval resumes the same version and patch. A draft PR step publishes a draft through the GitHub App. The assistant uses the configured SIE model and previews its proposal before applying it to the canvas.

### Automatic workflow triggers and auto-merge

For existing databases, apply `psql "$DATABASE_URL" -f milestone/migrate-task-triggers.sql` and `psql "$DATABASE_URL" -f milestone/migrate-github-deliveries.sql`. Configure `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PEM, with newlines encoded as `\n` in `.env`), and `GITHUB_WEBHOOK_SECRET` on the app and worker. In the GitHub App settings enable webhooks, use `https://YOUR_ORIGIN/api/webhooks/github`, set the same webhook secret, and subscribe to **Issues**. The URL must be publicly reachable. Install the app on the repository and allow its Contents and Pull requests write permissions and Issues read permission.

In Loops, select the trigger step, choose **When a GitHub issue is opened**, and save. The workflow is bound to the selected repository and runs for new issues only. A repository administrator or maintainer must save the workflow and retain access. Each issue starts at most one run per workflow. Accepted deliveries are stored in PostgreSQL and the worker retries processing errors. Deliveries that fail before the app accepts them must be redelivered from GitHub. Automatic runs use installation tokens, so they do not depend on a signed-in session.

Subscribe the GitHub App to **Issue comment** for issue and PR conversations and **Pull request review comment** for inline PR comments. Grant Issues and Pull requests write access so the app can reply. Set `GITHUB_BOT_LOGIN` on the worker to the bot login without `[bot]` (this app uses `eniloo-dev`). Both `@eniloo-dev` and `@eniloo-dev[bot]` work for that login. A comma-separated list accepts extra names, such as `eniloo,eniloo-dev`. The value is the text Eniloop matches in comments, so a different name works as long as people use it.

A connected repository maintainer can write `@eniloo-dev update the README header` or `@eniloo-dev explain the failure in #123`. The worker passes same-repository issue references to the agent. Direct requests use the sender’s repository connection, or the sole connection when another maintainer sends the request. An open issue can produce a new PR. An open PR receives edits on its existing same-repository head branch. If that head changes before publication, the run stops. Fork and default-branch heads are excluded. The worker replies in the conversation with the result.

Use `@eniloo-dev #workflow-name` to run a saved workflow on the issue or PR. The tag is the workflow name in lowercase with spaces and punctuation replaced by hyphens and must match exactly one connected workflow. The workflow keeps its configured checks, approval steps, and publishing behavior. Automatic merge applies only to PRs the workflow creates.

For other integrations, select **When an integration sends a task**. A trusted adapter can POST to `/api/webhooks/tasks` with `X-Eniloo-Signature-256: sha256=...`, the HMAC-SHA256 of the exact request body using `TASK_WEBHOOK_SECRET`. The JSON body is `{"owner":"GITHUB_NUMERIC_USER_ID","workflow":"WORKFLOW_UUID","version":1,"source":"whatsapp","event_id":"PROVIDER_EVENT_ID","title":"Fix login","body":"Task details"}`. Use the latest saved version and a stable event ID for retries. The adapter must authenticate and authorize senders before forwarding a task; this endpoint trusts the shared secret and does not implement a WhatsApp connection. It returns a run ID. Never expose the secret to end users.

To enable auto-merge for specific GitHub issues, select a GitHub issue label in the PR step and save as a repository maintainer. Choose **Disabled** to turn it off. The worker requires a passing verification that does not modify the workspace after the last agent step, checks the issue's current label and the workflow owner's current maintainer permission, then asks GitHub to enable auto-merge for the generated PR. GitHub auto-merge must be enabled for the repository; branch rules, required checks and approvals still apply. If GitHub says the PR is immediately mergeable and the default branch is unprotected, the worker merges the verified head directly after checking the base commit. GitHub does not require optional CI checks to finish before merging: configure required status checks and require the branch to be up to date to protect merges against later changes to the base branch. If the label is missing, verification has not passed, or GitHub rejects the request, the PR remains available for review and the run records the reason. Label conditions apply when auto-merge is requested: removing a label afterward does not cancel GitHub auto-merge. Disable it in GitHub if needed. Integration tasks without a GitHub issue do not match an issue-label policy.

Agent steps receive the issue and up to three recent results from earlier steps on the path that ran. The **Step inputs** event shows which summaries, verification exit codes and log excerpts, or replay verdicts the agent received. These results are saved with approval checkpoints and restored on resume.

## Docker

`docker compose up -d --build` starts Postgres, the app (port 3000) and the worker. Settings are read from `.env`; `DATABASE_URL` is overridden to use the `db` service, whose password defaults to `eniloo` (set `POSTGRES_PASSWORD` to change it). `milestone/schema.sql` is applied only when the `pgdata` volume is first created; apply later `milestone/migrate-*.sql` files with `docker compose exec -T db psql -U eniloo -d eniloo < milestone/migrate-….sql`. `SIE_BASE_URL` must be reachable from inside the containers (`localhost` is not).

To move data from an existing local database: `pg_dump "$DATABASE_URL" --data-only --no-owner --disable-triggers -f data.sql`, then `docker compose up -d --wait db` and `docker compose exec -T db psql -v ON_ERROR_STOP=1 -U eniloo -d eniloo < data.sql` into the fresh volume. Keep the dump private: it contains encrypted tokens and sessions, and the same `CREDENTIAL_ENCRYPTION_KEY` is needed to read them.

On Home, Agent mode starts a coding run from a task description, optionally including an open issue number. For issue-free tasks, select **Create a pull request for changes** to publish; otherwise the patch is available in execution activity. Select Chat mode to talk to the selected model without starting a run. A run's thread answers questions about that run (using the run's model or `SIE_CODE_MODEL`). For an existing database, apply `psql "$DATABASE_URL" -f milestone/migrate-thread-messages.sql` (with Docker: `docker compose exec -T db psql -U eniloo -d eniloo < milestone/migrate-thread-messages.sql`).
