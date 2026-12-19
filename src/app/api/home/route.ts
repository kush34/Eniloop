import { NextResponse, type NextRequest } from 'next/server';
import { ensureConnection } from '../../../lib/connections';
import { config, getSession, issueSummary, openIssues, repositories, repositoryFiles } from '../../../lib/github';
import type { HomeComposer, HomeResponse, ProjectComposerResponse } from '../../../lib/home-data';
import { threadDetail, threadList } from '../../../lib/home-threads';
import { composerModels } from '../../../lib/models';
import type { Repository } from '../../../lib/github';

const headers = { 'Cache-Control': 'private, no-store' };

async function composer(repository: Repository, token: string): Promise<HomeComposer> {
  const [issues, files] = await Promise.allSettled([openIssues(repository, token), repositoryFiles(repository, token)]);
  return {
    issues: issues.status === 'fulfilled' ? issues.value.map(issue => issueSummary(issue, 0)) : [],
    issueError: issues.status === 'rejected',
    files: files.status === 'fulfilled' ? files.value : [],
    fileError: files.status === 'rejected',
  };
}

export async function GET(request: NextRequest) {
  try {
    config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return NextResponse.json<HomeResponse>({ status: 'signed-out' }, { headers });
    const params = request.nextUrl.searchParams;
    if (params.has('composer_models')) {
      return NextResponse.json({ csrf: session.csrf, models: await composerModels() }, { headers });
    }
    const composerRepository = params.get('composer_repository');
    const available = await repositories(session.token);
    if (composerRepository !== null) {
      const project = available.find(repo => String(repo.id) === composerRepository);
      if (!project) return NextResponse.json({ error: 'Project is unavailable.' }, { status: 403, headers });
      const options = await composer(project, session.token);
      return NextResponse.json<ProjectComposerResponse>({
        repositoryId: project.id, csrf: session.csrf, composer: options,
      }, { headers });
    }
    const repository = await ensureConnection(session, available);
    if (!repository) return NextResponse.json<HomeResponse>({ status: 'disconnected' }, { headers });

    const chat = params.get('chat');
    const id = chat ?? params.get('run');
    const scope = `${session.userId}:${repository.id}`;
    const scopeChanged = params.get('scope') !== scope;
    const [list, detail] = await Promise.all([
      scopeChanged || params.has('list') ? threadList(session.userId, repository) : undefined,
      id ? threadDetail(session.userId, repository, id, chat !== null) : undefined,
    ]);
    return NextResponse.json<HomeResponse>({ status: 'ready', workspace: {
      scope, repository: { id: repository.id, name: repository.name },
      repositories: available.map(({ id, name }) => ({ id, name })), csrf: session.csrf,
      defaultModel: process.env.SIE_CODE_MODEL?.trim() ?? '',
    }, list, detail }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load the workspace. Try again.' }, { status: 502, headers });
  }
}
