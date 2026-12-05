import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseUnifiedDiff } from './unified-diff.ts';

test('parses file hunks, change counts, and old/new line numbers', () => {
  const files = parseUnifiedDiff([
    'diff --git a/src/example.ts b/src/example.ts',
    'index 1111111..2222222 100644',
    '--- a/src/example.ts',
    '+++ b/src/example.ts',
    '@@ -4,3 +4,4 @@ function example()',
    ' unchanged',
    '-old value',
    '+new value',
    '+another value',
    ' tail',
    '\\ No newline at end of file',
  ].join('\n'));

  assert.deepEqual(files, [{
    name: 'src/example.ts',
    added: 2,
    removed: 1,
    binary: false,
    hunks: [{
      header: '@@ -4,3 +4,4 @@ function example()',
      lines: [
        { type: ' ', text: 'unchanged', oldLine: 4, newLine: 4 },
        { type: '-', text: 'old value', oldLine: 5, newLine: null },
        { type: '+', text: 'new value', oldLine: null, newLine: 5 },
        { type: '+', text: 'another value', oldLine: null, newLine: 6 },
        { type: ' ', text: 'tail', oldLine: 6, newLine: 7 },
      ],
    }],
  }]);
});

test('keeps binary files visible without treating metadata as changed lines', () => {
  assert.deepEqual(parseUnifiedDiff([
    'diff --git a/assets/logo.png b/assets/logo.png',
    'index 1111111..2222222 100644',
    'GIT binary patch',
  ].join('\n')), [{
    name: 'assets/logo.png',
    added: 0,
    removed: 0,
    binary: true,
    hunks: [],
  }]);
});
