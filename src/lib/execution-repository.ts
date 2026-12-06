import type { Repository } from './github.ts';

/** Resolve only repositories the session can currently access. */
export function executionRepository(available: Repository[], saved: Repository | null | undefined, requestedId: string | null) {
  const repository = requestedId !== null
    ? available.find(repo => String(repo.id) === requestedId)
    : saved && available.find(repo => repo.id === saved.id && repo.installation === saved.installation && repo.name === saved.name);
  const connected = !!repository && !!saved && repository.id === saved.id && repository.installation === saved.installation && repository.name === saved.name;
  return { repository, connected };
}
