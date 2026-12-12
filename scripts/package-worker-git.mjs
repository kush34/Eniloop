import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

if (process.argv.includes('--if-vercel') && process.env.VERCEL !== '1') process.exit(0);

// Vercel installs only the root package, but the app imports the worker package.
if (process.env.VERCEL === '1') {
  execFileSync('npm', ['ci', '--prefix', 'src/worker'], { stdio: 'inherit' });
}

const run = (file, args) => execFileSync(file, args, { encoding: 'utf8' }).trim();
const git = run('sh', ['-c', 'command -v git']);
const https = join(run(git, ['--exec-path']), 'git-remote-https');
const sourceCertificates = ['/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/certs/ca-certificates.crt'].find(existsSync);
if (!sourceCertificates) throw new Error('Could not locate the system TLS certificate bundle for Git.');

const root = resolve('.worker');
const bin = join(root, 'bin');
const lib = join(root, 'lib');
rmSync(root, { recursive: true, force: true });
mkdirSync(bin, { recursive: true });
mkdirSync(lib);
copyFileSync(git, join(bin, 'git'));
copyFileSync(https, join(bin, 'git-remote-https'));
copyFileSync(sourceCertificates, join(root, 'ca-bundle.crt'));

// Git and its HTTPS helper run on Vercel's Linux runtime with its system glibc.
const dependencies = run('ldd', [git, https]);
if (dependencies.includes('=> not found')) throw new Error(`Git has unresolved shared libraries:\n${dependencies}`);
const glibc = /^lib(?:c|dl|m|mvec|pthread|resolv|rt|util|anl)\.so\./;
for (const [, name, path] of dependencies.matchAll(/^[ \t]*([^\s/]+) => (\/\S+)/gm)) {
  if (!glibc.test(name)) copyFileSync(path, join(lib, name));
}

const env = { ...process.env, GIT_EXEC_PATH: bin, GIT_SSL_CAINFO: join(root, 'ca-bundle.crt'), LD_LIBRARY_PATH: lib };
execFileSync(join(bin, 'git'), ['--version'], { env, stdio: 'inherit' });
// The capabilities exchange starts the HTTPS helper without opening a connection.
execFileSync(join(bin, 'git'), ['remote-https', 'origin', 'https://github.com'], { env, input: 'capabilities\n\n' });
