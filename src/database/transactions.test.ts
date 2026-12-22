// getDatabase() queues transactions: expo-sqlite's withTransactionAsync is a
// plain BEGIN … COMMIT on one shared connection, and two at once used to fail
// with "cannot start a transaction within a transaction" (15 new senders at
// once left 14 of them "Unknown User"). This fakes expo-sqlite the same way:
// real BEGIN/COMMIT/ROLLBACK on an in-memory SQLite, with async gaps between
// statements so the calls interleave as they do on a device.

import { getDatabase } from './index';

type Statement = { run: (...params: unknown[]) => unknown; all: (...params: unknown[]) => unknown[] };
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');

const mockSqlite = new DatabaseSync(':memory:');
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => ({
    execAsync: async (sql: string) => {
      await tick();
      mockSqlite.exec(sql);
    },
    runAsync: async (sql: string, params: unknown[] = []) => {
      await tick();
      return mockSqlite.prepare(sql).run(...params);
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      await tick();
      return mockSqlite.prepare(sql).all(...params)[0] ?? null;
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      await tick();
      return mockSqlite.prepare(sql).all(...params);
    },
    // Same shape as expo-sqlite's own: BEGIN, the task, COMMIT or ROLLBACK.
    withTransactionAsync: async (task: () => Promise<void>) => {
      await tick();
      mockSqlite.exec('BEGIN');
      try {
        await task();
        await tick();
        mockSqlite.exec('COMMIT');
      } catch (error) {
        mockSqlite.exec('ROLLBACK');
        throw error;
      }
    },
  }),
}));
jest.mock('./migrations', () => ({ migrations: [] }));


beforeAll(() => {
  mockSqlite.exec('CREATE TABLE T (N INTEGER);');
});

it('runs overlapping transactions one after another, so every one commits', async () => {
  const db = await getDatabase();
  const writes = Array.from({ length: 15 }, (_, n) =>
    db.withTransactionAsync(async () => {
      await db.runAsync('INSERT INTO T (N) VALUES (?);', [n]);
      await db.runAsync('UPDATE T SET N = N WHERE N = ?;', [n]);
    }),
  );
  await expect(Promise.all(writes)).resolves.toBeDefined();
  const rows = await db.getAllAsync<{ N: number }>('SELECT N FROM T ORDER BY N;');
  expect(rows.map((row) => row.N)).toEqual(Array.from({ length: 15 }, (_, n) => n));
});

it('a failed transaction rolls back alone and the next one still runs', async () => {
  const db = await getDatabase();
  const failing = db.withTransactionAsync(async () => {
    await db.runAsync('INSERT INTO T (N) VALUES (100);');
    throw new Error('boom');
  });
  const next = db.withTransactionAsync(async () => {
    await db.runAsync('INSERT INTO T (N) VALUES (101);');
  });
  await expect(failing).rejects.toThrow('boom');
  await expect(next).resolves.toBeUndefined();
  const rows = await db.getAllAsync<{ N: number }>('SELECT N FROM T WHERE N >= 100;');
  expect(rows.map((row) => row.N)).toEqual([101]);
});
