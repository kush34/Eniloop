/** The provider prefix is needed for requests, but not for model labels. */
export function modelLabel(id: string): string {
  return id.slice(id.lastIndexOf('/') + 1);
}

/** Pick one available, unprofiled model from each requested family. */
export function featuredModels(models: readonly string[]): string[] {
  const candidates = models.filter(id => !id.includes('@'));
  const pick = (pattern: RegExp, score: (name: string) => number) => candidates
    .filter(id => pattern.test(modelLabel(id)))
    .sort((a, b) => score(modelLabel(b)) - score(modelLabel(a)) || a.localeCompare(b))[0];
  const glm = pick(/glm[-_ ]?5[._-][34](?!\d)/i, name => /5[._-]4/.test(name) ? 2 : 1);
  const deepseek = pick(/deepseek[-_ ]?v?4[._-]1(?!\d)/i, () => 1);
  const gemma = pick(/gemma[-_ ]?\d/i, name => {
    const version = Number(/gemma[-_ ]?(\d+)/i.exec(name)?.[1] ?? 0);
    const size = Number(/(?:^|[-_])(\d+(?:\.\d+)?)[bB](?:[-_]|$)/.exec(name)?.[1] ?? 0);
    return version * 10000 + size;
  });
  const preferred = [glm, deepseek, gemma].filter((id): id is string => !!id);
  return preferred.length ? preferred : (candidates.length ? candidates : models).slice(0, 3);
}
