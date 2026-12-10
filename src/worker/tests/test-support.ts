import type { DbClient, Db, HttpResponse, Pool, QueryResult } from '../runtime/shared.ts';

// Typed fakes for the structural db/http contracts, shared by the tests.
export type Reply = { rows?: object[]; rowCount?: number };
export type Handler = (sql: string, values: unknown[]) => Reply | Promise<Reply>;

export function fakeDb(handler: Handler): Db {
  return {
    async query<R extends object>(sql: string, values: unknown[] = []): Promise<QueryResult<R>> {
      const { rows = [], rowCount = rows.length } = await handler(sql, values);
      // A fake returns fixtures for whatever row type the caller asks for; this is the one narrowing point.
      return { rows: rows as R[], rowCount };
    }
  };
}

export function fakePool(handler: Handler, client: Handler = handler): Pool {
  return {
    ...fakeDb(handler),
    async connect(): Promise<DbClient> { return { ...fakeDb(client), release() {} }; }
  };
}

export const reply = (body: unknown, ok = true, status = ok ? 200 : 400): HttpResponse => ({ ok, status, json: async () => body });
