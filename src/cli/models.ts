import type { ModelSummary } from '../worker/agent/check-models.ts';

export type ModelChoice = { id: string; name: string };

/** Friendly label only: never use it as the model ID sent to SIE. */
export function modelLabel(id: string): string {
  return (id.split('/').at(-1) ?? id).split(':')[0]
    .replace(/[-_](?:fp\d+|int\d+|bf\d+)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/^(GLM|Qwen|Gemma|DeepSeek)(?=\d)/i, '$1 ');
}

// SIE exposes capabilities, not benchmark scores. These are preferences for known
// families; unknown models fall back to their advertised parameter size.
function preference(id: string): number {
  const name = (id.split('/').at(-1) ?? id).toLowerCase();
  if (/^glm[-_]?5\.4(?:$|[-_:])/.test(name)) return 10000;
  if (/^deepseek[-_]?v4\.1/.test(name)) return 9000;
  if (/^glm[-_]?5\.3/.test(name)) return 8000;
  return Number(name.match(/(?:^|[-_])(\d+(?:\.\d+)?)b(?:$|[-_:])/)?.[1] ?? 0);
}

export function topModels(models: ModelSummary[]): ModelChoice[] {
  const sorted = models.filter(item => item.state !== 'failed' && item.outputs?.includes('tokens') && item.capabilities?.tools === true)
    .sort((a, b) => preference(b.name) - preference(a.name) || Number(a.name.includes(':')) - Number(b.name.includes(':')) || a.name.localeCompare(b.name));
  const seen = new Set<string>();
  const choices: ModelChoice[] = [];
  for (const item of sorted) {
    const name = modelLabel(item.name);
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); choices.push({ id: item.name, name });
    if (choices.length === 3) break;
  }
  return choices;
}

/** The advertised window in tokens, when the server reports one. */
export function modelContextLength(models: ModelSummary[], id: string | undefined): number | undefined {
  if (!id || id.includes('@')) return undefined; // Profiles may override the route's window.
  const value = models.find(item => item.name === id || item.aliases?.includes(id))?.contextLength;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function findModelChoice(choices: ModelChoice[], input: string): ModelChoice | undefined {
  const index = /^[1-3]$/.test(input) ? Number(input) - 1 : -1;
  return choices[index] ?? choices.find(choice => choice.name.toLowerCase() === input.toLowerCase() || choice.id.toLowerCase() === input.toLowerCase());
}
