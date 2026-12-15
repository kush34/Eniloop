import { NextResponse, type NextRequest } from 'next/server';
import { ensureConnection } from '../../../lib/connections';
import { config, getSession, issueSummary, openIssues, repositories, repositoryFiles } from '../../../lib/github';
import type { HomeComposer, HomeResponse } from '../../../lib/home-data';
import { threadDetail, threadList } from '../../../lib/home-threads';
import { composerModels } from '../../../lib/models';
import type { Repository } from '../../../lib/github';

const headers = { 'Cache-Control': 'private, no-store' };

async function composer(repository: Repository, token: string): Promise<HomeComposer> {
  const [issues, models, files] = await Promise.allSettled([openIssues(repository, token), composerModels(), repositoryFiles(repository, token)]);
  return {
    issues: issues.status === 'fulfilled' ? issues.value.map(issue => issueSummary(issue, 0)) : [],
    issueError: issues.status === 'rejected', models: models.status === 'fulfilled' ? models.value : [],
    files: files.status === 'fulfilled' ? files.value : [],
  };
}

export async function GET(request: NextRequest) {
  try {
    config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return NextResponse.json<HomeResponse>({ status: 'signed-out' }, { headers });
    const available = await repositories(session.token);
    const repository = await ensureConnection(session, available);
    if (!repository) return NextResponse.json<HomeResponse>({ status: 'disconnected' }, { headers });

    const params = request.nextUrl.searchParams;
    const chat = params.get('chat');
    const id = chat ?? params.get('run');
    const scope = `${session.userId}:${repository.id}`;
    const scopeChanged = params.get('scope') !== scope;
    const [list, detail, options] = await Promise.all([
      scopeChanged || params.has('list') ? threadList(session.userId, repository) : undefined,
      id ? threadDetail(session.userId, repository, id, chat !== null) : undefined,
      params.has('composer') ? composer(repository, session.token) : undefined,
    ]);
    return NextResponse.json<HomeResponse>({ status: 'ready', workspace: {
      scope, repository: { id: repository.id, name: repository.name },
      repositories: available.map(({ id, name }) => ({ id, name })), csrf: session.csrf,
      defaultModel: process.env.SIE_CODE_MODEL?.trim() ?? '',
    }, list, detail, composer: options }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load the workspace. Try again.' }, { status: 502, headers });
  }
}
