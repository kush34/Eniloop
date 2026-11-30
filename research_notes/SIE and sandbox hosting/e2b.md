# E2B self-hosting

## Can E2B run from Docker on our own server?

### Takeaway
Yes: official E2B Embed packages the control plane and Firecracker orchestration as a single-host Docker Compose stack. This is the full E2B runtime, not merely a Docker image used as a sandbox template; execution remains in Firecracker microVMs.

### Cited Findings
- Embed offers the same SDK/API as Cloud, runs on one Linux machine, is Apache-2.0, and requires neither E2B account nor license key. — [E2B Embed](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)
- The Docker Compose guide requires Linux with KVM and 4 KiB kernel pages, `/dev/kvm`, `/dev/net/tun`, Docker Engine >=27 and Compose >=2.24; recommends 12 GiB RAM and 20 GiB free disk. Initial setup downloads images and Firecracker artifacts from public internet. — [E2B Compose guide](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)
- Docker Compose `host-setup` changes kernel modules, system sysctls and networking, huge pages, and host directories; E2B recommends a dedicated machine or VM. Services bind ports on all interfaces by default, and Embed provides plain HTTP; restrict network access or tunnel, and handle TLS privately. Compose uses ports 3000 (API), 3001 (dashboard), 3002 (sandbox proxy), so 3000 conflicts with Eniloop's default local Next.js port. — [Compose guide](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md); [Embed guide](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)
- Setup generates its own team API key and SDK settings; these credentials are for the self-hosted instance, not a hosted E2B subscription. Its guide includes a JavaScript SDK smoke test. — [Compose guide](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)
- Self-hosting avoids E2B Cloud service charges; self-owned infrastructure, electricity or cloud VM, storage and operations remain costs. The inference and other vendor costs remain separate. — [E2B open source](https://e2b.dev/open-source); [Embed guide](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)

### Inferences
- Current project uses `Sandbox.create` from installed E2B SDK and reads `E2B_API_KEY`; SDK source also reads `E2B_API_URL`, `E2B_SANDBOX_URL`, and `E2B_DOMAIN`, so use the Compose-generated SDK settings and test compatibility instead of relying on an API key alone. Upstream SDK has deprecated direct URL environment variables, so verify project version. [E2B SDK changelog](https://github.com/e2b-dev/E2B/blob/main/packages/js-sdk/CHANGELOG.md)
- This workspace currently reports Linux x86_64, `/dev/kvm` and `/dev/net/tun` present, Docker client 29.2.1, Compose 5.8.1, 31 GiB total RAM and ~40 GiB available on `/`; these observations do not prove full install compatibility or sufficient available memory for both inference and sandbox. No service was installed or host modified.
- SDK `allowInternetAccess: false` must be verified on the Embed deployment; preserve no-internet behavior and isolation, network/host boundary, timeouts, cleanup before switching real jobs.

### Gaps
- The exact host-specific E2B networking configuration, current installed SDK compatibility with Embed, and effective egress isolation have not been tested. No live self-hosted sandbox was deployed. Actual monthly savings depend on workloads, existing cloud usage, and the chosen machine.
