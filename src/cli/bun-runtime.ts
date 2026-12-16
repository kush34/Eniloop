import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

type Platform = { platform: NodeJS.Platform; arch: string; musl: boolean };

export function bunPackage({ platform, arch, musl }: Platform): string | undefined {
  const cpu = arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x64' : undefined;
  const os = platform === 'win32' ? 'windows' : platform === 'android' ? 'linux' : platform;
  if (!cpu || !['darwin', 'linux', 'windows', 'freebsd'].includes(os)) return undefined;
  const suffix = platform === 'android' ? '-android' : platform === 'linux' && musl ? '-musl' : '';
  return `@oven/bun-${os}-${cpu}${suffix}`;
}

function isMusl(): boolean {
  try {
    const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } };
    if (report.header) return !report.header.glibcVersionRuntime;
  } catch { /* Fall back to Alpine's marker. */ }
  return existsSync('/etc/alpine-release');
}

export function findBun(
  platform: Platform = { platform: process.platform, arch: process.arch, musl: process.platform === 'linux' && isMusl() },
  resolve: (id: string) => string = require.resolve,
  exists: (path: string) => boolean = existsSync,
): string {
  const name = bunPackage(platform);
  if (name) {
    try {
      const binary = join(dirname(resolve(`${name}/package.json`)), 'bin', platform.platform === 'win32' ? 'bun.exe' : 'bun');
      if (exists(binary)) return binary;
    } catch { /* The platform package may not be installed. */ }
  }
  // The source checkout uses Bun's postinstall, which moves the binary here.
  try {
    const binary = resolve('bun/bin/bun.exe');
    if (exists(binary)) return binary;
  } catch { /* Report an actionable error below. */ }
  throw new Error(`Bun is unavailable for ${platform.platform} ${platform.arch}. Reinstall Eniloop with optional dependencies enabled (npm install -g eniloop --include=optional).`);
}
