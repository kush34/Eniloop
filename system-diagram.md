# EniLoo proposed system architecture

Status: MVP proposal · 30 November 2026. This describes the intended system, not deployed infrastructure. Product behavior is defined in [PRD.md](PRD.md).

## Component diagram

```mermaid
flowchart TB
    User[Engineer or maintainer]
    GitHub[GitHub issues, PRs, reviews and checks]

    subgraph Control[EniLoo control plane]
        Web[Next.js dashboard and API]
        Hooks[Webhook verification and reconciliation]
        Gate[Authorization, replay gate and rule activation]
        DB[(Postgres: runs, jobs, versions and audit)]
        Artifacts[(Artifact storage: logs, diffs and replay output)]
    end

    subgraph Execution[Cloud worker]
        Jobs[Job leasing and orchestration]
        Evidence[Evidence collection and diagnosis]
        SIE[SIE related evidence reranking]
        Runner[Isolated checkout and command runner]
        Agent[Coding agent adapter]
        Replay[Replay evaluator]
    end

    User -->|Inspect, run, link feedback| Web
    User -->|Review and merge| GitHub
    Web -->|Permission and version checks| Gate
    Gate --> DB
    Web -->|Read state and enqueue jobs| DB
    Web -->|Authorized artifact reads| Artifacts
    GitHub -->|Signed events| Hooks
    Hooks -->|Deduplicate and synchronize| DB
    Jobs <-->|Lease jobs and persist results| DB
    Jobs -->|Fetch issue, commits and feedback| GitHub
    Jobs -->|Create draft PR; update confirmed ticket state| GitHub
    Jobs --> Runner
    Runner <-->|Scoped implementation tools| Agent
    Jobs --> Evidence
    Evidence <-->|Rank authorized source excerpts| SIE
    Evidence -->|Diagnosis and proposal versions| DB
    Jobs --> Replay
    Replay -->|Original, fixed, unseen and control cases| Runner
    Replay -->|Version-bound verdicts| DB
    Runner -->|Logs, diff and command outputs| Artifacts
    Jobs -->|Apply approved enabled rule snapshot| Runner
```

The worker owns GitHub write credentials; agent tools receive only the access needed for the checkout task. The API authorizes user actions and persists jobs. The approval gate evaluates stored evidence and permissions independently of agent output. SIE ranks evidence; it does not approve changes or establish causation.

## Ticket execution and improvement flow

```mermaid
sequenceDiagram
    actor U as Engineer or maintainer
    participant API as Next.js API
    participant DB as Postgres
    participant W as Cloud worker
    participant R as Isolated runner and agent
    participant GH as GitHub

    U->>API: Run selected ticket
    API->>GH: Verify repository access and fetch inputs
    API->>DB: Save snapshot, rule versions and idempotent job
    W->>DB: Lease execution job
    W->>R: Implement from pinned base and run checks
    R-->>W: Diff, tested commit and check output
    W->>GH: Open draft PR for reviewable change
    W->>DB: Record PR and attempt results
    Note over W,GH: Optional: request auto-merge only when maintainer policy and GitHub protections permit; otherwise human review
    U->>GH: Review and merge when required
    GH->>API: Signed merge webhook
    API->>DB: Record deduplicated confirmed merge
    W->>GH: Update ticket after confirmed merge

    U->>API: Link review comment or regression report
    API->>DB: Queue diagnosis
    W->>GH: Fetch attributable source evidence
    W->>DB: Save evidence-backed proposal version
    U->>API: Run replay
    API->>DB: Queue version-bound replay
    W->>R: Execute required comparison cases
    R-->>W: Raw outputs and artifacts
    W->>DB: Save per-case verdicts and gate outcome
    U->>API: Approve for future runs
    API->>DB: Check permission, current versions and replay gate
    alt Gate satisfied
        API->>DB: Record approval and eligible activation
        Note over API,GH: Repository test changes activate only after confirmed merge
    else Missing, stale or failed evidence
        API-->>U: Block approval with reason and recovery action
    end
```

## Storage and authority boundaries

| Boundary | Responsibility |
| --- | --- |
| Browser → API | Authenticate user; enforce repository permissions on reads and writes. Never trust UI-only approval gating. |
| GitHub → webhook handler | Verify signature and deduplicate delivery before state changes. Reconcile current GitHub state when ordering is uncertain. |
| Postgres → worker | Lease jobs durably; retain attempt history; use bounded retries and idempotency keys for external actions. |
| Worker → sandbox | Pin commit and rule versions, isolate files/processes, limit runtime/resources, and constrain tool access. |
| Source evidence → diagnosis | Preserve provenance and uncertainty; treat source text as data rather than instructions. |
| Replay → approval | Bind results to exact versions and reject stale or incomplete evidence. Store approval and activation atomically where possible. |
| Approved proposal → future run | Snapshot enabled, matching versions at run creation. Repository changes additionally depend on GitHub-confirmed merge. |

Postgres is the source of truth for execution state, job ownership, rule versions, replay decisions, and audit history. GitHub is the source of truth for repository permissions, commits, PR review, check events, and merge status. Artifact storage contains large outputs referenced by immutable identifiers and content hashes where practical.

For the MVP, webhook handling and the approval gate can be modules inside the Next.js application; diagnosis and replay can be modules in one worker. They do not require separate services. A Postgres-backed queue avoids introducing a separate broker initially.

## Failure handling

- Worker interruption: expire the lease, retain artifacts, and retry as a new attempt. Reconcile GitHub before repeating an external write.
- GitHub outage or revoked access: preserve local progress and show a connection blocker with a repair/retry action.
- Replay environment failure: retain the raw command failure and mark setup failed; do not count it as catching the original defect.
- Changed code, test, rule, or replay configuration: keep history and require current replay evidence before approval.
- Inconclusive attribution or missing source: record uncertainty and withhold proposals requiring unsupported claims.

Hosting, agent provider, artifact backend, sandbox technology, and operating budgets remain open decisions. Isolation is a required property; the diagram does not establish that a particular deployment already provides it.

Auto-merge is a workflow-specific opt-in. The backend evaluates a maintainer-approved policy against the actual current diff and checks, respects GitHub branch rules and required reviews, rechecks after changes, and records the decision. Ineligible or uncertain changes wait for human review. GitHub-confirmed merge remains authoritative.

Clarification and access failures pause the attempt and place its thread in Needs attention. Persist checkpoints and evidence; verify restored authorization and current repository state before resumption. Before a potentially overlapping execution starts, prompt the user; approved executions use separate checkouts. Workflow feedback links to its source and execution and is surfaced to the editor without changing workflow versions automatically. Snapshot per-workflow retry, time and usage limits for each run and stop safely when reached.
