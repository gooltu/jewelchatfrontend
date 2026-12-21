import { getAllContacts, getAllContactsForPicker, getArchivedContacts } from './contactRepository';
import { WELCOME_CONTACT_JID } from '../utils/contactDisplay';

// Runs the repository's real SQL against an in-memory SQLite, with only the
// columns these queries touch.
// The project has no @types/node, so type the one bit of node:sqlite used here.
type Statement = {
  run: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => { JID: string | null }[];
};
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');
const mockDb = new DatabaseSync(':memory:');
jest.mock('./index', () => ({
  getDatabase: async () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params),
  }),
}));

beforeAll(() => {
  mockDb.exec(`CREATE TABLE Contact (
    JID TEXT PRIMARY KEY, IS_GROUP INTEGER, IS_ARCHIVED INTEGER, LAST_MSG_CREATED_TIME INTEGER,
    IS_BLOCKED INTEGER DEFAULT 0, IS_PHONEBOOK_CONTACT INTEGER DEFAULT 1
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

describe('getAllContactsForPicker', () => {
  beforeAll(() => {
    // Rows only this block needs; the welcome contact has no messages here,
    // so getAllContacts above stays unaffected.
    const insert = mockDb.prepare(
      'INSERT INTO Contact (JID, IS_GROUP, IS_ARCHIVED, LAST_MSG_CREATED_TIME, IS_BLOCKED) VALUES (?, 0, 0, NULL, ?);',
    );
    insert.run(WELCOME_CONTACT_JID, 0);
    insert.run('blocked-person', 1);
    insert.run(null, 0);
    // Someone who messaged us but isn't in the phonebook.
    mockDb
      .prepare('INSERT INTO Contact (JID, IS_GROUP, IS_ARCHIVED, LAST_MSG_CREATED_TIME, IS_PHONEBOOK_CONTACT) VALUES (?, 0, 0, NULL, 0);')
      .run('stranger-chat');
  });

  it('offers phonebook people only: no groups, strangers or blocked contacts, never Team Jewel Chat', async () => {
    const offered = jids(await getAllContactsForPicker());
    expect(offered).not.toContain(WELCOME_CONTACT_JID);
    expect(offered).not.toContain('blocked-person');
    expect(offered).not.toContain('busy-group');
    // Mirrors the phonebook: a stranger's chat stays in the chat list only.
    expect(offered).not.toContain('stranger-chat');
    // A phonebook contact not yet resolved to a JID is still offered.
    expect(offered).toContain(null);
    expect(offered).toEqual(expect.arrayContaining(['old-chat', 'new-chat', 'phonebook-only']));
  });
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
