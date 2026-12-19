export type GlobalSearchResult = { kind: 'thread' | 'execution' | 'ticket'; id: string; title: string; repositoryId: number; repository: string; detail: string; href: string; searchText: string; switchRepository?: boolean };
export type GlobalSearchResponse = { results: GlobalSearchResult[]; failed: string[]; signedOut?: boolean; selectedRepositoryId?: number; csrf?: string };

export function matchGlobalResults(results: GlobalSearchResult[], query: string): GlobalSearchResult[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  return (['thread', 'execution', 'ticket'] as const).flatMap(kind => results.filter(result => result.kind === kind && `${result.title} ${result.searchText}`.toLowerCase().includes(text)));
}
