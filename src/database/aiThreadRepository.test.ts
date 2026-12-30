import { up } from './migrations/011_jewel_ai';
import { up as up013 } from './migrations/013_ai_documents';
import * as repo from './aiThreadRepository';

// Runs migration 011 and the repository's real SQL against an in-memory
// SQLite (foreign keys on, as database/index.ts sets them).
// The project has no @types/node, so type the bit of node:sqlite used here.
type Statement = {
  run: (...params: unknown[]) => { lastInsertRowid: number | bigint; changes: number };
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
};
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');
const mockDb = new DatabaseSync(':memory:');
const mockApi = {
  execAsync: async (sql: string) => mockDb.exec(sql),
  runAsync: async (sql: string, params: unknown[] = []) => {
    const r = mockDb.prepare(sql).run(...params);
    return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes };
  },
  getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).get(...params) ?? null,
};
jest.mock('./index', () => ({ getDatabase: async () => mockApi }));

beforeAll(async () => {
  mockDb.exec('PRAGMA foreign_keys = ON; CREATE TABLE ChatMessage (_ID INTEGER PRIMARY KEY, MSG_TEXT TEXT);');
  await up(mockApi as never);
  await up013(mockApi as never);
});

beforeEach(() => mockDb.exec('DELETE FROM AiMessage; DELETE FROM AiThread;'));

describe('migration 011', () => {
  it('adds AI_MODEL to ChatMessage', () => {
    const cols = mockDb.prepare('PRAGMA table_info(ChatMessage);').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain('AI_MODEL');
  });
});

describe('migration 013', () => {
  it('adds DOCUMENT to AiMessage and AI_DOCUMENT to ChatMessage', () => {
    const ai = mockDb.prepare('PRAGMA table_info(AiMessage);').all() as { name: string }[];
    const chat = mockDb.prepare('PRAGMA table_info(ChatMessage);').all() as { name: string }[];
    expect(ai.map((c) => c.name)).toContain('DOCUMENT');
    expect(chat.map((c) => c.name)).toContain('AI_DOCUMENT');
  });
});

describe('aiThreadRepository', () => {
  it('stores an answer\'s document and previews the thread with its title', async () => {
    const t = await repo.createThread({ ownerUserId: '7', title: 'T', modelChoice: 'auto', now: 100 });
    const answer = await repo.insertMessage({ threadId: t._ID, role: 'assistant', text: '', model: null, modelChoice: 'auto', status: 'streaming', now: 110 });
    const doc = JSON.stringify({ title: 'Six cities', status: 'done' });
    await repo.finishMessage({ messageId: answer._ID, threadId: t._ID, text: 'Here it is.', model: 'llama', status: 'done', errorCode: null, document: doc });
    const [row] = await repo.getThreadMessages(t._ID);
    expect(row.DOCUMENT).toBe(doc);
    expect((await repo.getThread('7', t._ID))?.LAST_PREVIEW).toBe('📄 Six cities');
  });

  it('scopes threads to their account, pinned first then newest', async () => {
    const a = await repo.createThread({ ownerUserId: '7', title: 'Old', modelChoice: 'auto', now: 100 });
    const b = await repo.createThread({ ownerUserId: '7', title: 'New', modelChoice: 'llama', now: 200 });
    await repo.createThread({ ownerUserId: '8', title: 'Someone else', modelChoice: 'auto', now: 300 });
    expect((await repo.listThreads('7')).map((t) => t.TITLE)).toEqual(['New', 'Old']);

    await repo.setThreadPinned('7', a._ID, true);
    expect((await repo.listThreads('7')).map((t) => t.TITLE)).toEqual(['Old', 'New']);

    expect(await repo.getThread('8', b._ID)).toBeNull();
    await repo.renameThread('8', b._ID, 'Hijack');
    expect((await repo.getThread('7', b._ID))?.TITLE).toBe('New');
  });

  it('stores messages oldest first and keeps the preview and time current', async () => {
    const t = await repo.createThread({ ownerUserId: '7', title: 'T', modelChoice: 'auto', now: 100 });
    await repo.insertMessage({ threadId: t._ID, role: 'user', text: 'Hi', model: null, modelChoice: 'auto', status: 'done', now: 150 });
    const answer = await repo.insertMessage({ threadId: t._ID, role: 'assistant', text: '', model: null, modelChoice: 'auto', status: 'streaming', now: 160 });
    await repo.finishMessage({ messageId: answer._ID, threadId: t._ID, text: 'Hello   there', model: 'llama', status: 'done', errorCode: null });

    const rows = await repo.getThreadMessages(t._ID);
    expect(rows.map((r) => [r.ROLE, r.TEXT, r.STATUS, r.MODEL])).toEqual([
      ['user', 'Hi', 'done', null],
      ['assistant', 'Hello   there', 'done', 'llama'],
    ]);
    const thread = await repo.getThread('7', t._ID);
    expect(thread?.UPDATED_TIME).toBe(160);
    expect(thread?.LAST_PREVIEW).toBe('Hello there');
  });

  it('marks answers cut off by an app kill as cancelled', async () => {
    const t = await repo.createThread({ ownerUserId: '7', title: 'T', modelChoice: 'auto', now: 100 });
    await repo.insertMessage({ threadId: t._ID, role: 'assistant', text: 'Hal', model: null, modelChoice: 'auto', status: 'streaming', now: 110 });
    await repo.settleInterruptedAnswers();
    const [row] = await repo.getThreadMessages(t._ID);
    expect([row.STATUS, row.ERROR_CODE]).toEqual(['cancelled', 'interrupted']);
  });

  it('deleting a thread deletes its messages', async () => {
    const t = await repo.createThread({ ownerUserId: '7', title: 'T', modelChoice: 'auto', now: 100 });
    await repo.insertMessage({ threadId: t._ID, role: 'user', text: 'Hi', model: null, modelChoice: 'auto', status: 'done', now: 110 });
    await repo.deleteThread('7', t._ID);
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM AiMessage;').get()).toEqual({ n: 0 });
  });
});
