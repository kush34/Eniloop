# Self-hosted sandbox alternatives

## Can Docker run an isolated coding-agent sandbox?

### Takeaway
Docker can execute disposable local containers, but an ordinary container shares the host kernel and is not equivalent to a Firecracker microVM. gVisor is an additional sandbox layer that integrates with Docker; E2B's official Compose setup instead runs the E2B platform and Firecracker microVMs on a Linux machine.

### Cited Findings
- Docker warns that default capabilities and mounts can provide incomplete isolation, particularly with kernel vulnerabilities, and that Docker daemon access can be equivalent to host control. Never expose the Docker socket to an untrusted sandbox. — [Docker Engine security](https://docs.docker.com/engine/security/)
- Linux containers share a host kernel; NIST notes that shared-kernel design has a larger inter-object attack surface than a hypervisor. — [NIST application container security guide](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-190.pdf)
- gVisor's `runsc` OCI runtime integrates with Docker, intercepts application system calls in a per-sandbox userspace kernel, and trades some application compatibility and system-call-heavy performance for stronger isolation. — [gVisor architecture](https://gvisor.dev/docs/)
- E2B Embed's Docker Compose setup runs a control plane and Firecracker orchestrator on one Linux host. Its documented requirements include Linux x86-64 or arm64, KVM or nested virtualization, and a 4 KiB page kernel; arm64 requires Linux kernel 6.10 or newer. — [E2B Embed Compose README](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)
- Firecracker isolates guests using KVM, seccomp, namespaces, resource controls and a jailer; the maintainers recommend the jailer in production. — [Firecracker design](https://github.com/firecracker-microvm/firecracker/blob/main/docs/design.md)

### Inferences
- The E2B Compose option is preferable to a plain Docker runner when maintaining the current VM-based boundary matters; successful use still depends on checking hardware, networking and SDK compatibility.
- A direct Docker or gVisor runner is a substitute execution backend, not automatically a drop-in replacement for E2B's SDK create, file, command and kill APIs.

### Gaps
- No comparative security audit or performance benchmark for this specific worker and its target repositories was performed.

## What controls and costs remain?

### Takeaway
Self-hosting removes dependence on metered hosted sandbox calls only if all sandbox operations actually target the local service, but it does not eliminate hardware, electricity, storage, operations, software licensing or separate model-inference costs.

### Cited Findings
- Docker's `--network none` creates an isolated network stack containing only loopback. — [Docker none network](https://docs.docker.com/engine/network/drivers/none/)
- Docker offers explicit CPU and memory limits; `no-new-privileges` prevents processes from gaining new privileges. — [Docker container run](https://docs.docker.com/reference/cli/docker/container/run/); [Docker resource constraints](https://docs.docker.com/engine/containers/run/)
- In Docker rootless mode, both daemon and container run without root. Its cgroup CPU, memory and PID flags require cgroup v2 and systemd; the controls may be ignored if these conditions are unmet. — [Docker rootless mode](https://docs.docker.com/engine/security/rootless/); [Docker rootless resource limits](https://docs.docker.com/engine/security/rootless/tips/)
- gVisor notes that network-exposed services remain an attack path and that cgroups and network policy are needed for resource exhaustion and network control. — [gVisor security model](https://gvisor.dev/docs/architecture_guide/security/)
- Docker Engine is open source; Docker Desktop commercial licensing may differ. — [Docker Engine and licensing](https://docs.docker.com/engine/)

### Inferences
- Keep GitHub credentials and Docker control sockets outside the sandbox; use per-job disposable filesystems, deny outbound network by default, set CPU, RAM, PID and wall-clock limits, and destroy sandboxes on completion or cancellation.
- Local compute avoids per-call vendor charges, not the cost of the machine and administration; hosted VMs can still incur cloud compute charges.

### Gaps
- No dollar estimate is possible without the user's machine specs, energy rate, utilization, or deployment target.
