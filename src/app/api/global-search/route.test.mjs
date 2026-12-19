import { test, expect, mock } from 'bun:test';
import { NextRequest } from 'next/server';

let signedIn = true;
let failTickets = false;
const repos = [{ id: 11, name: 'one/repo', installation: 1 }, { id: 22, name: 'two/repo', installation: 2 }];
mock.module('../../../lib/github', () => ({
  config: () => ({}),
  getSession: async () => signedIn ? { token: 'token', userId: 'user', csrf: 'csrf' } : null,
  repositories: async () => repos,
  allTickets: async (repo) => {
    if (failTickets && repo.id === 22) throw new Error('unavailable');
    return [{ number: repo.id, title: `Fix bug ${repo.id}`, state: 'open' }];
  },
}));
mock.module('../../../lib/connections', () => ({ ensureConnection: async () => repos[0] }));
mock.module('../../../lib/runs', () => ({ getThreadRuns: async (_user, repo) => [{ id: String(repo.id), title: `Fix bug ${repo.id}`, issue_number: 3, status: 'completed', workflow_name: null }] }));
mock.module('../../../lib/thread-chat', () => ({ getChats: async () => [
  ...repos.map(repo => ({ id: String(repo.id + 1), title: `Chat about bug ${repo.id}`, model: 'model', repository: repo.name, repository_id: String(repo.id) })),
  { id: '99', title: 'Personal bug chat', model: 'model', repository: null, repository_id: null },
] }));
const { GET } = await import('./route');

test('search returns matching records across authorized repositories with direct destinations', async () => {
  const response = await GET(new NextRequest('http://localhost/api/global-search?q=BUG'));
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.results.filter((result) => result.kind === 'thread')).toHaveLength(5);
  expect(data.results.filter((result) => result.id === 'chat-99')).toMatchObject([{ repository: 'Personal', switchRepository: false }]);
  expect(data.results.filter((result) => result.kind === 'execution')).toHaveLength(2);
  expect(data.results.filter((result) => result.kind === 'ticket')).toHaveLength(2);
  expect(data.results.some((result) => result.href === '/?tab=tickets&repo=22&ticket=22')).toBe(true);
  expect(data.results.some((result) => result.href === '/?tab=executions&run=22&repo=22')).toBe(true);
  expect(data.results.some((result) => result.href === '/?tab=home&chat=23' && result.switchRepository)).toBe(true);
  expect(data.selectedRepositoryId).toBe(11);
});

test('reports partial failures and does not expose records to signed-out users', async () => {
  failTickets = true;
  const data = await (await GET(new NextRequest('http://localhost/api/global-search?q=bug'))).json();
  expect(data.failed).toContain('Tickets in two/repo');
  expect(data.results.some((result) => result.kind === 'ticket' && result.repositoryId === 22)).toBe(false);
  signedIn = false;
  const disconnected = await (await GET(new NextRequest('http://localhost/api/global-search?q=bug'))).json();
  expect(disconnected.signedOut).toBe(true);
  expect(disconnected.results).toEqual([]);
});
