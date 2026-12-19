#!/usr/bin/env bash
# Pack the CLI, install the tarball outside the repo, and check that it starts.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
(cd packages/cli && npm pack --pack-destination "$dir")
npm install --ignore-scripts --prefix "$dir/app" "$dir"/eniloop-*.tgz
cd "$dir"
export XDG_CONFIG_HOME="$dir/config"
eniloop="$dir/app/node_modules/.bin/eniloop"
"$eniloop" --help
"$eniloop" --version | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+'
# A local install must refuse to replace itself.
out=$("$eniloop" update 2>&1) && { echo "expected a non-zero exit"; exit 1; }
grep -q 'global npm install' <<<"$out"
# Starting a session loads the Bun entry point; without a terminal it must stop at the TTY check.
out=$(SIE_BASE_URL=http://127.0.0.1:1 SIE_CODE_MODEL=smoke "$eniloop" 2>&1 </dev/null) && { echo "expected a non-zero exit"; exit 1; }
echo "$out"
grep -qi 'terminal' <<<"$out"
# With no terminal, the packaged CLI can still take a task from the web.
ENILOOP_SERVE_DIST="$dir/app/node_modules/eniloop/dist" node --experimental-strip-types --test "$repo/src/cli/serve.test.ts"
