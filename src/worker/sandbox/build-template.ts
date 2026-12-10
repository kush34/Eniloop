import { defaultBuildLogger, Template } from 'e2b';
import { SANDBOX_CONTEXT_BASE } from './sandbox-context.ts';

// Builds the E2B template the coding agent runs in: common language toolchains and CLI tools on a bigger VM.
// Run `npm run build-template --prefix src/worker` (needs E2B_API_KEY), then set E2B_TEMPLATE to the name below.
export const TEMPLATE_NAME = 'eniloop-agent';
const GO_VERSION = '1.23.4';

const root = { user: 'root' };
export const template = Template()
  .fromImage('node:22-bookworm')
  .setEnvs({ GOTOOLCHAIN: 'local' })
  .runCmd([
    'apt-get update',
    'apt-get install -y --no-install-recommends build-essential pkg-config git curl wget ca-certificates jq zip unzip sqlite3 postgresql-client ripgrep fd-find python3 python3-pip python3-venv',
    'ln -sf "$(command -v fdfind)" /usr/local/bin/fd',
    'rm -rf /var/lib/apt/lists/*',
  ], root)
  .runCmd(`mkdir -p /opt/eniloo && printf '%s' '${Buffer.from(SANDBOX_CONTEXT_BASE).toString('base64')}' | base64 -d > /opt/eniloo/README.md && chmod 644 /opt/eniloo/README.md`, root)
  // pnpm and yarn come from corepack, which also honors a repository's packageManager field.
  .runCmd(['corepack enable', 'corepack prepare pnpm@latest --activate', 'npm install -g typescript'], root)
  .runCmd('pip3 install --no-cache-dir --break-system-packages uv pytest ruff', root)
  // Env vars set at build time do not reach sandbox commands, so Rust lives in the sandbox user's home, where rustup looks by default.
  .runCmd('curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path', { user: 'user' })
  .runCmd('ln -sf /home/user/.cargo/bin/* /usr/local/bin/', root)
  .runCmd([
    `curl -fsSL https://go.dev/dl/go${GO_VERSION}.linux-amd64.tar.gz | tar -C /usr/local -xz`,
    'ln -sf /usr/local/go/bin/go /usr/local/go/bin/gofmt /usr/local/bin/',
  ], root);

if (process.argv[1]?.endsWith('build-template.ts')) {
  const info = await Template.build(template, TEMPLATE_NAME, { cpuCount: 2, memoryMB: 4096, onBuildLogs: defaultBuildLogger() });
  console.log(`Built template ${info.name} (${info.templateId}). Set E2B_TEMPLATE=${info.name} for the worker.`);
}
