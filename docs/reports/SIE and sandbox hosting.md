# Run SIE and sandboxes on your infrastructure

**Both SIE and E2B offer self-hosted Docker-based deployments** that can avoid their hosted per-use charges. SIE serves inference models; E2B provides isolated environments in which the worker runs agent commands. In this project the worker runs the OpenAI Agents SDK loop between them, with SIE as the model backend. Self-hosting shifts costs to hardware, electricity, storage, and operations, and neither component has yet been deployed locally or tested together here.

## SIE serves models; the worker drives the agent

EniLoo uses the SIE SDK first to **score repository paths** against the issue, then to generate an implementation plan. During coding, the worker sends the conversation and a shell-tool definition to SIE. The model chooses tool calls; the worker validates them, runs commands inside an E2B sandbox, and sends output back to SIE. This loop lives in the application, not in SIE itself ([worker.mjs](../../src/worker/worker.mjs), [agent.mjs](../../src/worker/agent.mjs)). The sandbox is offline, and the GitHub credential remains on the worker. The worker currently records a diff but **does not create a PR**.

This design makes SIE the inference layer for an agentic system: the model can propose actions, while the application supplies the loop, tools, state, limits and permission boundaries. Changing where SIE runs can preserve that division. The configured model's finite context still matters: the observed 8,192-token limit applies to the model, not to whether it is locally or remotely hosted ([SIE tool calling](https://superlinked.com/docs/generate/tool-calling)).

## SIE has a GPU Docker image, but model fit needs a test

The official quickstart documents the CUDA SGLang image `ghcr.io/superlinked/sie-server:latest-cuda12-sglang` for generation with `--gpus all`; its CPU default image is documented for non-generation tasks. The published command mounts a Hugging Face cache volume to avoid downloading the same weights repeatedly ([SIE quickstart](https://superlinked.com/docs/quickstart)). A self-hosted endpoint would replace the hosted URL in `SIE_BASE_URL`; model IDs must match the locally advertised models and support scoring or tool calling as appropriate.

This machine reports an **RTX 4070 Laptop GPU with 8,188 MiB VRAM**. That does not establish that the chosen 4B model, runtime, and context cache fit or perform adequately; a real cold start and inference test is needed. The documented `Qwen/Qwen3.5-4B:long-context` profile offers a larger context but also increases resource needs ([SIE tool calling](https://superlinked.com/docs/generate/tool-calling)). It also remains unverified whether a single local image supports both this app's reranker and generation model: image bundles differ, and the app currently expects one SIE endpoint. A two-endpoint configuration or gateway may be necessary ([SIE repository](https://github.com/superlinked/sie)).

## E2B Embed runs Firecracker through Docker Compose

The official **E2B Embed** project provides a single-host Docker Compose deployment of the E2B control plane and sandbox runtime. It is open source and requires no E2B Cloud account or license key; the SDK/API are intended to be compatible. The service uses **Firecracker microVMs**, so Compose launches the platform rather than replacing the sandbox boundary with an ordinary Docker container ([E2B Embed](https://github.com/e2b-dev/runtime/blob/main/embed/README.md), [Compose setup](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)).

The documented Compose prerequisites include Linux, KVM, `/dev/net/tun`, Docker Engine 27 or newer and Compose 2.24 or newer; the project recommends 12 GiB RAM and 20 GiB free disk. This machine reports KVM and tun devices, Docker 29.2.1, Compose 5.8.1, 31 GiB RAM, and about 40 GiB free disk. Those checks are encouraging, not a compatibility or performance test. The stack's setup changes host networking and kernel configuration; its API defaults to port 3000, which conflicts with Eniloop's default port. Its services bind publicly by default, so follow the deployment guide's network and TLS guidance ([Compose setup](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)).

The current worker uses E2B's JavaScript SDK, so the local stack's generated SDK endpoint and local API key are required; changing `E2B_API_KEY` alone is insufficient. Verify the installed SDK version, sandbox creation, file transfer, command execution, deletion, cancellation, and especially `allowInternetAccess: false` against the local instance before sending it real jobs. E2B's SDK has changed endpoint configuration over time ([E2B SDK changelog](https://github.com/e2b-dev/E2B/blob/main/packages/js-sdk/CHANGELOG.md)).

## Keep the sandbox boundary when reducing costs

A custom runner using plain Docker is another option, but it requires changing the worker's sandbox integration and does not provide the same isolation: standard containers share the host kernel. Do not expose a Docker control socket or GitHub credentials to agent code. gVisor can strengthen a Docker-compatible approach, with compatibility and performance tradeoffs ([Docker security](https://docs.docker.com/engine/security/), [gVisor architecture](https://gvisor.dev/docs/)). For this project, testing E2B Embed first is the more direct route because it retains the existing SDK and Firecracker architecture.

## Conclusion

Test local SIE model loading and tool calls first, followed by E2B Embed on a dedicated machine or VM with a non-conflicting port and restricted network access. Only switch application endpoints after verifying both scoring and generation, sandbox isolation, and cancellation. These checks establish feasibility before replacing hosted services; they do not depend on the still-unimplemented PR workflow.
