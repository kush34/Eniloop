export type DiffLine = {
  type: '+' | '-' | ' ';
  text: string;
  oldLine: number | null;
  newLine: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = { name: string; added: number; removed: number; binary: boolean; hunks: DiffHunk[] };

export function sideBySideLines(lines: DiffLine[]): [DiffLine | null, DiffLine | null][] {
  const rows: [DiffLine | null, DiffLine | null][] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].type === ' ') {
      rows.push([lines[i], lines[i]]);
      i++;
      continue;
    }
    const removed: DiffLine[] = [], added: DiffLine[] = [];
    while (i < lines.length && lines[i].type !== ' ') {
      (lines[i].type === '-' ? removed : added).push(lines[i++]);
    }
    for (let j = 0; j < Math.max(removed.length, added.length); j++) rows.push([removed[j] ?? null, added[j] ?? null]);
  }
  return rows;
}

export function parseUnifiedDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldLine = 0, newLine = 0;

  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const path = line.match(/ b\/(.+)$/)?.[1] ?? line.slice('diff --git '.length);
      file = { name: path, added: 0, removed: 0, binary: false, hunks: [] };
      files.push(file);
      hunk = undefined;
      continue;
    }

    if (!file) continue;
    if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) {
      file.binary = true;
      hunk = undefined;
      continue;
    }
    if (line.startsWith('@@ ')) {
      const range = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!range) { hunk = undefined; continue; }
      oldLine = Number(range[1]);
      newLine = Number(range[3]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk || line.startsWith('\\ No newline at end of file')) continue;

    const marker = line[0];
    if (marker === ' ') {
      hunk.lines.push({ type: ' ', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ });
    } else if (marker === '+') {
      file.added++;
      hunk.lines.push({ type: '+', text: line.slice(1), oldLine: null, newLine: newLine++ });
    } else if (marker === '-') {
      file.removed++;
      hunk.lines.push({ type: '-', text: line.slice(1), oldLine: oldLine++, newLine: null });
    }
  }

  return files;
}
