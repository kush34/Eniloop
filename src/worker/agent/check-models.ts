import { SIEClient } from '@superlinked/sie-sdk';

export type ModelSummary = {
  name: string;
  outputs: string[];
  aliases?: string[];
  state?: string;
  profiles?: Record<string, unknown>;
  contextLength?: number | null;
  capabilities?: { tools?: boolean } | null;
};
export interface ModelLister { listModels(): Promise<ModelSummary[]> }

export async function checkModels(env: Record<string, string | undefined> = process.env, client?: ModelLister): Promise<void> {
  const base = env.SIE_BASE_URL?.trim(), code = env.SIE_CODE_MODEL?.trim();
  const rank = env.SIE_MODEL?.trim() || 'Qwen/Qwen3-Reranker-0.6B';
  if (!base || !code) throw new Error('SIE_BASE_URL and SIE_CODE_MODEL must be configured.');
  const sie = client || new SIEClient(base, { apiKey: env.SIE_API_KEY, timeoutMs: 15000, waitForCapacity: false });
  let models: ModelSummary[];
  try { models = await sie.listModels(); } catch { throw new Error('Unable to list models from the configured SIE server. Check its URL, API key, and connectivity.'); }
  const find = (name: string) => {
    const [model, profile] = name.split('@');
    return models.find(item => (item.name === model || item.aliases?.includes(model)) && (!profile || Object.hasOwn(item.profiles || {}, profile)));
  };
  const ranking = find(rank), generation = find(code);
  if (!ranking || ranking.state === 'failed' || !ranking.outputs?.includes('score')) throw new Error(`SIE ranking model '${rank}' is unavailable or does not support scoring.`);
  if (!generation || generation.state === 'failed' || !generation.outputs?.includes('tokens') || generation.capabilities?.tools !== true) throw new Error(`SIE generation model '${code}' is unavailable or does not support tool calling.`);
}
