import { recentResults } from './recent-results.ts';

export type Model = { name?: string; state?: string; outputs?: string[]; capabilities?: { tools?: boolean }; aliases?: string[]; profiles?: Record<string, unknown>; context_length?: number | null };

/** Every named model on the server that can generate text. */
export async function textModels(): Promise<Model[]> {
  const base = process.env.SIE_BASE_URL?.trim();
  if (!base) throw new Error('SIE is not configured.');
  const response = await fetch(`${base.replace(/\/$/, '')}/v1/models`, { headers: process.env.SIE_API_KEY ? { Authorization: `Bearer ${process.env.SIE_API_KEY}` } : {}, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Unable to list models.');
  const data = await response.json();
  if (!Array.isArray(data.models)) throw new Error('Invalid model list.');
  return data.models.filter((model: Model) => typeof model.name === 'string' && model.state !== 'failed' && model.outputs?.includes('tokens'));
}

/** The IDs a request may use for these models, including profiles and the configured alias. */
export function modelNames(models: Model[]): string[] {
  const names = models.flatMap(model => [model.name!, ...Object.keys(model.profiles ?? {}).map(profile => `${model.name}@${profile}`)]);
  const configured = process.env.SIE_CODE_MODEL?.trim();
  if (configured) {
    const [name, profile] = configured.split('@');
    if (models.some(model => (model.name === name || model.aliases?.includes(name)) && (!profile || Object.hasOwn(model.profiles ?? {}, profile))) && !names.includes(configured)) names.unshift(configured);
  }
  return names;
}

export async function availableModels(): Promise<string[]> {
  return modelNames((await textModels()).filter(model => model.capabilities?.tools === true));
}

const recentModels = recentResults<Model[]>();
export const chatModels = () => recentModels('models', textModels);

export async function composerModels() {
  const models = await chatModels();
  return {
    models: modelNames(models.filter(model => model.capabilities?.tools === true)),
    chatModels: modelNames(models),
  };
}

export function findChatModel(models: Model[], id: string) {
  const [name] = id.split('@');
  if (!modelNames(models).includes(id)) return undefined;
  return models.find(model => model.name === name) ?? models.find(model => model.aliases?.includes(name));
}
