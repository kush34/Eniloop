import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { decryptCredential } from './connections.ts';
import { canReviewRepository, github, openTickets, repositories, snapshotDefaultBranch, snapshotIssue, type Repository } from './github.ts';
import { availableModels } from './models.ts';
import { featuredModels, modelLabel } from './model-options.ts';
import { enqueueRun, scheduleQueuedRun } from './runs.ts';
import { sendWhatsApp, type WhatsAppBody, type WhatsAppConfig } from './whatsapp-api.ts';
import { parseWhatsAppCommand, type WhatsAppCommand } from './whatsapp-commands.ts';
import { sendWhatsAppVerificationEmail } from './whatsapp-email.ts';
import { emailHash, verifiedEmails } from './whatsapp-identity.ts';
import { consumeWhatsAppChallenge, issueWhatsAppChallenge } from './whatsapp-link.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, allowExitOnIdle: true });
type RunCommand = Extract<WhatsAppCommand, { kind: 'run' }>;
type Pending = { command: RunCommand; choices: Repository[]; messageId: string };
function settings(): WhatsAppConfig {
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v23.0', phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '', accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  if (!phoneNumberId || !accessToken) throw new Error('WhatsApp is not configured.');
  return { apiVersion, phoneNumberId, accessToken };
}
const linkSecret = () => {
  const secret = process.env.WHATSAPP_VERIFICATION_SECRET || '';
  if (Buffer.byteLength(secret) < 32) throw new Error('WHATSAPP_VERIFICATION_SECRET must contain at least 32 bytes.');
  return secret;
};
async function userToken(userId: string): Promise<string> {
  const result = await pool.query<{ credential: string }>('SELECT credential FROM repository_connections WHERE github_user_id=$1 AND credential_expires_at > now()', [userId]);
  if (!result.rows[0]) throw new Error('GitHub authorization expired; sign in to Eniloop again.');
  const token = decryptCredential(result.rows[0].credential), user = await github('/user', token);
  if (String(user.id) !== userId) throw new Error('GitHub authorization changed; sign in again.');
  return token;
}
function chunks(lines: string[]): string[] {
  const out: string[] = []; let current = '';
  for (const raw of lines) {
    const line = raw.slice(0, 3500), next = current ? `${current}\n${line}` : line;
    if (next.length > 3800) { out.push(current); current = line; } else current = next;
  }
  if (current) out.push(current);
  return out;
}
async function startRun(userId: string, token: string, repo: Repository, command: RunCommand, model: string | null, messageId: string, schedule: (task: () => Promise<void>) => void): Promise<string> {
  if (command.autoMerge && !await canReviewRepository(repo, token)) return 'Auto-merge requires maintainer access to the repository.';
  const selected = model || process.env.SIE_CODE_MODEL?.trim();
  if (!selected || !(await availableModels()).includes(selected)) return 'The selected model is unavailable. Use /model to choose one.';
  const { issue, sha } = command.issue === null
    ? { issue: { number: null, title: command.prompt.replace(/\s+/g, ' ').slice(0, 120), body: command.prompt, _eniloo_direct_task: true, _eniloo_publish_task: true }, sha: await snapshotDefaultBranch(repo, token) }
    : await snapshotIssue(repo, command.issue, token);
  const snapshot = { ...issue, ...(command.prompt ? { _eniloo_prompt: command.prompt } : {}), ...(command.autoMerge ? { _eniloo_auto_merge: true } : {}) };
  const key = createHash('sha256').update(`whatsapp:${messageId}`).digest('hex');
  const id = await enqueueRun(userId, repo, snapshot, sha, key, selected, undefined, false, true);
  scheduleQueuedRun(id, schedule);
  return `Started run ${id} for ${repo.name}${issue.number === null ? '' : `#${issue.number}`}. ${process.env.BASE_URL}/?tab=executions&run=${id}&repo=${repo.id}`;
}
async function handle(phone: string, text: string, messageId: string, schedule: (task: () => Promise<void>) => void, sendEmail: typeof sendWhatsAppVerificationEmail): Promise<(string | WhatsAppBody)[]> {
  const link = await pool.query<{ github_user_id: string; model: string | null; pending_request: Pending | null }>('SELECT github_user_id, model, pending_request FROM whatsapp_links WHERE phone=$1', [phone]);
  const account = link.rows[0];
  if (!account) {
    if (text.trim().toLowerCase() === '/disconnect') return ['WhatsApp is already disconnected from Eniloop.'];
    if (/^\d{8}$/.test(text.trim())) {
      return [await consumeWhatsAppChallenge(pool, linkSecret(), phone, text.trim()) ? 'Your WhatsApp is linked to Eniloop. Send /help for commands.' : 'That code is invalid or expired. Send your account email to request another.'];
    }
    const email = text.trim().toLowerCase();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return ['Send the verified email address on your Eniloop GitHub account to connect WhatsApp.'];
    const found = await pool.query<{ github_user_id: string }>('SELECT github_user_id FROM whatsapp_verified_emails WHERE email_hash=$1', [emailHash(email, process.env.CREDENTIAL_ENCRYPTION_KEY || '')]);
    const userId = found.rows[0]?.github_user_id;
    if (userId) {
      try {
        const token = await userToken(userId);
        if ((await verifiedEmails(token)).includes(email)) {
          const code = await issueWhatsAppChallenge(pool, linkSecret(), phone, userId);
          if (code) await sendEmail(email, code);
        }
      } catch (error) { console.error('WhatsApp verification email could not be sent:', error instanceof Error ? error.message : 'unknown error'); }
    }
    return ['If this email is eligible, a verification code has been sent. Reply with the code. If needed, sign in to Eniloop again.'];
  }
  if (text.trim().toLowerCase() === '/disconnect') {
    await pool.query('DELETE FROM whatsapp_links WHERE phone=$1', [phone]);
    return ['WhatsApp disconnected from Eniloop.'];
  }
  if (/^\d{8}$/.test(text.trim())) return ['Your WhatsApp is already linked to Eniloop. Send /help for commands.'];
  if (text.trim().toLowerCase() === '/cancel' && account.pending_request) {
    await pool.query('UPDATE whatsapp_links SET pending_request=NULL WHERE phone=$1', [phone]);
    return ['Repository selection cancelled.'];
  }
  const selectedIssue = /^\/select-issue ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9]\d{0,8})$/.exec(text.trim());
  const selectedModel = /^\/select-model ([a-f0-9]{64})$/.exec(text.trim());
  const modelPage = /^\/model-page (\d{1,6})$/.exec(text.trim());
  if (selectedIssue && account.pending_request) await pool.query('UPDATE whatsapp_links SET pending_request=NULL WHERE phone=$1', [phone]);
  const command = parseWhatsAppCommand(selectedIssue ? selectedIssue[1] : text);
  let token: string;
  try { token = await userToken(account.github_user_id); }
  catch { return ['Your GitHub authorization is unavailable. Sign in to Eniloop again and retry.']; }
  if (selectedModel) {
    const model = (await availableModels()).find(name => createHash('sha256').update(name).digest('hex') === selectedModel[1]);
    if (!model) return ['That model is unavailable. Send /model to choose another.'];
    await pool.query('UPDATE whatsapp_links SET model=$2 WHERE phone=$1', [phone, model]);
    return [`Model selected: ${modelLabel(model)}`];
  }
  if (account.pending_request?.messageId === messageId) return chunks(['Choose a repository by replying with its number:', ...account.pending_request.choices.map((repo, index) => `${index + 1}. ${repo.name}`)]);
  if (account.pending_request && !text.trim().startsWith('/')) {
    const pending = account.pending_request, choice = text.trim();
    const index = /^[1-9]\d*$/.test(choice) ? Number(choice) - 1 : -1;
    const chosen = index >= 0 ? pending.choices[index] : pending.choices.find(repo => repo.name.toLowerCase() === choice.toLowerCase());
    if (!chosen) return ['Choose a repository by number or name from the previous message.'];
    const current = (await repositories(token)).find(repo => repo.id === chosen.id && repo.installation === chosen.installation && repo.name === chosen.name);
    if (!current) return ['That repository is no longer accessible. Send the request again.'];
    const result = await startRun(account.github_user_id, token, current, pending.command, account.model, pending.messageId, schedule);
    await pool.query('UPDATE whatsapp_links SET pending_request=NULL WHERE phone=$1', [phone]);
    return [result];
  }
  if (command.kind === 'help' || command.kind === 'unknown') return ['*Commands*\n/issues — choose an open issue\n/model — list models\n/model <name> — select a model\n/execution — view active runs\n/disconnect — unlink WhatsApp\n\nSend a task or #123 with instructions to start a run. Use owner/repo#123 to specify a repository. Add #noPR to request auto-merge.'];
  if (command.kind === 'execution') {
    const rows = await pool.query<{ id: string; repository: string; issue_number: number | null; status: string }>("SELECT id::text, repository, issue_number, status FROM runs WHERE requester=$1 AND status IN ('queued','inspecting','awaiting_approval') ORDER BY id DESC", [account.github_user_id]);
    return chunks(rows.rows.length ? ['*Active executions*', ...rows.rows.map(row => `• ${row.repository}${row.issue_number ? `#${row.issue_number}` : ''} · ${row.status}\n  Run ${row.id}`)] : ['No active executions.']);
  }
  if (command.kind === 'model' || modelPage) {
    const models = await availableModels();
    const query = command.kind === 'model' ? command.model : undefined;
    if (query && models.includes(query)) {
      await pool.query('UPDATE whatsapp_links SET model=$2 WHERE phone=$1', [phone, query]);
      return [`Model selected: ${modelLabel(query)}`];
    }
    const matches = query ? models.filter(name => name.toLowerCase().includes(query.toLowerCase())) : models;
    if (!matches.length) return [models.length ? 'No matching models. Try /model followed by part of a model name.' : 'No models are currently available.'];
    const featured = !query && !modelPage;
    const offset = modelPage ? Math.min(Number(modelPage[1]), Math.max(0, matches.length - 1)) : 0;
    const pageSize = modelPage && offset > 0 ? 8 : 9;
    const shown = featured ? featuredModels(matches) : matches.slice(offset, offset + pageSize);
    const rows = shown.map(name => ({ id: `/select-model ${createHash('sha256').update(name).digest('hex')}`, title: Array.from(modelLabel(name)).slice(0, 24).join(''), description: name === account.model ? 'Selected' : '' }));
    if (modelPage && offset > 0) rows.push({ id: `/model-page ${Math.max(0, offset - (offset <= 9 ? 9 : 8))}`, title: 'Previous models', description: 'See the previous page' });
    if (featured && shown.length < matches.length) rows.push({ id: '/model-page 0', title: 'More models', description: 'Browse all available models' });
    else if (modelPage && offset + shown.length < matches.length) rows.push({ id: `/model-page ${offset + shown.length}`, title: 'More models', description: 'See the next page' });
    const note = query && matches.length > shown.length ? '\nRefine your search to see more matches.' : '';
    return [{ type: 'interactive', interactive: { type: 'list', body: { text: `*Models*\nSelect a model.${note}` }, action: { button: 'Choose model', sections: [{ title: featured ? 'Featured' : 'Models', rows }] } } }];
  }
  const repos = await repositories(token);
  if (command.kind === 'issues') {
    if (account.pending_request) await pool.query('UPDATE whatsapp_links SET pending_request=NULL WHERE phone=$1', [phone]);
    const groups = await Promise.all(repos.map(async repo => ({ repo, issues: await openTickets(repo, token) })));
    const rows = groups.flatMap(({ repo, issues }) => issues.map(issue => ({ id: `/select-issue ${repo.name}#${issue.number}`, title: Array.from(`#${issue.number} ${issue.title}`).slice(0, 24).join(''), description: Array.from(repo.name).slice(0, 72).join('') })));
    if (!rows.length) return ['No open issues in connected repositories.'];
    const menus: WhatsAppBody[] = [];
    for (let i = 0; i < rows.length; i += 10) menus.push({ type: 'interactive', interactive: { type: 'list', body: { text: `*Open issues* (${i + 1}–${Math.min(i + 10, rows.length)} of ${rows.length})\nSelect an issue to start a run.` }, action: { button: 'Choose issue', sections: [{ title: 'Open issues', rows: rows.slice(i, i + 10) }] } } });
    return menus;
  }
  if (command.kind !== 'run') return ['Send /help to see the available commands.'];
  const candidates = command.repository ? repos.filter(repo => repo.name.toLowerCase() === command.repository!.toLowerCase()) : repos;
  const matches: Repository[] = [];
  for (const repo of candidates) {
    if (command.issue === null) { matches.push(repo); continue; }
    const issue = await fetch(`https://api.github.com/repos/${repo.name}/issues/${command.issue}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo' }, signal: AbortSignal.timeout(15000) });
    if (issue.status === 404) continue;
    if (!issue.ok) throw new Error(`GitHub issue lookup failed (${issue.status}).`);
    const data = await issue.json();
    if (data.number === command.issue && data.state === 'open' && !data.pull_request) matches.push(repo);
  }
  if (!matches.length) return [command.issue === null ? 'No connected repositories are available.' : 'No matching open issue was found in your connected repositories.'];
  if (matches.length > 1) {
    const pending: Pending = { command, choices: matches, messageId };
    await pool.query('UPDATE whatsapp_links SET pending_request=$2 WHERE phone=$1', [phone, JSON.stringify(pending)]);
    return chunks(['Choose a repository by replying with its number:', ...matches.map((repo, index) => `${index + 1}. ${repo.name}`)]);
  }
  return [await startRun(account.github_user_id, token, matches[0], command, account.model, messageId, schedule)];
}

export async function processWhatsAppInbox(schedule: (task: () => Promise<void>) => void, sendEmail: typeof sendWhatsAppVerificationEmail = sendWhatsAppVerificationEmail): Promise<boolean> {
  const lease = randomUUID();
  const claim = await pool.query<{ message_id: string; phone: string; body: string; response: (string | WhatsAppBody)[] | null; sent_count: number; attempts: number }>(`WITH item AS (
    SELECT message_id FROM whatsapp_inbox q WHERE completed_at IS NULL AND available_at <= now() AND (lease_until IS NULL OR lease_until < now())
      AND NOT EXISTS (SELECT 1 FROM whatsapp_inbox older WHERE older.phone=q.phone AND older.completed_at IS NULL AND older.sequence < q.sequence)
    ORDER BY sequence FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE whatsapp_inbox SET lease_token=$1, lease_until=now()+interval '5 minutes', attempts=attempts+1 FROM item WHERE whatsapp_inbox.message_id=item.message_id RETURNING whatsapp_inbox.message_id, phone, body, response, sent_count, attempts`, [lease]);
  const item = claim.rows[0]; if (!item) return false;
  try {
    const replies = item.response ?? await handle(item.phone, item.body, item.message_id, schedule, sendEmail);
    if (!item.response) {
      const saved = await pool.query("UPDATE whatsapp_inbox SET response=$3, body='' WHERE message_id=$1 AND lease_token=$2 RETURNING message_id", [item.message_id, lease, JSON.stringify(replies)]);
      if (!saved.rowCount) throw new Error('WhatsApp message lease lost.');
    }
    for (let index = item.sent_count; index < replies.length; index++) {
      const reply = replies[index];
      await sendWhatsApp(settings(), item.phone, typeof reply === 'string' ? { type: 'text', text: { body: reply } } : reply);
      await pool.query('UPDATE whatsapp_inbox SET sent_count=$3 WHERE message_id=$1 AND lease_token=$2', [item.message_id, lease, index + 1]);
    }
    await pool.query("UPDATE whatsapp_inbox SET completed_at=now(), body='', lease_token=NULL, lease_until=NULL WHERE message_id=$1 AND lease_token=$2", [item.message_id, lease]);
  } catch (error) {
    console.error('WhatsApp message processing failed:', error instanceof Error ? error.message : 'unknown error');
    if (item.attempts >= 5) {
      try {
        await sendWhatsApp(settings(), item.phone, { type: 'text', text: { body: 'Unable to process that request. Please check your Eniloop and GitHub connections and try again.' } });
        await pool.query("UPDATE whatsapp_inbox SET completed_at=now(), body='', lease_token=NULL, lease_until=NULL, last_error='Processing failed' WHERE message_id=$1 AND lease_token=$2", [item.message_id, lease]);
        return true;
      } catch { /* Retain the message until WhatsApp accepts a reply. */ }
    }
    await pool.query("UPDATE whatsapp_inbox SET lease_token=NULL, lease_until=NULL, available_at=now()+interval '1 minute', last_error='Processing failed' WHERE message_id=$1 AND lease_token=$2", [item.message_id, lease]);
  }
  return true;
}
