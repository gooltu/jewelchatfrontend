import { getUnresolvedChatJids, upsertContact } from './contactRepository';
import { WELCOME_CONTACT_JID } from '../utils/contactDisplay';

// The repository's real SQL against an in-memory SQLite.
type Statement = { run: (...params: unknown[]) => unknown; all: (...params: unknown[]) => unknown[] };
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');
const mockDb = new DatabaseSync(':memory:');
jest.mock('./index', () => ({
  getDatabase: async () => ({
    runAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).run(...params),
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params),
  }),
}));

const COLUMNS = `JEWELCHAT_ID INTEGER, JID TEXT UNIQUE, CONTACT_NUMBER INTEGER UNIQUE, CONTACT_NAME TEXT,
  PHONEBOOK_CONTACT_NAME TEXT, IS_GROUP INTEGER, STATUS_MSG TEXT, IS_REGIS INTEGER, IS_GROUP_ADMIN INTEGER,
  IS_INVITED INTEGER, IS_BLOCKED INTEGER, IS_PHONEBOOK_CONTACT INTEGER, LAST_MSG_CREATED_TIME INTEGER,
  MSG_TYPE INTEGER, MSG_TEXT TEXT, SMALL_IMAGE TEXT, IMAGE_PATH TEXT`;

function contact(jid: string, jewelchatId: number | null) {
  return {
    JEWELCHAT_ID: jewelchatId, JID: jid, CONTACT_NUMBER: null, CONTACT_NAME: null,
    PHONEBOOK_CONTACT_NAME: null, IS_GROUP: 0, STATUS_MSG: null, IS_REGIS: 1, IS_GROUP_ADMIN: null,
    IS_INVITED: 0, IS_BLOCKED: 0, IS_PHONEBOOK_CONTACT: 0, LAST_MSG_CREATED_TIME: null, MSG_TYPE: null,
    MSG_TEXT: null, SMALL_IMAGE: null, IMAGE_PATH: null,
  };
}

const jewelchatId = (jid: string) =>
  (mockDb.prepare('SELECT JEWELCHAT_ID FROM Contact WHERE JID = ?;').all(jid)[0] as { JEWELCHAT_ID: number | null })
    .JEWELCHAT_ID;

beforeEach(() => {
  mockDb.exec(`DROP TABLE IF EXISTS Contact; CREATE TABLE Contact (${COLUMNS});`);
});

describe('upsertContact', () => {
  it('records the JewelChat id on an existing bare row (a resolved stranger)', async () => {
    mockDb.prepare('INSERT INTO Contact (JID, LAST_MSG_CREATED_TIME) VALUES (?, 1);').run('31@x');
    await upsertContact(contact('31@x', 31));
    expect(jewelchatId('31@x')).toBe(31);
  });

  it('keeps a known id when a later upsert has none', async () => {
    await upsertContact(contact('31@x', 31));
    await upsertContact(contact('31@x', null));
    expect(jewelchatId('31@x')).toBe(31);
  });
});

describe('getUnresolvedChatJids', () => {
  it('lists 1:1 chats with no id and no name, and nothing else', async () => {
    const insert = mockDb.prepare(
      `INSERT INTO Contact (JID, JEWELCHAT_ID, CONTACT_NAME, PHONEBOOK_CONTACT_NAME, IS_GROUP, LAST_MSG_CREATED_TIME)
       VALUES (?, ?, ?, ?, ?, ?);`,
    );
    insert.run('bare@x', null, null, null, 0, 1);
    insert.run('resolved@x', 7, null, null, 0, 1);
    insert.run('phonebook@x', null, null, 'Bob', 0, 1);
    insert.run('group@x', null, null, null, 1, 1);
    insert.run('no-messages@x', null, null, null, 0, null);
    insert.run(WELCOME_CONTACT_JID, null, null, null, 0, 1);
    expect(await getUnresolvedChatJids()).toEqual(['bare@x']);
  });
});
