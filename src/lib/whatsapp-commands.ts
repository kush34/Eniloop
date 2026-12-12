export type WhatsAppCommand =
  | { kind: 'issues' | 'execution' | 'help' }
  | { kind: 'model'; model?: string }
  | { kind: 'run'; issue: number | null; repository?: string; prompt: string; autoMerge: boolean }
  | { kind: 'unknown' };

/** Parse slash commands, optional issue references and free-form run requests. */
export function parseWhatsAppCommand(input: string): WhatsAppCommand {
  const text = input.trim();
  if (/^\/issues$/i.test(text)) return { kind: 'issues' };
  if (/^\/executions?$/i.test(text)) return { kind: 'execution' };
  if (/^\/help$/i.test(text)) return { kind: 'help' };
  const model = /^\/model(?:\s+([^\s]{1,200}))?$/i.exec(text);
  if (model) return { kind: 'model', ...(model[1] ? { model: model[1] } : {}) };
  const issue = /(?:^|\s)(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#([1-9]\d{0,8})(?=\s|$)/.exec(text);
  if (!issue) {
    if (!text || text.startsWith('/') || /^\d+$/.test(text) || text.length > 4000 || /(?:^|\s)#[0-9]/.test(text)) return { kind: 'unknown' };
    const autoMerge = /(?:^|\s)#noPR(?=\s|$)/i.test(text);
    const prompt = text.replace(/(?:^|\s)#noPR(?=\s|$)/gi, ' ').trim();
    return prompt ? { kind: 'run', issue: null, prompt, autoMerge } : { kind: 'unknown' };
  }
  const remainder = (text.slice(0, issue.index) + ' ' + text.slice(issue.index + issue[0].length)).trim();
  const autoMerge = /(?:^|\s)#noPR(?=\s|$)/i.test(remainder);
  const prompt = remainder.replace(/(?:^|\s)#noPR(?=\s|$)/gi, ' ').trim();
  if (prompt.length > 4000 || /(?:^|\s)(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#[1-9]\d*(?=\s|$)/.test(prompt)) return { kind: 'unknown' };
  return { kind: 'run', issue: Number(issue[2]), ...(issue[1] ? { repository: issue[1] } : {}), prompt, autoMerge };
}
