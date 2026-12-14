import { Sandbox as E2BSandbox, type SandboxOpts } from 'e2b';
import { errorField, type CommandSandbox, type FileSandbox } from '../runtime/shared.ts';

// Sandboxes stay closed to the internet except for package registries, so the agent can install dependencies.
// Domain allow rules also let the sandbox reach the default DNS server (8.8.8.8).
export const PACKAGE_REGISTRIES = [
  'registry.npmjs.org', 'registry.yarnpkg.com', // npm, yarn
  'pypi.org', 'files.pythonhosted.org', // pip, uv, poetry
  'crates.io', 'index.crates.io', 'static.crates.io', // cargo
  'proxy.golang.org', 'sum.golang.org', // go modules
  'rubygems.org', 'index.rubygems.org', // bundler
  'repo.maven.apache.org', 'repo1.maven.org', 'plugins.gradle.org', 'services.gradle.org', // maven, gradle
  'api.nuget.org', // dotnet
];
export const SANDBOX_NETWORK = { allowOut: PACKAGE_REGISTRIES, denyOut: ['0.0.0.0/0'] };

// Agent sandboxes use the custom template from build-template.ts when E2B_TEMPLATE is set, else E2B's default image.
export function createAgentSandbox(options: SandboxOpts) {
  const template = process.env.E2B_TEMPLATE?.trim();
  const opts = { ...options, network: SANDBOX_NETWORK };
  return template ? E2BSandbox.create(template, opts) : E2BSandbox.create(opts);
}

/** Avoid running repository install scripts before supervised approval. */
export async function prepareDependencies(sandbox: CommandSandbox & FileSandbox, workspace: string, budget: (timeout: number) => number, shouldInstall?: () => Promise<boolean>): Promise<string> {
  if (shouldInstall && !await shouldInstall()) {
    const path = `${workspace}/.git/info/exclude`;
    const existing = await sandbox.files.read(path).catch(() => '');
    await sandbox.files.write(path, `${existing}\nnode_modules\n`);
    return 'Automatic dependency installation was skipped in the current agent mode. Request approval before installing dependencies.';
  }
  return installDependencies(sandbox, workspace, budget);
}

// Install the lockfile's dependencies so the agent starts with a working node_modules.
// Failures are reported, not thrown: the agent can still work, and can retry npm itself.
export async function installDependencies(
  sandbox: CommandSandbox & FileSandbox, workspace: string, budget: (timeout: number) => number
): Promise<string> {
  const exists = (file: string) => sandbox.files.read(`${workspace}/${file}`).then(() => true, () => false);
  const locked = await exists('package-lock.json');
  if (!locked && !await exists('package.json')) {
    return 'No package.json or package-lock.json at the repository root; dependencies were not installed. If the project lives in a subdirectory, install its dependencies there once with its package manager.';
  }
  try {
    // Keep node_modules out of the recorded diff even when the repository does not ignore it.
    await sandbox.commands.run(`printf 'node_modules\\n' >> ${workspace}/.git/info/exclude`, { timeoutMs: budget(30000) });
    // Without a lockfile, install from package.json but do not write a new lockfile into the diff.
    await sandbox.commands.run(`${locked ? 'npm ci' : 'npm install --no-package-lock'} --no-audit --no-fund --no-progress`, { cwd: workspace, timeoutMs: budget(300000) });
    return locked ? 'Installed dependencies from package-lock.json in the sandbox.' : 'Installed dependencies from package.json in the sandbox (no lockfile).';
  } catch (error) {
    if (error instanceof Error && /time budget/.test(error.message)) throw error;
    const stderr = errorField(error, 'stderr');
    // eslint-disable-next-line no-control-regex
    const detail = typeof stderr === 'string' ? stderr.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(-300) : '';
    return `Dependencies could not be installed${detail ? `: ${detail}` : '.'}`;
  }
}
