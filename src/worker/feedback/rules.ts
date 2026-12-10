import type { Pool } from '../runtime/shared.ts';

const MAX_RULES_CHARS = 8000;
export type AppliedRule = { id: string; rule_key: string; version: number; title: string; instructions: string };

// The latest version of each rule key, and only when that latest version is enabled:
// disabling a newer version must not bring back an older one.
export async function loadRules(pool: Pool, repositoryId: number): Promise<AppliedRule[]> {
  const { rows } = await pool.query<AppliedRule>(
    `SELECT id::text, rule_key, version, title, instructions FROM (
       SELECT DISTINCT ON (rule_key) id, rule_key, version, title, instructions, enabled FROM approved_rules WHERE repository_id=$1 ORDER BY rule_key, version DESC
     ) latest WHERE enabled ORDER BY rule_key`, [repositoryId]);
  return rows;
}

// Clearly delimited, untrusted-by-the-repository but maintainer-approved text, capped in total size.
// Do not start a run if it cannot include every enabled rule.
export function rulesPrompt(rules: AppliedRule[]): { prompt: string; applied: AppliedRule[] } {
  const applied: AppliedRule[] = [];
  let body = '';
  for (const rule of rules) {
    const block = `\n[${applied.length + 1}] ${rule.title}\n${rule.instructions}\n`;
    if (body.length + block.length > MAX_RULES_CHARS) throw new Error(`Enabled repository rules exceed the ${MAX_RULES_CHARS}-character limit. Disable or shorten rules before running.`);
    body += block;
    applied.push(rule);
  }
  if (!applied.length) return { prompt: '', applied };
  return { prompt: ` Maintainers approved the following rules for this repository. Follow them unless the task or the requester explicitly says otherwise.\n<approved_rules>${body}</approved_rules>`, applied };
}
