import { getAllContacts, getArchivedContacts } from './contactRepository';

// Runs the repository's real SQL against an in-memory SQLite, with only the
// columns these queries touch.
// The project has no @types/node, so type the one bit of node:sqlite used here.
type Statement = { run: (...params: unknown[]) => unknown; all: () => { JID: string | null }[] };
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');
const mockDb = new DatabaseSync(':memory:');
jest.mock('./index', () => ({
  getDatabase: async () => ({
    getAllAsync: async (sql: string) => mockDb.prepare(sql).all(),
  }),
}));

beforeAll(() => {
  mockDb.exec(`CREATE TABLE Contact (
    JID TEXT PRIMARY KEY, IS_GROUP INTEGER, IS_ARCHIVED INTEGER, LAST_MSG_CREATED_TIME INTEGER
  );`);
  const insert = mockDb.prepare(
    'INSERT INTO Contact (JID, IS_GROUP, IS_ARCHIVED, LAST_MSG_CREATED_TIME) VALUES (?, ?, ?, ?);',
  );
  insert.run('quiet-group', 1, 0, null);
  insert.run('old-chat', 0, 0, 1000);
  insert.run('busy-group', 1, 0, 3000);
  insert.run('new-chat', 0, 0, 2000);
  insert.run('phonebook-only', 0, 0, null);
  insert.run('archived-quiet-group', 1, 1, null);
  insert.run('archived-chat', 0, 1, 500);
});

const jids = (rows: { JID: string | null }[]) => rows.map((row) => row.JID);

describe('getAllContacts', () => {
  it('lists a group with no messages after every dated conversation, and hides a 1:1 with none', async () => {
    expect(jids(await getAllContacts())).toEqual(['busy-group', 'new-chat', 'old-chat', 'quiet-group']);
  });
});

describe('getArchivedContacts', () => {
  it('keeps an archived group with no messages reachable', async () => {
    expect(jids(await getArchivedContacts())).toEqual(['archived-chat', 'archived-quiet-group']);
  });
});
