import { recentResults } from './recent-results.ts';

type Model = { name?: string; state?: string; outputs?: string[]; capabilities?: { tools?: boolean }; aliases?: string[]; profiles?: Record<string, unknown> };
export async function availableModels(): Promise<string[]> {
  const base = process.env.SIE_BASE_URL?.trim();
  if (!base) throw new Error('SIE is not configured.');
  const response = await fetch(`${base.replace(/\/$/, '')}/v1/models`, { headers: process.env.SIE_API_KEY ? { Authorization: `Bearer ${process.env.SIE_API_KEY}` } : {}, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Unable to list models.');
  const data = await response.json();
  if (!Array.isArray(data.models)) throw new Error('Invalid model list.');
  const eligible: Model[] = data.models.filter((model: Model) => typeof model.name === 'string' && model.state !== 'failed' && model.outputs?.includes('tokens') && model.capabilities?.tools === true);
  const names = eligible.flatMap(model => [model.name!, ...Object.keys(model.profiles ?? {}).map(profile => `${model.name}@${profile}`)]);
  const configured = process.env.SIE_CODE_MODEL?.trim();
  if (configured) {
    const [name, profile] = configured.split('@');
    if (eligible.some(model => (model.name === name || model.aliases?.includes(name)) && (!profile || Object.hasOwn(model.profiles ?? {}, profile))) && !names.includes(configured)) names.unshift(configured);
  }
  return names;
}

const recentModels = recentResults<string[]>();

export function composerModels(): Promise<string[]> {
  return recentModels('models', availableModels);
}
