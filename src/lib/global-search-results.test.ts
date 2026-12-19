import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { matchGlobalResults, type GlobalSearchResult } from './global-search-results.ts';

const result = (kind: GlobalSearchResult['kind'], title: string, searchText = ''): GlobalSearchResult => ({ kind, id: title, title, searchText, repositoryId: 1, repository: 'owner/repo', detail: '', href: '/' });
test('matches actual content case-insensitively in all categories', () => {
  const data = [result('thread', 'Fix login'), result('execution', 'Fix login'), result('ticket', 'Fix login'), result('ticket', 'Another fix'), result('thread', 'Different', '#42')];
  assert.deepEqual(matchGlobalResults(data, ' FIX ').map(item => item.kind), ['thread', 'execution', 'ticket', 'ticket']);
  assert.equal(matchGlobalResults(data, '#42')[0].title, 'Different');
  assert.deepEqual(matchGlobalResults(data, 'missing'), []);
  assert.deepEqual(matchGlobalResults(data, ' '), []);
});
