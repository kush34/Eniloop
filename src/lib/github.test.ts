import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';
import { createIssue, displayedRepositories, equal, feedbackPullHead, getSession, githubAppInstallUrl, openIssues, openTickets, allTickets, putSession, deleteSession, repositoryLabels, reviewFeedback, pullRequestMergeStatus, pullRequestView } from './github.ts';

test('displayed repositories are cached per token and refresh fetches again', async t => {
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path === '/user/installations') { lookups++; return Response.json({ installations: [{ id: 4 }] }); }
    assert.equal(path, '/user/installations/4/repositories');
    return Response.json({ repositories: [{ id: lookups, full_name: `example/repo${lookups}` }] });
  });
  const first = await displayedRepositories('display-cache-token');
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 60_000);
  assert.deepEqual(await displayedRepositories('display-cache-token'), first);
  assert.equal(lookups, 1);
  assert.notDeepEqual(await displayedRepositories('other-display-cache-token'), first);
  assert.equal(lookups, 2);
  assert.notDeepEqual(await displayedRepositories('display-cache-token', true), first);
  assert.equal(lookups, 3);
});

test('GitHub App slugs and links produce the same installation URL', () => {
  const install = 'https://github.com/apps/eniloo-dev/installations/new';
  for (const app of ['eniloo-dev', ' github.com/apps/eniloo-dev  ', 'https://github.com/apps/eniloo-dev/', install]) {
    assert.equal(githubAppInstallUrl(app), install);
  }
  assert.throws(() => githubAppInstallUrl('https://example.com/apps/eniloo-dev'), /GITHUB_APP_SLUG/);
});

test('ticket creation sends raw Markdown and exact repository labels to GitHub and refreshes open issues', async t => {
  const repo = { id: 12, name: 'example/wisemon', installation: 4 };
  const draft = { title: 'Add ticket flow', body: '## Steps\n\n- [ ] Add **preview**', labels: ['good', 'type: bug'] };
  const issue = { number: 101, title: draft.title, body: draft.body, labels: draft.labels.map(name => ({ name })) };
  let posted = false;
  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/repos/example/wisemon/labels') {
      return Response.json(url.searchParams.get('page') === '1' ?
        Array.from({ length: 100 }, (_, index) => ({ name: `label ${index}` })) :
        [{ name: 'good' }, { name: 'hard' }, { name: 'med' }, { name: 'type: bug' }]);
    }
    assert.equal(url.pathname, '/repos/example/wisemon/issues');
    if (options.method === 'POST') {
      assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer test-ticket-token');
      assert.deepEqual(JSON.parse(String(options.body)), draft);
      posted = true;
      return Response.json(issue, { status: 201 });
    }
    return Response.json([{ number: 102, pull_request: {} }, ...(posted ? [issue] : [])]);
  });
  const token = 'test-ticket-token';
  const labels = await repositoryLabels(repo, token);
  assert.equal(labels.length, 104);
  assert.ok(draft.labels.every(label => labels.includes(label)));
  assert.deepEqual(await openIssues(repo, token), []);
  assert.deepEqual(await createIssue(repo, token, draft), {
    number: 101, title: draft.title, url: 'https://github.com/example/wisemon/issues/101', labels: draft.labels
  });
  assert.deepEqual(await openIssues(repo, token), [issue]);
});

test('all tickets include closed issues and their details, excluding pull requests', async t => {
  const repo = { id: 12, name: 'example/wisemon', installation: 4 };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get('state'), 'all');
    return Response.json([{ number: 7, title: 'Fixed', state: 'closed', body: 'Details', user: { login: 'author' }, created_at: '2026-01-01', updated_at: '2026-01-02', labels: [{ name: 'bug' }] }, { number: 8, pull_request: {} }]);
  });
  assert.deepEqual(await allTickets(repo, 'all-tickets-token'), [{ number: 7, title: 'Fixed', url: 'https://github.com/example/wisemon/issues/7', labels: ['bug'], body: 'Details', state: 'closed', author: 'author', created: '2026-01-01', updated: '2026-01-02' }]);
});

test('open tickets include issues after a full first page of pull requests', async t => {
  const repo = { id: 12, name: 'example/wisemon', installation: 4 };
  const pages: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/repos/example/wisemon/issues');
    assert.equal(url.searchParams.get('state'), 'open');
    assert.equal(url.searchParams.get('per_page'), '100');
    const page = url.searchParams.get('page')!;
    pages.push(page);
    if (page === '1') return Response.json(Array.from({ length: 100 }, (_, index) => ({ number: index + 2, pull_request: {} })));
    return Response.json([{ number: 1, title: 'Older ticket', labels: [{ name: 'good' }] }]);
  });
  assert.deepEqual(await openTickets(repo, 'ticket-pagination-token'), [
    { number: 1, title: 'Older ticket', url: 'https://github.com/example/wisemon/issues/1', labels: ['good'] },
  ]);
  assert.deepEqual(pages, ['1', '2']);
});

test('all tickets retain issue details and exclude pull requests', async t => {
  const repo = { id: 13, name: 'example/project', installation: 4 };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    assert.equal(new URL(input).searchParams.get('state'), 'all');
    return Response.json([{ number: 5, title: 'Closed issue', state: 'closed', body: 'Details', user: { login: 'author' }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', labels: ['bug'] }, { number: 6, pull_request: {} }]);
  });
  assert.deepEqual(await allTickets(repo, 'all-ticket-token'), [{ number: 5, title: 'Closed issue', url: 'https://github.com/example/project/issues/5', labels: ['bug'], state: 'closed', body: 'Details', author: 'author', created: '2026-01-01T00:00:00Z', updated: '2026-01-02T00:00:00Z' }]);
});

test('all tickets continue past 100 full pages of issue history', async t => {
  const repo = { id: 14, name: 'example/large', installation: 4 };
  const requested: number[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const page = Number(new URL(input).searchParams.get('page'));
    requested.push(page);
    return Response.json(page <= 100 ? Array.from({ length: 100 }, () => ({ pull_request: {} })) : [{ number: 1, title: 'Older issue', state: 'open' }]);
  });
  const tickets = await allTickets(repo, 'large-ticket-token');
  assert.equal(requested.length, 101);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].number, 1);
});

test('pull request checks expand GitHub Actions jobs into named CI steps', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path === '/repos/example/project/pulls/12') return Response.json({
      number: 12, title: 'Update the README', state: 'open', mergeable: true, mergeable_state: 'clean',
      head: { sha: 'a'.repeat(40), ref: 'eniloop/issue-1', repo: { id: 7 } },
      base: { ref: 'main', repo: { id: 7 } },
    });
    if (path === '/repos/example/project/actions/runs/1') return Response.json({ name: 'CI' });
    if (path === '/repos/example/project/commits/' + 'a'.repeat(40) + '/check-runs') return Response.json({
      check_runs: [{
        name: 'checks',
        status: 'completed',
        conclusion: 'success',
        started_at: '2026-12-05T21:00:00Z',
        completed_at: '2026-12-05T21:01:00Z',
        details_url: 'https://github.com/example/project/actions/runs/1/job/2',
      }],
    });
    if (path === '/repos/example/project/actions/jobs/2') return Response.json({
      steps: [
        { name: 'Set up job', status: 'completed', conclusion: 'success' },
        { name: 'Run actions/checkout@v6', status: 'completed', conclusion: 'success' },
        { name: 'Lint', number: 3, status: 'completed', conclusion: 'success', started_at: '2026-12-05T21:00:10Z', completed_at: '2026-12-05T21:00:20Z' },
        { name: 'Type check', status: 'in_progress', started_at: '2026-12-05T21:00:20Z' },
        { name: 'Complete job', status: 'completed', conclusion: 'success' },
      ],
    });
    if (path === '/repos/example/project/commits/' + 'a'.repeat(40) + '/status') return Response.json({
      statuses: [{ context: 'Vercel', state: 'success', target_url: 'https://example.com/deploy' }],
    });
    assert.fail(`Unexpected GitHub path ${path}`);
  });
  const view = await pullRequestView(repo, 'https://github.com/example/project/pull/12', 'token');
  assert.deepEqual(view?.checks.map(check => [check.name, check.status]), [
    ['ci / checks / lint', 'passed'],
    ['ci / checks / type check', 'running'],
    ['preview / deploy', 'passed'],
  ]);
  assert.equal(new Set(view?.checks.map(check => check.id)).size, view?.checks.length);
  assert.equal(view?.checks[0].url, 'https://github.com/example/project/actions/runs/1/job/2#step:3:1');
  assert.deepEqual([view?.title, view?.head, view?.base], ['Update the README', 'eniloop/issue-1', 'main']);
  assert.equal(view?.mergeStatus, 'clean');
});

test('pull request merge status distinguishes unknown, conflicts, requirements, and completed requests', () => {
  assert.equal(pullRequestMergeStatus({ mergeable: null, mergeable_state: 'unknown' }), 'unknown');
  assert.equal(pullRequestMergeStatus({ mergeable: false, mergeable_state: 'dirty' }), 'conflicts');
  assert.equal(pullRequestMergeStatus({ mergeable: true, mergeable_state: 'blocked' }), 'blocked');
  assert.equal(pullRequestMergeStatus({ draft: true, mergeable: true, mergeable_state: 'clean' }), 'draft');
  assert.equal(pullRequestMergeStatus({ state: 'closed', merged: true }), 'merged');
  assert.equal(pullRequestMergeStatus({ state: 'closed', merged: false }), 'closed');
});

test('pull request checks retain matrix results, failed actions, and failed job conclusions', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  const api = '/repos/example/project';
  const sha = 'a'.repeat(40);
  const jobs = [
    { name: 'build (20)', conclusion: 'failure', steps: [{ name: 'Test', conclusion: 'failure' }] },
    { name: 'build (22)', conclusion: 'success', steps: [{ name: 'Test', conclusion: 'success' }] },
    { name: 'validate', conclusion: 'failure', steps: [{ name: 'Run actions/github-script@v8', conclusion: 'failure' }] },
    { name: 'release', conclusion: 'cancelled', steps: [{ name: 'Prepare', conclusion: 'success' }] },
  ];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path === `${api}/pulls/12`) return Response.json({
      number: 12, head: { sha, repo: { id: 7 } }, base: { repo: { id: 7 } },
    });
    if (path === `${api}/commits/${sha}/status`) return Response.json({ statuses: [] });
    if (path === `${api}/actions/runs/1`) return Response.json({ name: 'CI' });
    if (path === `${api}/commits/${sha}/check-runs`) return Response.json({
      check_runs: jobs.map(({ name, conclusion }, index) => ({
        id: index + 10, name, status: 'completed', conclusion,
        details_url: `https://github.com/${repo.name}/actions/runs/1/job/${index + 10}`,
      })),
    });
    const job = jobs[Number(path.split('/').at(-1)) - 10];
    assert.ok(path.startsWith(`${api}/actions/jobs/`) && job, `Unexpected GitHub path ${path}`);
    return Response.json({ steps: job.steps.map(step => ({ ...step, number: 1, status: 'completed' })) });
  });
  const view = await pullRequestView(repo, 'https://github.com/example/project/pull/12', 'token');
  assert.deepEqual(view?.checks.map(({ name, status }) => [name, status]), [
    ['ci / build (20) / test', 'failed'],
    ['ci / build (22) / test', 'passed'],
    ['ci / validate / run actions/github-script@v8', 'failed'],
    ['ci / release / prepare', 'passed'],
    ['release', 'failed'],
  ]);
  assert.equal(new Set(view?.checks.map(check => check.id)).size, view?.checks.length);
});

test('feedback pins the reviewed PR head and rejects a head from another repository', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  let headRepo = 7;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ number: 12, base: { repo: { id: 7 } }, head: { repo: { id: headRepo }, sha: 'a'.repeat(40) } }));
  assert.equal(await feedbackPullHead(repo, 'https://github.com/example/project/pull/12', 'token'), 'a'.repeat(40));
  headRepo = 8;
  await assert.rejects(feedbackPullHead(repo, 'https://github.com/example/project/pull/12', 'token'), /unavailable/);
  await assert.rejects(feedbackPullHead(repo, 'https://github.com/other/project/pull/12', 'token'), /Invalid source/);
});

test('encrypted sessions survive reads, expire, and can be revoked', async (t) => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  const rows = new Map<string, { data: string; expires: number }>();
  t.mock.method(pg.Pool.prototype, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('expires_at <= now()')) return { rows: [] };
    const id = params[0] as string;
    if (sql.startsWith('INSERT')) rows.set(id, { data: params[1] as string, expires: params[2] as number });
    if (sql.startsWith('DELETE')) rows.delete(id);
    const row = rows.get(id);
    return { rows: sql.startsWith('SELECT') && row && row.expires > Date.now() ? [row] : [] };
  }) as typeof pg.Pool.prototype.query);
  assert.ok(equal('abc', 'abc')); assert.ok(!equal('abc', 'abd')); assert.ok(!equal(null, 'a'));
  await putSession('test', { token: 'secret', expires: Date.now() + 10000 });
  assert.equal((await getSession('test'))?.token, 'secret');
  assert.ok(!JSON.stringify([...rows]).includes('secret'));
  await deleteSession('test'); assert.equal(await getSession('test'), null);
  await putSession('test', { expires: Date.now() - 1 }); assert.equal(await getSession('test'), null);
});

test('refreshes expired access tokens and saves rotated credentials', async t => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  process.env.GITHUB_CLIENT_ID = 'client'; process.env.GITHUB_CLIENT_SECRET = 'secret';
  process.env.GITHUB_APP_SLUG = 'app'; process.env.BASE_URL = 'http://localhost';
  let data = '', savedExpiry = 0, connectionUpdated = false;
  t.mock.method(pg.Pool.prototype, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.startsWith('INSERT')) { data = params[1] as string; savedExpiry = params[2] as number; }
    return { rows: sql.startsWith('SELECT') && data ? [{ data }] : [] };
  }) as typeof pg.Pool.prototype.query);
  t.mock.method(pg.Pool.prototype, 'connect', (async () => ({
    query: async (sql: string, params?: unknown[]) => {
      if (sql.startsWith('SELECT')) return { rows: [{ data }] };
      if (sql.startsWith('UPDATE auth_sessions')) { data = params![1] as string; savedExpiry = params![2] as number; }
      if (sql.startsWith('UPDATE repository_connections')) connectionUpdated = true;
      return { rows: [] };
    }, release() {}
  })) as unknown as typeof pg.Pool.prototype.connect);
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_input: string | URL | Request, init?: RequestInit) => {
    assert.equal(JSON.parse(String(init?.body)).refresh_token, 'old-refresh');
    return Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 28800, refresh_token_expires_in: 100000 });
  });
  await putSession('refresh', { token: 'old-access', refreshToken: 'old-refresh', expires: Date.now() - 1000, refreshExpires: Date.now() + 100000, userId: '42' });
  assert.ok(savedExpiry > Date.now());
  const session = await getSession('refresh');
  assert.equal(session?.token, 'new-access'); assert.equal(session?.refreshToken, 'new-refresh');
  assert.ok(connectionUpdated); assert.ok(!data.includes('new-refresh'));
  assert.equal((await getSession('refresh'))?.token, 'new-access');
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('review feedback resolves GitHub links to bounded text from the connected pull request', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  const url = 'https://github.com/example/project/pull/12';
  const api = '/repos/example/project';
  const call = t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const request = new URL(input);
    assert.equal(request.origin, 'https://api.github.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
    const inline = { body: 'Add a test for an empty input.', path: 'src/example.ts', line: 7, commit_id: 'b'.repeat(40), original_commit_id: 'c'.repeat(40) };
    switch (request.pathname) {
      case `${api}/pulls/12/reviews/15`: return Response.json({ body: 'Cover empty inputs.', commit_id: 'a'.repeat(40) });
      case `${api}/pulls/12/reviews/15/comments`: return Response.json([inline]);
      case `${api}/pulls/comments/16`: return Response.json({ ...inline, pull_request_url: `https://api.github.com${api}/pulls/12` });
      case `${api}/issues/comments/17`: return Response.json({ body: 'a'.repeat(900), issue_url: `https://api.github.com${api}/issues/12` });
      case `${api}/issues/comments/18`: return Response.json({ body: 'Different pull request', issue_url: `https://api.github.com${api}/issues/13` });
      case `${api}/pulls/12/reviews`: return Response.json([{ body: 'Review summary.' }]);
      case `${api}/pulls/12/comments`: return Response.json([inline]);
      case `${api}/issues/12/comments`: return Response.json([{ body: 'Use a fixture.' }]);
      default: assert.fail(`Unexpected GitHub path ${request.pathname}`);
    }
  });
  assert.equal(await reviewFeedback(repo, 'Please add a regression test.', 'test-token'), undefined);
  await assert.rejects(reviewFeedback(repo, 'https://github.com/elsewhere/project/pull/12', 'test-token'), /connected repository/);
  assert.equal(call.mock.callCount(), 0);
  assert.deepEqual(await reviewFeedback(repo, `Address [this review](${url}#pullrequestreview-15).`, 'test-token'), {
    url: `${url}#pullrequestreview-15`,
    pull: url,
    commit: 'a'.repeat(40),
    excerpts: [{ body: 'Cover empty inputs.' }, { body: 'Add a test for an empty input.', path: 'src/example.ts', line: 7 }]
  });
  const inlineFeedback = await reviewFeedback(repo, `${url}/files#discussion_r16`, 'test-token');
  assert.equal(inlineFeedback?.excerpts[0].path, 'src/example.ts');
  assert.equal(inlineFeedback?.commit, 'c'.repeat(40));
  const conversation = await reviewFeedback(repo, `${url}#issuecomment-17`, 'test-token');
  assert.equal(conversation?.excerpts[0].body.length, 800);
  assert.equal(conversation?.commit, 'unknown');
  await assert.rejects(reviewFeedback(repo, `${url}#issuecomment-18`, 'test-token'), /different pull request/);
  const whole = await reviewFeedback(repo, url, 'test-token');
  assert.equal(whole?.excerpts.length, 3);
  assert.equal(whole?.commit, 'unknown');
});

test('bug report links resolve to issue text with an unknown commit', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  const issue = 'https://github.com/example/project/issues/20';
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname.replace('/repos/example/project', '');
    if (path === '/issues/20') return Response.json({ body: 'Crash on empty input.' });
    if (path === '/issues/20/comments') return Response.json([{ body: 'Still happens.' }]);
    if (path === '/issues/comments/21') return Response.json({ body: 'Seen on main.', issue_url: 'https://api.github.com/repos/example/project/issues/20' });
    if (path === '/issues/comments/22') return Response.json({ body: 'Other issue.', issue_url: 'https://api.github.com/repos/example/project/issues/9' });
    assert.fail(`Unexpected GitHub path ${path}`);
  });
  assert.deepEqual(await reviewFeedback(repo, `Bug: ${issue}`, 'test-token'), {
    url: issue, commit: 'unknown', excerpts: [{ body: 'Crash on empty input.' }, { body: 'Still happens.' }]
  });
  assert.deepEqual(await reviewFeedback(repo, `${issue}#issuecomment-21`, 'test-token'), {
    url: `${issue}#issuecomment-21`, commit: 'unknown', excerpts: [{ body: 'Seen on main.' }]
  });
  await assert.rejects(reviewFeedback(repo, `${issue}#issuecomment-22`, 'test-token'), /different issue/);
  await assert.rejects(reviewFeedback(repo, `${issue}#discussion_r16`, 'test-token'), /Unsupported issue link/);
  await assert.rejects(reviewFeedback(repo, 'https://github.com/elsewhere/project/issues/20', 'test-token'), /connected repository/);
});
