import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claimWhatsAppInbox,
  claimWhatsAppOutbox,
  classifyWhatsAppMessage,
  decryptWhatsAppState,
  encryptWhatsAppState,
  isWhatsAppQrExpired,
  isAuthorizedWhatsAppSender,
  processWhatsAppInbox,
  processWhatsAppOutbox,
  shutdownWhatsAppConnections,
  startWhatsAppConnections,
  whatsappMessageKey,
  whatsappReplyKey,
  whatsappRetryDelaySeconds,
  whatsappRetriesExhausted,
} from '../whatsapp/whatsapp.ts';
import { DisconnectReason, initAuthCreds } from '@whiskeysockets/baileys';
import type { WASocket } from '@whiskeysockets/baileys';
import type { DbClient, Pool, QueryResult, Row } from '../runtime/shared.ts';

test('greetings, capability questions, and ordinary questions are conversation', () => {
  assert.equal(classifyWhatsAppMessage('Hi').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Good morning!').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Thanks').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('What can you do?').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('How do you work?').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Can you explain the login bug?').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Please explain the build failure').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Build failure').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Test output').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('What is the status of the login page?').kind, 'conversation');
});

test('imperative and natural-language change requests create tasks', () => {
  assert.deepEqual(classifyWhatsAppMessage('Fix the login redirect'), {
    kind: 'task',
    title: 'Fix the login redirect',
  });
  assert.deepEqual(classifyWhatsAppMessage('Fix the login bug'), {
    kind: 'task',
    title: 'Fix the login bug',
  });
  assert.equal(classifyWhatsAppMessage('Can you make the dashboard responsive?').kind, 'task');
  assert.equal(classifyWhatsAppMessage('Please add dark mode to the settings page.').kind, 'task');
  assert.equal(classifyWhatsAppMessage('Can you help me fix the login page?').kind, 'task');
});

test('problem reports ask for clarification instead of creating tasks', () => {
  for (const message of [
    'The login is broken',
    'The API is failing',
    'The dashboard is not working',
    'The login page is broken.',
  ]) {
    assert.equal(classifyWhatsAppMessage(message).kind, 'clarify', message);
  }
});

test('incomplete and ambiguous task requests require clarification', () => {
  assert.equal(classifyWhatsAppMessage('Fix it').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('Update the code').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('Fix').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('Can you make it better?').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('I need help with the settings page.').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('I found a bug in the login page.').kind, 'clarify');
  assert.equal(classifyWhatsAppMessage('Fix the bug.').kind, 'clarify');
});

test('unknown ordinary messages stay conversational and cannot infer a task from words alone', () => {
  assert.equal(classifyWhatsAppMessage('I saw a bug in the movie last night.').kind, 'conversation');
  assert.equal(classifyWhatsAppMessage('Tell me about the build system.').kind, 'conversation');
});

test('message identities and ordinary reply keys are deterministic and owner-scoped', () => {
  assert.equal(
    whatsappMessageKey('42', 'wamid-message-1'),
    whatsappMessageKey('42', 'wamid-message-1'),
  );
  assert.notEqual(whatsappMessageKey('42', 'wamid-message-1'), whatsappMessageKey('43', 'wamid-message-1'));
  assert.equal(whatsappReplyKey('42', 'wamid-message-1'), whatsappReplyKey('42', 'wamid-message-1'));
  assert.notEqual(whatsappReplyKey('42', 'wamid-message-1'), whatsappReplyKey('42', 'wamid-message-2'));
  assert.equal(isAuthorizedWhatsAppSender('123@s.whatsapp.net', '123@s.whatsapp.net'), true);
  assert.equal(isAuthorizedWhatsAppSender('123:4@s.whatsapp.net', '123@s.whatsapp.net'), true);
});

test('unauthorized senders cannot create tasks', () => {
  assert.equal(isAuthorizedWhatsAppSender('123@s.whatsapp.net', '456@s.whatsapp.net'), false);
  assert.equal(isAuthorizedWhatsAppSender(null, '123@s.whatsapp.net'), false);
  assert.equal(isAuthorizedWhatsAppSender('123@s.whatsapp.net', '123-456@g.us'), false);
});

test('WhatsApp auth state is encrypted and authenticated', () => {
  const oldKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = '42'.repeat(32);
  try {
    const encrypted = encryptWhatsAppState({ creds: initAuthCreds(), keys: {} });
    const decrypted = decryptWhatsAppState(encrypted);
    assert.equal(decrypted.creds.registered, false);
    assert.deepEqual(decrypted.keys, {});
  } finally {
    if (oldKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = oldKey;
  }
});

test('QR expiry and retry backoff are bounded', () => {
  const now = Date.now();
  assert.equal(isWhatsAppQrExpired(new Date(now - 61_000), now), true);
  assert.equal(isWhatsAppQrExpired(new Date(now - 10_000), now), false);
  assert.equal(isWhatsAppQrExpired(null, now), true);
  assert.equal(whatsappRetryDelaySeconds(1, 5, 300), 5);
  assert.equal(whatsappRetryDelaySeconds(8, 5, 300), 300);
  assert.equal(whatsappRetriesExhausted(4, 5), false);
  assert.equal(whatsappRetriesExhausted(5, 5), true);
});

type MockInbox = {
  message_id: string;
  github_user_id: string;
  remote_jid: string;
  message: string;
  attempts: number;
  lease_token: string | null;
  linked_sender_jid?: string | null;
  failed_at?: boolean;
  last_error?: string | null;
};
type MockOutbox = {
  id: string;
  github_user_id: string;
  recipient_jid: string;
  message: string;
  attempts: number;
  lease_token: string | null;
  delivered_at?: boolean;
  failed_at?: boolean;
  last_error?: string | null;
};
type ClaimStore = { inbox: MockInbox[]; outbox: MockOutbox[]; locks: Set<string> };

class ClaimPool implements Pool {
  private readonly store: ClaimStore;

  constructor(store: ClaimStore) {
    this.store = store;
  }

  async query<R extends Row = Row>(sql: string, values: unknown[] = []): Promise<QueryResult<R>> {
    const row = this.store.outbox.find(item => item.id === values[0]);
    const inbox = this.store.inbox.find(item => item.github_user_id === values[0] && item.message_id === values[1]);
    if (inbox && sql.includes("SET failed_at=now(),last_error='Unauthorized sender'")) {
      inbox.failed_at = true;
      inbox.last_error = 'Unauthorized sender';
      inbox.lease_token = null;
    } else if (row && sql.includes('SET delivered_at=now()')) {
      row.delivered_at = true;
      row.lease_token = null;
      row.last_error = null;
    } else if (row && sql.includes('SET last_error=$3')) {
      row.last_error = String(values[2]);
      row.failed_at = row.attempts >= Number(values[3]);
      row.lease_token = null;
    } else if (row && sql.includes('attempts=GREATEST(0,attempts-1)')) {
      row.attempts = Math.max(0, row.attempts - 1);
      row.lease_token = null;
    }
    return { rows: [], rowCount: row ? 1 : 0 };
  }

  async connect(): Promise<DbClient> {
    const locked = new Set<string>();
    const query = async <R extends Row = Row>(sql: string, values: unknown[] = []): Promise<QueryResult<R>> => {
      let rows: object[] = [];
      if (sql === 'COMMIT' || sql === 'ROLLBACK') {
        for (const id of locked) this.store.locks.delete(id);
        locked.clear();
      } else if (sql.includes('SELECT i.message_id')) {
        const row = this.store.inbox.find(item => !item.lease_token && !this.store.locks.has(`inbox:${item.github_user_id}:${item.message_id}`));
        if (row) {
          const id = `inbox:${row.github_user_id}:${row.message_id}`;
          this.store.locks.add(id);
          locked.add(id);
          rows = [{
            message_id: row.message_id,
            github_user_id: row.github_user_id,
            remote_jid: row.remote_jid,
            message: row.message,
            linked_sender_jid: row.linked_sender_jid ?? row.remote_jid,
            connection_state: 'connected',
          }];
        }
      } else if (sql.includes('SELECT id::text,github_user_id,recipient_jid,message,attempts')) {
        const row = this.store.outbox.find(item => !item.lease_token && !this.store.locks.has(`outbox:${item.id}`));
        if (row) {
          const id = `outbox:${row.id}`;
          this.store.locks.add(id);
          locked.add(id);
          rows = [{ ...row }];
        }
      } else if (sql.includes('UPDATE whatsapp_inbox SET') && sql.includes('lease_token=$3')) {
        const row = this.store.inbox.find(item => item.github_user_id === values[0] && item.message_id === values[1]);
        if (row) {
          row.lease_token = String(values[2]);
          row.attempts++;
          rows = [{ attempts: row.attempts }];
        }
      } else if (sql.includes('UPDATE whatsapp_outbox SET') && sql.includes('lease_token=$2')) {
        const row = this.store.outbox.find(item => item.id === values[0]);
        if (row) {
          row.lease_token = String(values[1]);
          row.attempts++;
          rows = [{ attempts: row.attempts }];
        }
      }
      return { rows: rows as R[], rowCount: rows.length };
    };
    return { query, release: () => { for (const id of locked) this.store.locks.delete(id); } };
  }
}

test('concurrent inbox and outbox claims use skip-locked single ownership', async () => {
  const inboxStore: ClaimStore = {
    inbox: [{ message_id: 'incoming-1', github_user_id: '42', remote_jid: '42@s.whatsapp.net', message: 'Hi', attempts: 0, lease_token: null }],
    outbox: [],
    locks: new Set(),
  };
  const [inboxFirst, inboxSecond] = await Promise.all([
    claimWhatsAppInbox(new ClaimPool(inboxStore)),
    claimWhatsAppInbox(new ClaimPool(inboxStore)),
  ]);
  assert.equal(inboxFirst.length + inboxSecond.length, 1);
  assert.equal(inboxStore.inbox[0].attempts, 1);

  const outboxStore: ClaimStore = {
    inbox: [],
    outbox: [{ id: '1', github_user_id: '42', recipient_jid: '42@s.whatsapp.net', message: 'Hello', attempts: 0, lease_token: null }],
    locks: new Set(),
  };
  const [outboxFirst, outboxSecond] = await Promise.all([
    claimWhatsAppOutbox(new ClaimPool(outboxStore)),
    claimWhatsAppOutbox(new ClaimPool(outboxStore)),
  ]);
  assert.equal(outboxFirst.length + outboxSecond.length, 1);
  assert.equal(outboxStore.outbox[0].attempts, 1);
});

test('unauthorized inbox messages are retained in a terminal failed state', async () => {
  const store: ClaimStore = {
    inbox: [{
      message_id: 'unauthorized-1',
      github_user_id: '42',
      remote_jid: '456@s.whatsapp.net',
      linked_sender_jid: '123@s.whatsapp.net',
      message: 'Fix the login bug',
      attempts: 0,
      lease_token: null,
    }],
    outbox: [],
    locks: new Set(),
  };
  await processWhatsAppInbox(new ClaimPool(store));
  assert.equal(store.inbox[0].failed_at, true);
  assert.equal(store.inbox[0].last_error, 'Unauthorized sender');
  assert.equal(store.outbox.length, 0);
});

test('outbox delivery marks success only after send confirmation and stops after retry exhaustion', async () => {
  const successful: ClaimStore = {
    inbox: [],
    outbox: [{ id: 'success', github_user_id: '42', recipient_jid: '42@s.whatsapp.net', message: 'Hello', attempts: 0, lease_token: null }],
    locks: new Set(),
  };
  let sends = 0;
  await processWhatsAppOutbox(new ClaimPool(successful), async () => { sends++; return true; });
  assert.equal(sends, 1);
  assert.equal(successful.outbox[0].delivered_at, true);

  const exhausted: ClaimStore = {
    inbox: [],
    outbox: [{ id: 'exhausted', github_user_id: '42', recipient_jid: '42@s.whatsapp.net', message: 'Hello', attempts: 7, lease_token: null }],
    locks: new Set(),
  };
  await processWhatsAppOutbox(new ClaimPool(exhausted), async () => { throw new Error('mock send failed'); });
  assert.equal(exhausted.outbox[0].attempts, 8);
  assert.equal(exhausted.outbox[0].delivered_at, undefined);
  assert.equal(exhausted.outbox[0].failed_at, true);
  assert.equal(exhausted.outbox[0].last_error, 'mock send failed');
});

test('QR expiry refreshes pairing without spending failure retries', async () => {
  type Connection = {
    github_user_id: string;
    generation: number;
    sender_jid: string | null;
    credentials: string | null;
    state: 'disconnected' | 'linking' | 'connected';
    qr_code: string | null;
    qr_updated_at: Date | null;
  };
  class SocketPool implements Pool {
    readonly rows = new Map<string, Connection>([
      ['42', { github_user_id: '42', generation: 1, sender_jid: null, credentials: null, state: 'linking', qr_code: null, qr_updated_at: null }],
    ]);
    readonly inboxKeys = new Set<string>();
    terminalUpdateFailures = 0;

    async query<R extends Row = Row>(sql: string, values: unknown[] = []): Promise<QueryResult<R>> {
      let rows: object[] = [];
      if (sql.includes('INSERT INTO whatsapp_inbox')) {
        assert.match(sql, /ON CONFLICT \(github_user_id,message_id\) DO NOTHING/);
        this.inboxKeys.add(`${values[1]}:${values[0]}`);
      } else if (sql.includes('credentials=CASE WHEN $3 THEN NULL ELSE credentials END,state=\'disconnected\'')) {
        if (this.terminalUpdateFailures > 0) {
          this.terminalUpdateFailures--;
          throw new Error('injected terminal update failure');
        }
        const row = this.rows.get(String(values[0]));
        if (row && row.generation === Number(values[1])) {
          row.state = 'disconnected';
          row.sender_jid = null;
          row.qr_code = null;
          row.qr_updated_at = null;
          row.credentials = values[2] ? null : row.credentials;
          rows = [row];
        }
      } else if (sql.includes('SET state=\'linking\',qr_code=NULL,qr_updated_at=NULL')) {
        const row = this.rows.get(String(values[0]));
        if (row && row.generation === Number(values[1]) && row.state !== 'disconnected') {
          row.state = 'linking';
          row.qr_code = null;
          row.qr_updated_at = null;
          rows = [row];
        }
      } else if (sql.includes("qr_updated_at<=now()-interval '60 seconds' RETURNING")) {
        const row = this.rows.get(String(values[0]));
        if (row && row.generation === Number(values[1]) && row.state === 'linking' && row.qr_code) {
          row.qr_code = null;
          row.qr_updated_at = new Date();
          rows = [{ github_user_id: row.github_user_id }];
        }
      } else if (sql.includes('sender_jid=CASE WHEN $3=\'connected\'')) {
        const row = this.rows.get(String(values[0]));
        if (row && row.generation === Number(values[4]) && row.state !== 'disconnected') {
          if (values[2]) row.state = values[2] as Connection['state'];
          if (values[2] === 'connected') row.sender_jid = values[1] as string | null;
          if (values[2] === 'disconnected' || values[2] === 'connected') {
            row.qr_code = null;
            row.qr_updated_at = null;
          } else if (values[3]) {
            row.qr_code = String(values[3]);
            row.qr_updated_at = new Date();
          }
          rows = [row];
        }
      } else if (sql.startsWith('SELECT github_user_id,generation FROM whatsapp_connections WHERE state<>')) {
        rows = [...this.rows.values()].filter(row => row.state !== 'disconnected')
          .map(row => ({ github_user_id: row.github_user_id, generation: row.generation }));
      } else if (sql.includes('FROM whatsapp_connections WHERE state<>\'disconnected\'')) {
        rows = [...this.rows.values()].filter(row => row.state !== 'disconnected');
      } else if (sql.includes('FROM whatsapp_connections WHERE github_user_id=$1')) {
        const row = this.rows.get(String(values[0]));
        rows = row && row.state !== 'disconnected' ? [row] : [];
      } else if (sql.includes('SELECT github_user_id FROM whatsapp_connections WHERE state<>')) {
        rows = [...this.rows.values()].filter(row => row.state !== 'disconnected')
          .map(row => ({ github_user_id: row.github_user_id, generation: row.generation }));
      }
      return { rows: rows as R[], rowCount: rows.length };
    }

    async connect(): Promise<DbClient> {
      return {
        query: async <R extends Row = Row>(sql: string): Promise<QueryResult<R>> => ({
          rows: [{ locked: true } as R],
          rowCount: sql.includes('pg_try_advisory_lock') ? 1 : 0,
        }),
        release: () => {},
      };
    }
  }

  class MockSocket {
    private readonly listeners = new Map<string, ((event: unknown) => void)[]>();
    readonly ev = {
      on: (name: string, listener: (event: unknown) => void) => {
        const listeners = this.listeners.get(name) ?? [];
        listeners.push(listener);
        this.listeners.set(name, listeners);
        return this.ev;
      },
    };
    ends = 0;
    emit(name: string, event: unknown) {
      for (const listener of this.listeners.get(name) ?? []) listener(event);
    }
    end() {
      this.ends++;
      this.emit('connection.update', {
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } },
      });
    }
    async sendMessage() { return {}; }
  }

  const pool = new SocketPool();
  const created: MockSocket[] = [];
  const scheduled: { callback: () => void; delay: number; cancelled: boolean }[] = [];
  const dependencies: import('../whatsapp/whatsapp.ts').WhatsAppConnectionDependencies = {
    makeSocket: (() => {
      const socket = new MockSocket();
      created.push(socket);
      return socket as unknown as WASocket;
    }) as typeof import('@whiskeysockets/baileys').makeWASocket,
    scheduleReconnect: (callback, delay) => {
      const retry = { callback, delay, cancelled: false };
      scheduled.push(retry);
      return () => { retry.cancelled = true; };
    },
  };
  const oldEnabled = process.env.WHATSAPP_ENABLED;
  const oldKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.WHATSAPP_ENABLED = 'true';
  process.env.CREDENTIAL_ENCRYPTION_KEY = '42'.repeat(32);
  const flushEvents = async () => new Promise<void>(resolve => setTimeout(resolve, 0));
  const activeRetries = () => scheduled.filter(retry => !retry.cancelled);
  const closeUnexpectedly = async (socket: MockSocket) => {
    socket.emit('connection.update', { connection: 'close' });
    await flushEvents();
  };
  const fireRetry = async (expectedDelay: number) => {
    const retry = activeRetries()[0];
    assert.ok(retry);
    assert.equal(retry.delay, expectedDelay);
    retry.cancelled = true;
    retry.callback();
    await flushEvents();
  };

  try {
    await Promise.all([
      startWhatsAppConnections(pool, dependencies),
      startWhatsAppConnections(pool, dependencies),
    ]);
    assert.equal(created.length, 1);
    await startWhatsAppConnections(pool, dependencies);
    assert.equal(created.length, 1);
    created[0].emit('messages.upsert', {
      messages: [
        { key: { remoteJid: '42@s.whatsapp.net', id: 'duplicate-inbound' }, message: { conversation: 'Hi' } },
        { key: { remoteJid: '42@s.whatsapp.net', id: 'duplicate-inbound' }, message: { conversation: 'Hi' } },
        { key: { remoteJid: '42@s.whatsapp.net', id: 'outgoing-message', fromMe: true }, message: { conversation: 'Fix the login redirect' } },
        { key: { remoteJid: '120363@g.us', id: 'group-message' }, message: { conversation: 'Fix the login redirect' } },
      ],
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual([...pool.inboxKeys], ['42:duplicate-inbound']);

    const row = pool.rows.get('42')!;
    row.credentials = encryptWhatsAppState({ creds: initAuthCreds(), keys: {} });
    const savedCredentials = row.credentials;
    for (let expiration = 0; expiration < 7; expiration++) {
      const expiredSocket: MockSocket = created[created.length - 1];
      row.qr_code = 'expired-qr';
      row.qr_updated_at = new Date(Date.now() - 61_000);
      await startWhatsAppConnections(pool, dependencies);
      await flushEvents();
      assert.equal(expiredSocket.ends, 1);
      assert.equal(row.credentials, savedCredentials);
      assert.equal(activeRetries().length, 0);
      await startWhatsAppConnections(pool, dependencies);
      assert.equal(created.length, expiration + 2);
    }

    await closeUnexpectedly(created[created.length - 1]);
    assert.equal(activeRetries()[0]?.delay, 1000);
    await fireRetry(1000);
    await closeUnexpectedly(created[created.length - 1]);
    assert.equal(activeRetries()[0]?.delay, 2000);
    await fireRetry(2000);
    const connectedSocket = created[created.length - 1];
    connectedSocket.emit('connection.update', { connection: 'open' });
    await flushEvents();
    await closeUnexpectedly(connectedSocket);
    assert.equal(activeRetries()[0]?.delay, 1000);
    await fireRetry(1000);

    const staleSocket = created[created.length - 1];
    row.generation++;
    await startWhatsAppConnections(pool, dependencies);
    const currentSocket = created[created.length - 1];
    assert.notEqual(currentSocket, staleSocket);
    staleSocket.emit('connection.update', { connection: 'close' });
    await flushEvents();
    assert.equal(activeRetries().length, 0);
    assert.equal(created[created.length - 1], currentSocket);

    row.state = 'disconnected';
    row.generation++;
    await startWhatsAppConnections(pool, dependencies);
    assert.equal(currentSocket.ends, 1);
    assert.equal(activeRetries().length, 0);

    row.state = 'linking';
    row.generation++;
    await startWhatsAppConnections(pool, dependencies);
    const retryDelays = [1000, 2000, 4000, 8000, 16000];
    for (const delay of retryDelays) {
      await closeUnexpectedly(created[created.length - 1]);
      assert.equal(activeRetries()[0]?.delay, delay);
      await fireRetry(delay);
    }
    pool.terminalUpdateFailures = 1;
    await closeUnexpectedly(created[created.length - 1]);
    assert.equal(activeRetries().length, 0);
    assert.equal(row.state, 'linking');
    const socketsBeforeTerminalRetry = created.length;
    await startWhatsAppConnections(pool, dependencies);
    assert.equal(row.state, 'disconnected');
    assert.equal(created.length, socketsBeforeTerminalRetry);

    await shutdownWhatsAppConnections();
  } finally {
    if (oldEnabled === undefined) delete process.env.WHATSAPP_ENABLED;
    else process.env.WHATSAPP_ENABLED = oldEnabled;
    if (oldKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = oldKey;
  }
});
