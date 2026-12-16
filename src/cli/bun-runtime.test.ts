import assert from 'node:assert/strict';
import test from 'node:test';
import { bunPackage, findBun } from './bun-runtime.ts';

test('selects the matching Bun binary package', () => {
  assert.equal(bunPackage({ platform: 'linux', arch: 'x64', musl: false }), '@oven/bun-linux-x64');
  assert.equal(bunPackage({ platform: 'linux', arch: 'arm64', musl: true }), '@oven/bun-linux-aarch64-musl');
  assert.equal(bunPackage({ platform: 'darwin', arch: 'arm64', musl: false }), '@oven/bun-darwin-aarch64');
  assert.equal(bunPackage({ platform: 'win32', arch: 'x64', musl: false }), '@oven/bun-windows-x64');
  assert.equal(bunPackage({ platform: 'linux', arch: 'ia32', musl: false }), undefined);
});

test('uses the platform binary, or the source-checkout fallback', () => {
  const platform = { platform: 'linux' as const, arch: 'x64', musl: false };
  const resolve = (id: string) => id.startsWith('@oven/') ? '/packages/bun/package.json' : '/packages/bun-wrapper/bin/bun.exe';
  assert.equal(findBun(platform, resolve, () => true), '/packages/bun/bin/bun');
  assert.equal(findBun(platform, resolve, path => path.includes('bun-wrapper')), '/packages/bun-wrapper/bin/bun.exe');
  assert.throws(() => findBun(platform, resolve, () => false), /optional dependencies/);
});
