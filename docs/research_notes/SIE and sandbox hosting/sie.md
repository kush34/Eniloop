# SIE self hosting

## Can SIE and the required models run locally in Docker?

### Takeaway
Yes, SIE publishes GPU and CPU images, but the documented Linux generation setup uses its NVIDIA CUDA SGLang image; CPU-only Docker is not documented for text generation. The current host has an NVIDIA RTX 4070 Laptop GPU with 8,188 MiB according to `nvidia-smi`; model fit and speed remain untested.

### Cited Findings
- Official Linux generation command is `docker run --gpus all -p 8080:8080 -v sie-hf-cache:/app/.cache/huggingface ghcr.io/superlinked/sie-server:latest-cuda12-sglang`. A separate `latest-cpu-default` image is provided for local non-generation inference. Models load on first request and the mounted volume persists the Hugging Face cache. — [SIE quickstart](https://superlinked.com/docs/quickstart)
- SIE is open source, and its self-hosted inference server does not charge per-token API fees; hardware, electricity, operations, and cloud compute still cost money. It provides score, generate and other operations. — [SIE documentation](https://superlinked.com/docs)
- SIE images are bundle-specific and select different dependencies and model families. The quickstart separately names a default CUDA image and the SGLang generation image. Whether the SGLang image advertises and serves BOTH the project's configured reranker and generation model simultaneously must be tested; the app currently points both calls to a single `SIE_BASE_URL`. — [SIE image documentation](https://github.com/superlinked/sie), [Quickstart](https://superlinked.com/docs/quickstart)
- `Qwen/Qwen3.5-4B` supports tool calling. Its default context is 8,192 tokens total; documented `Qwen/Qwen3.5-4B:long-context` offers 32,768 with corresponding memory/compute considerations. — [SIE tool calling](https://superlinked.com/docs/generate/tool-calling)
- SIE handles model switching and LRU eviction; the exact resident model count depends on model size and settings and each model has to fit available GPU memory. — [SIE documentation](https://superlinked.com/docs)

### Inferences
- If both models are present in a compatible image and meet the app's startup check, setting `SIE_BASE_URL` to the self-hosted endpoint and clearing `SIE_API_KEY` would route this app to local infrastructure. With separate image bundles/endpoints, application changes or an appropriate gateway may be needed.
- On an 8 GB GPU the full Qwen3.5-4B plus runtime and KV cache may be tight; do not promise it will fit without a real cold-start and inference test. A longer context requires additional memory.

### Gaps
- I did not pull images or perform local inference, and did not establish minimum VRAM or a reliable cost/latency for this laptop. The model-list API can indicate configuration availability without proving actual weights will load and generate.
