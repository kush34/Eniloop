# Worker foundation

The worker leases jobs, generates a plan with SIE, and runs its coding agent in an E2B checkout of the pinned commit. It records the result and diff, pushes a run-specific branch, and opens a pull request. The worker host needs Git and outbound GitHub access; set `E2B_API_KEY` and configure SIE with a tool-capable code model. The sandbox needs Git and the tools required by the repository; its network is limited to package registries (npm, Yarn, PyPI, crates.io, Go, RubyGems, Maven/Gradle, NuGet; see `PACKAGE_REGISTRIES` in `dependencies.ts`) and everything else is denied. When the repository root has a `package-lock.json`, the worker runs `npm ci` in the sandbox after checkout; a failed install is reported in the run activity without failing the run. Other ecosystems (pip, cargo and so on) must be installed by the agent, and the sandbox image must include their tools. Bundles are limited to 100 MB and diffs to 16,000 bytes; runs exceeding these limits fail.

For development only, use a dedicated PostgreSQL database, apply `db/schema.sql` with `psql`, run `npm install` here, and start `DATABASE_URL=... CREDENTIAL_ENCRYPTION_KEY=... npm run worker` with the same database and encryption key as the Next.js app. The worker checks the saved user credential and repository access before inspection. Never expose the database directly to users: operational controls are not implemented.

The enqueue operation verifies the user's current GitHub access, atomically inserts the issue snapshot, pinned commit and job, and uses `request_key` to prevent duplicates. The worker retains events per attempt and retries at most three times. A failed attempt is not evidence of a successful inspection. A truncated tree fails explicitly. Set `SIE_BASE_URL` and `SIE_CODE_MODEL` to a trusted server and a tool-capable generation model served by it; optionally set `SIE_API_KEY` and `SIE_MODEL` (ranking, default `Qwen/Qwen3-Reranker-0.6B`). The server must serve both models. The worker ranks up to 500 paths and sends the issue and top five files (at most 50 KB each) to SIE for planning. Ranking can miss relevant files; the plan is not evidence that code or checks were run. A missing or unavailable SIE server fails the run.

## GitHub connection

Use the Next.js app and follow `docs/SETUP.md`. The separate `server.ts` is an older development prototype and does not persist connections. The Next.js app provides issue selection, enqueues runs, and displays their status and timeline. Runs inserted by trusted tooling must use the numeric GitHub user ID as `requester`, and the connected full repository name as `repository`. The worker refuses runs without a matching unexpired connection and rechecks GitHub access before reading the tree.

Set `E2B_TEMPLATE=eniloop-agent` after running `npm run build-template` to run agents on the custom image (Node 22, pnpm, uv/pytest, Rust, Go, ripgrep; 4 GB RAM) instead of E2B's default. See `docs/SETUP.md`.

## Personal WhatsApp connector

The independently managed Baileys service requires `DATABASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `SIE_BASE_URL`, `SIE_CODE_MODEL`, and `WHATSAPP_ENABLED=true`. From the repository root, start it with `npm run whatsapp --prefix src/worker`. Apply `src/worker/db/migrate-whatsapp.sql` for an existing database. Link an account from the app's Connectors page and keep the WhatsApp service running. Encrypted connection state and inbox/outbox records are stored in PostgreSQL.

The WhatsApp service does not claim coding jobs or run E2B sandboxes. It creates tasks only through `src/lib/runs.enqueueRun`; the coding worker executes them. The optional Dockerfile and Compose file do not change the existing app or worker startup.

Inbox and outbox work is claimed with PostgreSQL row locks and recoverable leases, with bounded retries and stable reply deduplication keys. Unauthorized sender messages are retained as failed inbox records. The service uses a per-account PostgreSQL advisory lock, refreshes expired QR sessions by reconnecting, and closes sockets during disconnect and graceful shutdown.
