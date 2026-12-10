import {
  BufferJSON,
  DisconnectReason,
  initAuthCreds,
  jidNormalizedUser,
  makeWASocket,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type WASocket,
} from '@whiskeysockets/baileys';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import pino from 'pino';
import QRCode from 'qrcode';
import type { Pool } from '../runtime/shared.ts';
import { snapshotDefaultBranch, verifyRepository, type Repository } from '../../lib/github.ts';
import { enqueueRun } from '../../lib/runs.ts';
import { answerStream, plainChatMessages } from '../../lib/thread-chat.ts';

type ConnectionRow = {
  github_user_id: string;
  generation: number;
  sender_jid: string | null;
  credentials: string | null;
  state: 'disconnected' | 'linking' | 'connected';
  qr_code: string | null;
  qr_updated_at?: Date | null;
};

type AuthSnapshot = {
  creds: AuthenticationCreds;
  keys: SignalDataSet;
};

export type WhatsAppMessageKind = 'conversation' | 'task' | 'clarify';

const sockets = new Map<string, WASocket>();
const socketGenerations = new Map<string, number>();
const starting = new Map<string, Promise<void>>();
const accountLocks = new Map<string, Awaited<ReturnType<Pool['connect']>>>();
const reconnectTimers = new Map<string, () => void>();
const reconnectAttempts = new Map<string, number>();
const observedGenerations = new Map<string, number>();
const connectionTransitions = new Set<string>();
const qrRefreshSockets = new WeakSet<WASocket>();
const terminalDisconnects = new Map<string, { generation: number; clearCredentials: boolean }>();
const terminalDisconnectWrites = new Map<string, Promise<void>>();
let shuttingDown = false;
const MAX_INBOX_ATTEMPTS = 5;
const MAX_OUTBOX_ATTEMPTS = 8;
const QR_MAX_AGE_MS = 60_000;
const MAX_RECONNECT_ATTEMPTS = 5;
const logger = pino({ level: 'silent' });

export type WhatsAppConnectionDependencies = {
  makeSocket?: typeof makeWASocket;
  qrToDataURL?: typeof QRCode.toDataURL;
  scheduleReconnect?: (callback: () => void, delay: number) => () => void;
};

export function classifyWhatsAppMessage(text: string): {
  kind: WhatsAppMessageKind;
  title?: string;
  clarification?: string;
} {
  const normalized = text.trim().replace(/\s+/g, ' ').slice(0, 4000);
  if (!normalized) return { kind: 'clarify', clarification: 'What would you like help with?' };
  const lower = normalized.toLowerCase().replace(/[?.!]+$/, '').trim();

  if (/^(hi|hello|hey|good (morning|afternoon|evening)|thanks|thank you|bye|goodbye|ok|okay|sure|nice to meet you)$/.test(lower)
    || /^(what can you (do|help with)|how do you work|help|are you (there|working)|can you explain|could you explain|can you help(?: me)?)$/.test(lower)
    || /^(please|can you|could you)\s+(?:explain|describe|tell me|help me understand)\b/.test(lower)
    || /^(?:build|test)\s+(?:failure|error|output|logs?|results?|report)\b/.test(lower)
    || /^(what|why|when|where|who|how)\b/.test(lower)) {
    return { kind: 'conversation' };
  }

  const taskRequest = /^(?:(?:please|could you|can you|would you|i need you to|i want you to|can you help me|could you help me)\s+)?(?:fix|repair|resolve|implement|add|create|remove|delete|update|change|improve|make|build|refactor|debug|test|migrate|replace|enable|disable|support)\b/i.test(normalized);
  const problemReport = /\b(?:is|are|keeps?|seems?)\s+(?:broken|failing|crashing|not working|unresponsive|incorrect)\b|\b(?:doesn't|does not|won't|will not)\s+work\b/i.test(normalized);
  const knownTarget = /\b(login|sign[ -]?in|dashboard|settings|page|screen|form|button|navigation|api|endpoint|database|test|build|deployment|layout|style|theme|dark mode|bug|error|crash|feature|function|component|workflow|repository|file|code)\b/i.test(normalized);
  const vagueRequest = /\b(?:fix|repair|resolve|implement|add|create|remove|delete|update|change|improve|make|build|refactor|debug|test|migrate|replace|enable|disable|support)\s+(?:it|this|that|something|things?|stuff|everything|(?:(?:the|a|an)\s+)?(?:code|app|application|project|repository|issue|bug|error|system|change|feature|file))\s*[?.!]*$/i.test(normalized);

  if (problemReport && !taskRequest) {
    return {
      kind: 'clarify',
      clarification: 'What specific change should I make, and where? For example: “Fix the login redirect in the login page.”',
    };
  }

  if (taskRequest) {
    const hasSpecificTarget = knownTarget && !vagueRequest && !/\b(it|this|that|something|things|stuff|everything)\b/i.test(normalized);
    if (!hasSpecificTarget) {
      return {
        kind: 'clarify',
        clarification: 'What specific change should I make, and where? For example: “Fix the login redirect in the login page.”',
      };
    }
    return { kind: 'task', title: normalized.slice(0, 120) };
  }

  if (/\b(?:bug|issue|problem|error|broken|not working|fails?)\b/i.test(normalized)
    && /\b(login|sign[ -]?in|dashboard|settings|page|screen|form|button|navigation|api|endpoint|database|deployment|layout|style|theme|component|workflow|repository)\b/i.test(normalized)) {
    return {
      kind: 'clarify',
      clarification: 'What change would you like me to make to that part of the project?',
    };
  }

  if (/^(i (think|feel|guess)|maybe|not sure|it|this|that)\b/i.test(normalized)
    || /^(i need|i want|please|can you|could you|would you)\b/i.test(normalized)) {
    return {
      kind: 'clarify',
      clarification: 'Are you asking for a code change? If so, please describe the desired change and where it belongs.',
    };
  }
  return { kind: 'conversation' };
}

export function isWhatsAppQrExpired(updatedAt: Date | string | null, now = Date.now()): boolean {
  if (!updatedAt) return true;
  const time = updatedAt instanceof Date ? updatedAt.getTime() : Date.parse(updatedAt);
  return !Number.isFinite(time) || now - time >= QR_MAX_AGE_MS;
}

export function whatsappReplyKey(owner: string, messageId: string, kind = 'reply'): string {
  return createHash('sha256').update(JSON.stringify(['whatsapp-reply', owner, messageId, kind])).digest('hex');
}

export function whatsappRetryDelaySeconds(attempt: number, baseSeconds: number, maxSeconds: number): number {
  return Math.min(maxSeconds, baseSeconds * (2 ** Math.max(0, attempt - 1)));
}

export function whatsappRetriesExhausted(attempt: number, maximum: number): boolean {
  return attempt >= maximum;
}

export function isAuthorizedWhatsAppSender(linkedSenderJid: string | null, remoteJid: string): boolean {
  if (!linkedSenderJid) return false;
  const linked = jidNormalizedUser(linkedSenderJid);
  return !!linked && linked === jidNormalizedUser(remoteJid);
}

export function whatsappMessageKey(owner: string, messageId: string): string {
  return createHash('sha256').update(JSON.stringify(['whatsapp', owner, messageId])).digest('hex');
}

function encryptionKey(): Buffer {
  const value = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as hex.');
  return Buffer.from(value, 'hex');
}

export function encryptWhatsAppState(state: AuthSnapshot): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state, BufferJSON.replacer), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decryptWhatsAppState(value: string): AuthSnapshot {
  const data = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  const plaintext = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext, BufferJSON.reviver) as AuthSnapshot;
}

async function saveConnectionState(pool: Pool, owner: string, generation: number, state: Partial<ConnectionRow>): Promise<void> {
  await pool.query(`UPDATE whatsapp_connections SET
    sender_jid=CASE WHEN $3='connected' THEN $2 ELSE COALESCE($2,sender_jid) END,
    state=COALESCE($3,state),
    qr_code=CASE WHEN $3 IN ('disconnected','connected') THEN NULL ELSE COALESCE($4,qr_code) END,
    qr_updated_at=CASE WHEN $3 IN ('disconnected','connected') THEN NULL WHEN $4 IS NULL THEN qr_updated_at ELSE now() END,
    connected_at=CASE WHEN $3='linking' THEN NULL WHEN $3='connected' THEN COALESCE(connected_at,now()) ELSE connected_at END,
    updated_at=now()
    WHERE github_user_id=$1 AND generation=$5 AND state<>'disconnected'`,
  [owner, state.sender_jid ?? null, state.state ?? null, state.qr_code ?? null, generation]);
}

async function saveAuthSnapshot(pool: Pool, owner: string, generation: number, snapshot: AuthSnapshot): Promise<void> {
  await pool.query(
    "UPDATE whatsapp_connections SET credentials=$2, updated_at=now() WHERE github_user_id=$1 AND generation=$3 AND state<>'disconnected'",
    [owner, encryptWhatsAppState(snapshot), generation],
  );
}

async function authState(pool: Pool, row: ConnectionRow): Promise<{ state: AuthenticationState; saveCreds(): Promise<void>; updateCreds(value: AuthenticationCreds): void }> {
  let snapshot: AuthSnapshot = row.credentials
    ? decryptWhatsAppState(row.credentials)
    : { creds: initAuthCreds(), keys: {} };
  let creds = snapshot.creds;
  const persist = async () => {
    snapshot = { ...snapshot, creds };
    await saveAuthSnapshot(pool, row.github_user_id, row.generation, snapshot);
  };
  const state: AuthenticationState = {
    creds,
    keys: {
      get: async (type, ids) => {
        const records = snapshot.keys[type];
        const result: Record<string, unknown> = {};
        for (const id of ids) {
          if (records && records[id] !== null && records[id] !== undefined) result[id] = records[id];
        }
        return result as never;
      },
      set: async data => {
        snapshot = { ...snapshot, keys: { ...snapshot.keys } };
        for (const [type, values] of Object.entries(data)) {
          const current = { ...(snapshot.keys[type as keyof SignalDataSet] ?? {}) } as Record<string, unknown>;
          for (const [id, value] of Object.entries(values ?? {})) {
            if (value === null) delete current[id];
            else current[id] = value;
          }
          snapshot.keys[type as keyof SignalDataSet] = current as never;
        }
        await persist();
      },
      clear: async () => {
        snapshot = { ...snapshot, keys: {} };
        await persist();
      },
    },
  };
  return { state, saveCreds: persist, updateCreds: value => { creds = value; } };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown WhatsApp error';
}

async function releaseAccountLock(owner: string): Promise<void> {
  const client = accountLocks.get(owner);
  if (!client) return;
  accountLocks.delete(owner);
  try {
    await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`whatsapp:${owner}`]);
  } catch (error) {
    console.error(`Unable to release WhatsApp account lock: ${errorMessage(error)}`);
  } finally {
    client.release();
  }
}

async function acquireAccountLock(pool: Pool, owner: string): Promise<boolean> {
  if (accountLocks.has(owner)) return true;
  const client = await pool.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [`whatsapp:${owner}`],
    );
    if (!result.rows[0]?.locked) {
      client.release();
      return false;
    }
    accountLocks.set(owner, client);
    return true;
  } catch (error) {
    client.release();
    throw error;
  }
}

async function persistTerminalDisconnect(pool: Pool, owner: string): Promise<void> {
  const pending = terminalDisconnects.get(owner);
  if (!pending) return;
  const existing = terminalDisconnectWrites.get(owner);
  if (existing) {
    await existing;
    return;
  }

  const write = (async () => {
    try {
      const result = await pool.query(`UPDATE whatsapp_connections SET
        credentials=CASE WHEN $3 THEN NULL ELSE credentials END,state='disconnected',sender_jid=NULL,
        qr_code=NULL,qr_updated_at=NULL,connected_at=NULL,updated_at=now()
        WHERE github_user_id=$1 AND generation=$2`,
      [owner, pending.generation, pending.clearCredentials]);
      if (result.rowCount !== null && result.rowCount > 0 && terminalDisconnects.get(owner)?.generation === pending.generation) {
        terminalDisconnects.delete(owner);
      }
    } catch (error) {
      console.error(`Unable to stop reconnecting WhatsApp account: ${errorMessage(error)}`);
    }
  })();
  terminalDisconnectWrites.set(owner, write);
  try {
    await write;
  } finally {
    if (terminalDisconnectWrites.get(owner) === write) terminalDisconnectWrites.delete(owner);
  }
}

function scheduleReconnect(pool: Pool, owner: string, generation: number, dependencies: WhatsAppConnectionDependencies = {}): void {
  if (shuttingDown || reconnectTimers.has(owner) || terminalDisconnects.has(owner)) return;
  const attempt = (reconnectAttempts.get(owner) ?? 0) + 1;
  reconnectAttempts.set(owner, attempt);
  if (attempt > MAX_RECONNECT_ATTEMPTS) {
    reconnectAttempts.delete(owner);
    terminalDisconnects.set(owner, { generation, clearCredentials: true });
    void persistTerminalDisconnect(pool, owner);
    return;
  }
  const delay = Math.min(30_000, 1000 * (2 ** (attempt - 1)));
  const schedule = dependencies.scheduleReconnect ?? ((callback, milliseconds) => {
    const timer = setTimeout(callback, milliseconds);
    return () => clearTimeout(timer);
  });
  let cancel = () => {};
  cancel = schedule(() => {
    if (reconnectTimers.get(owner) !== cancel) return;
    reconnectTimers.delete(owner);
    void startWhatsAppConnections(pool, dependencies).catch(error => {
      console.error(`WhatsApp reconnect failed: ${errorMessage(error)}`);
    });
  }, delay);
  reconnectTimers.set(owner, cancel);
}

async function startConnection(pool: Pool, staleRow: ConnectionRow, dependencies: WhatsAppConnectionDependencies): Promise<void> {
  const owner = staleRow.github_user_id;
  let generation = staleRow.generation;
  if (shuttingDown || sockets.has(owner) || reconnectTimers.has(owner)) return;
  if (!await acquireAccountLock(pool, owner)) return;
  try {
    const result = await pool.query<ConnectionRow>(`SELECT github_user_id,generation,sender_jid,credentials,state,qr_code,qr_updated_at
      FROM whatsapp_connections WHERE github_user_id=$1 AND state<>'disconnected'`, [owner]);
    const row = result.rows[0];
    if (!row) {
      await releaseAccountLock(owner);
      return;
    }
    generation = row.generation;
    const auth = await authState(pool, row);
    const socket = (dependencies.makeSocket ?? makeWASocket)({ auth: auth.state, logger, printQRInTerminal: false });
    sockets.set(owner, socket);
    socketGenerations.set(owner, row.generation);
    socket.ev.on('creds.update', update => {
      const updated = { ...auth.state.creds, ...update };
      auth.state.creds = updated;
      auth.updateCreds(updated);
      void auth.saveCreds().catch(error => console.error('Unable to save WhatsApp credentials:', errorMessage(error)));
    });
    socket.ev.on('connection.update', update => {
      void (async () => {
        if (sockets.get(owner) !== socket || socketGenerations.get(owner) !== row.generation || shuttingDown) return;
        if (update.qr) {
          const qrCode = await (dependencies.qrToDataURL ?? QRCode.toDataURL)(update.qr);
          await saveConnectionState(pool, owner, row.generation, { state: 'linking', qr_code: qrCode });
        }
        if (update.connection === 'open') {
          reconnectAttempts.delete(owner);
          const jid = auth.state.creds.me?.id;
          await saveConnectionState(pool, owner, row.generation, { state: 'connected', sender_jid: jid ?? null, qr_code: null });
        }
        if (update.connection === 'close') {
          if (sockets.get(owner) !== socket || socketGenerations.get(owner) !== row.generation) return;
          connectionTransitions.add(owner);
          sockets.delete(owner);
          socketGenerations.delete(owner);
          try {
            if (qrRefreshSockets.has(socket)) {
              qrRefreshSockets.delete(socket);
              return;
            }
            const status = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
            if (status === DisconnectReason.loggedOut) {
              reconnectAttempts.delete(owner);
              terminalDisconnects.set(owner, { generation: row.generation, clearCredentials: true });
              await persistTerminalDisconnect(pool, owner);
            } else {
              try {
                await pool.query(`UPDATE whatsapp_connections SET state='linking',qr_code=NULL,qr_updated_at=NULL,
                  connected_at=NULL,updated_at=now() WHERE github_user_id=$1 AND generation=$2 AND state<>'disconnected'`,
                [owner, row.generation]);
              } catch (error) {
                console.error(`Unable to update WhatsApp connection state: ${errorMessage(error)}`);
              }
              scheduleReconnect(pool, owner, generation, dependencies);
            }
          } finally {
            await releaseAccountLock(owner);
            connectionTransitions.delete(owner);
          }
        }
      })().catch(error => console.error(`WhatsApp connection update failed: ${errorMessage(error)}`));
    });
    socket.ev.on('messages.upsert', update => {
      void (async () => {
        if (sockets.get(owner) !== socket || socketGenerations.get(owner) !== row.generation || shuttingDown) return;
        for (const message of update.messages) {
          if (message.key.fromMe === true) continue;
          const remoteJid = message.key.remoteJid;
          const messageId = message.key.id;
          const text = message.message?.conversation ?? message.message?.extendedTextMessage?.text ?? '';
          if (!remoteJid || remoteJid.endsWith('@g.us') || !messageId || !text.trim()) continue;
          await pool.query(`INSERT INTO whatsapp_inbox (message_id,github_user_id,remote_jid,message)
            VALUES ($1,$2,$3,$4) ON CONFLICT (github_user_id,message_id) DO NOTHING`,
          [messageId, owner, remoteJid, text.trim().slice(0, 4000)]);
        }
      })().catch(error => console.error('Unable to persist WhatsApp message:', errorMessage(error)));
    });
  } catch (error) {
    await releaseAccountLock(owner);
    console.error(`Unable to start WhatsApp connection: ${errorMessage(error)}`);
    scheduleReconnect(pool, owner, generation, dependencies);
  }
}

export async function startWhatsAppConnections(pool: Pool, dependencies: WhatsAppConnectionDependencies = {}): Promise<void> {
  if (process.env.WHATSAPP_ENABLED !== 'true' || shuttingDown) return;
  const result = await pool.query<ConnectionRow>(`SELECT github_user_id,generation,sender_jid,credentials,state,qr_code,qr_updated_at
    FROM whatsapp_connections WHERE state<>'disconnected'`);
  for (const row of result.rows) {
    const owner = row.github_user_id;
    const previousGeneration = observedGenerations.get(owner);
    if (previousGeneration !== undefined && previousGeneration !== row.generation) {
      const timer = reconnectTimers.get(owner);
      if (timer) timer();
      reconnectTimers.delete(owner);
      reconnectAttempts.delete(owner);
      terminalDisconnects.delete(owner);
    }
    observedGenerations.set(owner, row.generation);
    if (sockets.has(owner) && socketGenerations.get(owner) !== row.generation) {
      const staleSocket = sockets.get(owner)!;
      sockets.delete(owner);
      socketGenerations.delete(owner);
      reconnectAttempts.delete(owner);
      staleSocket.end(undefined);
      await releaseAccountLock(owner);
    }
    const terminalDisconnect = terminalDisconnects.get(owner);
    if (terminalDisconnect && terminalDisconnect.generation !== row.generation) {
      terminalDisconnects.delete(owner);
    }
    if (terminalDisconnects.has(owner)) {
      await persistTerminalDisconnect(pool, owner);
      continue;
    }
    if (sockets.has(owner) && row.state === 'linking' && row.qr_code && isWhatsAppQrExpired(row.qr_updated_at ?? null)) {
      const expired = await pool.query(`UPDATE whatsapp_connections SET qr_code=NULL,qr_updated_at=now(),updated_at=now()
        WHERE github_user_id=$1 AND generation=$2 AND state='linking' AND qr_code IS NOT NULL
          AND qr_updated_at<=now()-interval '60 seconds' RETURNING github_user_id`, [owner, row.generation]);
      const socket = sockets.get(owner);
      if (expired.rowCount && socket) {
        qrRefreshSockets.add(socket);
        socket.end(undefined);
      }
    }
    if (sockets.has(owner) || reconnectTimers.has(owner) || connectionTransitions.has(owner)) continue;
    let task = starting.get(owner);
    if (!task) {
      task = startConnection(pool, row, dependencies);
      starting.set(owner, task);
    }
    await task.finally(() => starting.delete(owner));
  }

  const active = await pool.query<{ github_user_id: string; generation: number }>(
    `SELECT github_user_id,generation FROM whatsapp_connections WHERE state<>'disconnected'`,
  );
  for (const owner of [...observedGenerations.keys()]) {
    if (active.rows.some(row => row.github_user_id === owner)) continue;
    observedGenerations.delete(owner);
    reconnectAttempts.delete(owner);
    terminalDisconnects.delete(owner);
    const timer = reconnectTimers.get(owner);
    if (timer) timer();
    reconnectTimers.delete(owner);
  }
  for (const owner of [...sockets.keys()]) {
    const activeConnection = active.rows.find(row => row.github_user_id === owner);
    if (!activeConnection || activeConnection.generation !== socketGenerations.get(owner)) {
      const socket = sockets.get(owner);
      sockets.delete(owner);
      socketGenerations.delete(owner);
      reconnectAttempts.delete(owner);
      if (!activeConnection) observedGenerations.delete(owner);
      const timer = reconnectTimers.get(owner);
      if (timer) timer();
      reconnectTimers.delete(owner);
      socket?.end(undefined);
      await releaseAccountLock(owner);
    }
  }
}

export async function shutdownWhatsAppConnections(): Promise<void> {
  shuttingDown = true;
  for (const cancel of reconnectTimers.values()) cancel();
  reconnectTimers.clear();
  for (const [owner, socket] of sockets) {
    sockets.delete(owner);
    socketGenerations.delete(owner);
    try {
      socket.end(undefined);
    } catch (error) {
      console.error(`Unable to close WhatsApp socket: ${errorMessage(error)}`);
    } finally {
      await releaseAccountLock(owner);
    }
  }
}

function decryptRepositoryCredential(value: string): string {
  const data = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

async function directTask(pool: Pool, owner: string, messageId: string, text: string): Promise<{ runId: string; title: string }> {
  const connection = await pool.query<{
    repository_id: number | string;
    repository_name: string;
    installation_id: number | string;
    credential: string;
  }>(`SELECT repository_id,repository_name,installation_id,credential
    FROM repository_connections WHERE github_user_id=$1 AND credential_expires_at>now()`, [owner]);
  const row = connection.rows[0];
  if (!row) throw new Error('Repository connection is missing or expired. Reconnect in EniLoop.');
  const token = decryptRepositoryCredential(row.credential);
  const repository: Repository = { id: Number(row.repository_id), name: row.repository_name, installation: Number(row.installation_id) };
  if (!await verifyRepository(repository, token)) {
    throw new Error('The selected repository is no longer available to this GitHub account. Reconnect in EniLoop.');
  }
  const sha = await snapshotDefaultBranch(repository, token);
  const title = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  const key = whatsappMessageKey(owner, messageId);
  const model = process.env.SIE_CODE_MODEL?.trim();
  if (!model) throw new Error('SIE_CODE_MODEL is not configured.');
  const snapshot = {
    number: null,
    title,
    body: text.trim(),
    _eniloo_direct_task: true,
    _eniloo_publish_task: true,
    _eniloo_model: model,
  };
  const runId = await enqueueRun(owner, repository, snapshot, sha, key, model, undefined, true);
  return { runId, title };
}

async function conversation(pool: Pool, owner: string, text: string): Promise<string> {
  const connection = await pool.query<{ repository_name: string }>(
    'SELECT repository_name FROM repository_connections WHERE github_user_id=$1',
    [owner],
  );
  const repository = connection.rows[0]?.repository_name ?? 'your connected repository';
  const model = process.env.SIE_CODE_MODEL?.trim();
  if (!model) throw new Error('SIE_CODE_MODEL is not configured.');
  const response = await answerStream({
    model,
    messages: plainChatMessages(repository, model, [], text),
    signal: AbortSignal.timeout(60000),
    save: async () => {},
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.text()).trim().slice(0, 4000) || 'I could not generate a reply.';
}

type InboxClaim = {
  message_id: string;
  github_user_id: string;
  remote_jid: string;
  message: string;
  linked_sender_jid: string | null;
  connection_state: string | null;
  lease_token: string;
  attempts: number;
};

export async function claimWhatsAppInbox(pool: Pool): Promise<InboxClaim[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE whatsapp_inbox SET failed_at=now(),lease_token=NULL,lease_until=NULL,
      last_error=COALESCE(last_error,'Processing attempts exhausted')
      WHERE processed_at IS NULL AND failed_at IS NULL AND attempts >= $1 AND (lease_until IS NULL OR lease_until < now())`,
    [MAX_INBOX_ATTEMPTS]);
    const selected = await client.query<Omit<InboxClaim, 'lease_token' | 'attempts'>>(
      `SELECT i.message_id,i.github_user_id,i.remote_jid,i.message,
        c.sender_jid AS linked_sender_jid,c.state AS connection_state
       FROM whatsapp_inbox i LEFT JOIN whatsapp_connections c ON c.github_user_id=i.github_user_id
       WHERE i.processed_at IS NULL AND i.failed_at IS NULL AND i.attempts < $1
         AND i.available_at<=now() AND (i.lease_until IS NULL OR i.lease_until<now())
       ORDER BY i.received_at LIMIT 20 FOR UPDATE OF i SKIP LOCKED`,
      [MAX_INBOX_ATTEMPTS],
    );
    const claimed: InboxClaim[] = [];
    for (const item of selected.rows) {
      const token = randomUUID();
      const result = await client.query<{ attempts: number }>(`UPDATE whatsapp_inbox SET
        lease_token=$3,lease_until=now()+interval '5 minutes',attempts=attempts+1
        WHERE github_user_id=$1 AND message_id=$2 RETURNING attempts`,
      [item.github_user_id, item.message_id, token]);
      if (result.rows[0]) claimed.push({ ...item, lease_token: token, attempts: result.rows[0].attempts });
    }
    await client.query('COMMIT');
    return claimed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function maintainLease(pool: Pool, table: 'whatsapp_inbox' | 'whatsapp_outbox', idColumn: 'message_id' | 'id', id: string, token: string): () => void {
  const timer = setInterval(() => {
    void pool.query(`UPDATE ${table} SET lease_until=now()+interval '5 minutes'
      WHERE ${idColumn}=$1 AND lease_token=$2`, [id, token]).catch(error => {
      console.error(`Unable to renew WhatsApp ${table} claim: ${errorMessage(error)}`);
    });
  }, 60_000);
  return () => clearInterval(timer);
}

async function sendOutbox(
  pool: Pool,
  owner: string,
  recipient: string,
  kind: string,
  runId: string | null,
  message: string,
  dedupeKey: string,
): Promise<void> {
  await pool.query(`INSERT INTO whatsapp_outbox (github_user_id,run_id,kind,recipient_jid,message,dedupe_key)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING`,
  [owner, runId, kind, recipient, message.slice(0, 4000), dedupeKey]);
}

export async function processWhatsAppInbox(pool: Pool): Promise<void> {
  const items = await claimWhatsAppInbox(pool);
  for (const item of items) {
    const releaseLease = maintainLease(pool, 'whatsapp_inbox', 'message_id', item.message_id, item.lease_token);
    try {
      if (item.connection_state !== 'connected') {
        await pool.query(`UPDATE whatsapp_inbox SET failed_at=now(),last_error='WhatsApp connection is not active',
          lease_token=NULL,lease_until=NULL WHERE github_user_id=$1 AND message_id=$2 AND lease_token=$3`,
        [item.github_user_id, item.message_id, item.lease_token]);
        continue;
      }
      if (!isAuthorizedWhatsAppSender(item.linked_sender_jid, item.remote_jid)) {
        await pool.query(`UPDATE whatsapp_inbox SET failed_at=now(),last_error='Unauthorized sender',
          lease_token=NULL,lease_until=NULL WHERE github_user_id=$1 AND message_id=$2 AND lease_token=$3`,
        [item.github_user_id, item.message_id, item.lease_token]);
        continue;
      }

      const classified = classifyWhatsAppMessage(item.message);
      let reply: string;
      let runId: string | null = null;
      let kind: string;
      if (classified.kind === 'clarify') {
        kind = 'clarification';
        reply = classified.clarification ?? 'Please describe the code change more precisely.';
      } else if (classified.kind === 'task') {
        const created = await directTask(pool, item.github_user_id, item.message_id, classified.title ?? item.message);
        runId = created.runId;
        kind = 'accepted';
        reply = `Task accepted as run ${created.runId}: ${created.title}`;
      } else {
        kind = 'conversation';
        reply = await conversation(pool, item.github_user_id, item.message);
      }
      const dedupeKey = runId
        ? `run:${item.github_user_id}:${runId}:${kind}`
        : whatsappReplyKey(item.github_user_id, item.message_id, kind);
      await sendOutbox(pool, item.github_user_id, item.remote_jid, kind, runId, reply, dedupeKey);
      await pool.query(`UPDATE whatsapp_inbox SET processed_at=now(),last_error=NULL,lease_token=NULL,lease_until=NULL
        WHERE github_user_id=$1 AND message_id=$2 AND lease_token=$3`,
      [item.github_user_id, item.message_id, item.lease_token]);
    } catch (error) {
      const detail = errorMessage(error).slice(0, 500);
      const terminal = whatsappRetriesExhausted(item.attempts, MAX_INBOX_ATTEMPTS);
      await pool.query(`UPDATE whatsapp_inbox SET last_error=$4,
        failed_at=CASE WHEN $5 THEN now() ELSE NULL END,
        available_at=CASE WHEN $5 THEN available_at ELSE now()+($6 * interval '1 second') END,
        lease_token=NULL,lease_until=NULL
        WHERE github_user_id=$1 AND message_id=$2 AND lease_token=$3`,
      [item.github_user_id, item.message_id, item.lease_token, detail, terminal,
        whatsappRetryDelaySeconds(item.attempts, 5, 300)]);
      if (terminal) {
        console.error(`WhatsApp inbox processing exhausted retries: ${detail}`);
        await sendOutbox(pool, item.github_user_id, item.remote_jid, 'processing-error', null,
          'Unable to process that message after several attempts. Please try again later.',
          whatsappReplyKey(item.github_user_id, item.message_id, 'processing-error'));
      }
    } finally {
      releaseLease();
    }
  }
}

export async function createWhatsAppRunNotifications(pool: Pool): Promise<void> {
  const result = await pool.query<{ github_user_id: string; sender_jid: string; id: string; status: string; title: string | null }>(`
    SELECT c.github_user_id,c.sender_jid,r.id::text,r.status,r.issue_snapshot->>'title' AS title
    FROM whatsapp_connections c JOIN runs r ON r.requester=c.github_user_id
    WHERE c.state='connected' AND c.sender_jid IS NOT NULL
      AND r.status IN ('completed','failed','stopped')
      AND r.updated_at>=now()-interval '10 minutes'
  `);
  for (const run of result.rows) {
    if (run.status === 'stopped') continue;
    const kind = `run-${run.status}`;
    await sendOutbox(
      pool,
      run.github_user_id,
      run.sender_jid,
      kind,
      run.id,
      `Run ${run.id} ${run.status}${run.title ? `: ${run.title}` : ''}.`,
      `run:${run.github_user_id}:${run.id}:${kind}`,
    );
  }
}

type OutboxClaim = {
  id: string;
  github_user_id: string;
  recipient_jid: string;
  message: string;
  lease_token: string;
  attempts: number;
};

export async function claimWhatsAppOutbox(pool: Pool): Promise<OutboxClaim[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE whatsapp_outbox SET failed_at=now(),lease_token=NULL,lease_until=NULL,
      last_error=COALESCE(last_error,'Delivery attempts exhausted')
      WHERE delivered_at IS NULL AND failed_at IS NULL AND attempts >= $1 AND (lease_until IS NULL OR lease_until < now())`,
    [MAX_OUTBOX_ATTEMPTS]);
    const selected = await client.query<Omit<OutboxClaim, 'lease_token'>>(
      `SELECT id::text,github_user_id,recipient_jid,message,attempts FROM whatsapp_outbox
       WHERE delivered_at IS NULL AND failed_at IS NULL AND attempts < $1 AND available_at<=now()
         AND (lease_until IS NULL OR lease_until<now())
       ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED`,
      [MAX_OUTBOX_ATTEMPTS],
    );
    const claimed: OutboxClaim[] = [];
    for (const item of selected.rows) {
      const token = randomUUID();
      const result = await client.query<{ attempts: number }>(`UPDATE whatsapp_outbox SET
        lease_token=$2,lease_until=now()+interval '5 minutes',attempts=attempts+1
        WHERE id=$1 RETURNING attempts`, [item.id, token]);
      if (result.rows[0]) claimed.push({ ...item, lease_token: token, attempts: result.rows[0].attempts });
    }
    await client.query('COMMIT');
    return claimed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function processWhatsAppOutbox(
  pool: Pool,
  send: (owner: string, recipient: string, message: string) => Promise<boolean> = async (owner, recipient, message) => {
    const socket = sockets.get(owner);
    if (!socket) return false;
    await socket.sendMessage(recipient, { text: message });
    return true;
  },
): Promise<void> {
  const items = await claimWhatsAppOutbox(pool);
  for (const item of items) {
    const releaseLease = maintainLease(pool, 'whatsapp_outbox', 'id', item.id, item.lease_token);
    try {
      if (!await send(item.github_user_id, item.recipient_jid, item.message)) {
        await pool.query(`UPDATE whatsapp_outbox SET attempts=GREATEST(0,attempts-1),lease_token=NULL,lease_until=NULL,
          available_at=now()+interval '5 seconds' WHERE id=$1 AND lease_token=$2`, [item.id, item.lease_token]);
        continue;
      }
      await pool.query(`UPDATE whatsapp_outbox SET delivered_at=now(),last_error=NULL,lease_token=NULL,lease_until=NULL
        WHERE id=$1 AND lease_token=$2`, [item.id, item.lease_token]);
    } catch (error) {
      const detail = errorMessage(error).slice(0, 500);
      await pool.query(`UPDATE whatsapp_outbox SET last_error=$3,
        failed_at=CASE WHEN attempts >= $4 THEN now() ELSE NULL END,
        available_at=CASE WHEN attempts >= $4 THEN available_at ELSE now()+($5 * interval '1 second') END,
        lease_token=NULL,lease_until=NULL
        WHERE id=$1 AND lease_token=$2`,
      [item.id, item.lease_token, detail, MAX_OUTBOX_ATTEMPTS,
        whatsappRetryDelaySeconds(item.attempts, 5, 300)]);
      if (whatsappRetriesExhausted(item.attempts, MAX_OUTBOX_ATTEMPTS)) {
        console.error(`WhatsApp outbox exhausted retries: ${detail}`);
      }
    } finally {
      releaseLease();
    }
  }
}
