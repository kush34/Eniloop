import type { CommandSandbox } from './shared.ts';

export const workspaceChangesKind = 'workspace_changes';
type WorkspaceFile = { path: string; status: 'added' | 'modified' | 'deleted' };
export type WorkspaceChanges = { count: number; files: WorkspaceFile[]; patch?: string; partial?: boolean };

const previewBytes = 8000;

async function patchPreview(sandbox: CommandSandbox, cwd: string, baseSha: string) {
  // Intent-to-add includes new files in the diff while a temporary index leaves the agent's staging intact.
  const { stdout } = await sandbox.commands.run(
    `scratch=$(mktemp -d) && trap 'rm -rf "$scratch"' EXIT && cp "$(git rev-parse --git-path index)" "$scratch/index" && export GIT_INDEX_FILE="$scratch/index" && git add -N -- . && git --no-optional-locks diff --no-ext-diff --no-textconv --no-color --no-renames --src-prefix=a/ --dst-prefix=b/ ${baseSha} -- | head -c ${previewBytes + 1}`,
    { cwd, timeoutMs: 3000 },
  );
  return stdout;
}

export function readWorkspaceChanges(message: string): WorkspaceChanges | undefined {
  try {
    const snapshot: WorkspaceChanges = JSON.parse(message);
    if (!Number.isSafeInteger(snapshot?.count) || !Array.isArray(snapshot.files) || snapshot.count < snapshot.files.length) return;
    if (snapshot.patch !== undefined && typeof snapshot.patch !== 'string') return;
    if (snapshot.partial !== undefined && typeof snapshot.partial !== 'boolean') return;
    if (snapshot.files.every(file => file && typeof file.path === 'string' && ['added', 'modified', 'deleted'].includes(file.status))) return snapshot;
  } catch { /* Ignore an incomplete snapshot. */ }
}

export function workspaceChangeReporter(cwd: string, baseSha: string, emit: (kind: string, message: string) => Promise<void>) {
  let previous: string | undefined;
  return async (sandbox: CommandSandbox) => {
    if (!/^[\da-f]{40}$/i.test(baseSha)) return;
    try {
      const { stdout } = await sandbox.commands.run(
        `git --no-optional-locks diff --no-ext-diff --no-renames --name-status -z ${baseSha} -- && printf '\\0' && git --no-optional-locks ls-files --others --exclude-standard -z`,
        { cwd, timeoutMs: 3000 },
      );
      // The two NUL-delimited lists are separated by an empty record.
      if (!stdout.endsWith('\0')) return;
      const entries = stdout.split('\0');
      const separator = entries.indexOf('');
      if (separator % 2 !== 0) return;
      const files = new Map<string, WorkspaceFile['status']>();
      for (let index = 0; index < separator; index += 2) {
        const status = entries[index];
        files.set(entries[index + 1], status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified');
      }
      for (const path of entries.slice(separator + 1, -1)) files.set(path, 'added');
      const snapshot: WorkspaceChanges = { count: files.size, files: [] };
      let length = 0;
      for (const [path, status] of files) {
        const file = { path, status };
        length += JSON.stringify(file).length + 1;
        if (length > 7000 || snapshot.files.length === 40) break;
        snapshot.files.push(file);
      }
      if (files.size) {
        const patch = await patchPreview(sandbox, cwd, baseSha).catch(() => '');
        if (patch) {
          const budget = 15500 - JSON.stringify(snapshot).length - 32;
          let length = 0;
          const lines: string[] = [];
          for (const line of patch.match(/[^\n]*\n/g) ?? []) {
            length += JSON.stringify(line).length - 2;
            if (length > budget) break;
            lines.push(line);
          }
          snapshot.patch = lines.join('');
          snapshot.partial = snapshot.patch !== patch || new TextEncoder().encode(patch).length > previewBytes;
        }
      }
      const message = JSON.stringify(snapshot);
      if (message === previous) return;
      await emit(workspaceChangesKind, message);
      previous = message;
    } catch { /* A progress snapshot must not interrupt the execution. */ }
  };
}
