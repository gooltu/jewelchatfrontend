import { applyPhonebookChanges, getPhonebookEntries } from './contactRepository';

// Runs the repository's real SQL against an in-memory SQLite, with only the
// columns these queries touch (see contactRepository.test.ts).
type Row = Record<string, unknown>;
type Statement = { run: (...params: unknown[]) => unknown; all: (...params: unknown[]) => Row[] };
const { DatabaseSync } = jest.requireActual<{
  DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => Statement };
}>('node:sqlite');
const mockDb = new DatabaseSync(':memory:');
jest.mock('./index', () => ({
  getDatabase: async () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...params),
    runAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).run(...params),
    withTransactionAsync: async (task: () => Promise<void>) => {
      mockDb.exec('BEGIN');
      try {
        await task();
        mockDb.exec('COMMIT');
      } catch (error) {
        mockDb.exec('ROLLBACK');
        throw error;
      }
    },
  }),
}));

const row = (number: number) =>
  mockDb
    .prepare(
      'SELECT JID, PHONEBOOK_CONTACT_NAME, IS_PHONEBOOK_CONTACT, IS_UNKNOWN_ACCEPTED FROM Contact WHERE CONTACT_NUMBER = ?;',
    )
    .all(number)[0];

beforeEach(() => {
  mockDb.exec('DROP TABLE IF EXISTS Contact;');
  mockDb.exec(`CREATE TABLE Contact (
    _ID INTEGER PRIMARY KEY AUTOINCREMENT, JID TEXT UNIQUE, CONTACT_NUMBER INTEGER UNIQUE,
    PHONEBOOK_CONTACT_NAME TEXT, IS_PHONEBOOK_CONTACT INTEGER DEFAULT 0,
    LAST_MSG_CREATED_TIME INTEGER, IS_UNKNOWN_ACCEPTED INTEGER DEFAULT 0, IS_BLOCKED INTEGER DEFAULT 0
  );`);
  const insert = mockDb.prepare(
    'INSERT INTO Contact (JID, CONTACT_NUMBER, PHONEBOOK_CONTACT_NAME, IS_PHONEBOOK_CONTACT, LAST_MSG_CREATED_TIME) VALUES (?, ?, ?, ?, ?);',
  );
  insert.run(null, 911, 'Only in phonebook', 1, null);
  insert.run('2@jc', 912, 'Resolved, no chat', 1, null);
  insert.run('3@jc', 913, 'Chatting', 1, 1000);
  insert.run('4@jc', 914, null, 0, 2000); // a stranger who messaged us
  insert.run('6@jc', 916, null, 0, 3000); // a blocked stranger
  mockDb.exec("UPDATE Contact SET IS_BLOCKED = 1 WHERE JID = '6@jc';");
});

describe('applyPhonebookChanges', () => {
  it('adds and renames numbers, and turns a stranger with that number into a contact', async () => {
    const effects = await applyPhonebookChanges({
      upserts: [
        { contactNumber: 915, phonebookName: 'New' },
        { contactNumber: 913, phonebookName: 'Renamed' },
        { contactNumber: 914, phonebookName: 'Now saved' },
        { contactNumber: 916, phonebookName: 'Blocked, saved' },
      ],
      removedNumbers: [],
    });
    // Only the stranger now in the phonebook goes (back) on the roster: not a
    // rename, a number with no JewelChat account, or a blocked user.
    expect(effects).toEqual({ removedJids: [], restored: [{ jid: '4@jc', name: 'Now saved' }] });
    expect(row(915)).toMatchObject({ PHONEBOOK_CONTACT_NAME: 'New', IS_PHONEBOOK_CONTACT: 1 });
    expect(row(913)).toMatchObject({ JID: '3@jc', PHONEBOOK_CONTACT_NAME: 'Renamed' });
    expect(row(914)).toMatchObject({ JID: '4@jc', PHONEBOOK_CONTACT_NAME: 'Now saved', IS_PHONEBOOK_CONTACT: 1 });
  });

  it('deletes a phonebook-only row, and keeps a resolved or chatting row as a non-contact', async () => {
    const effects = await applyPhonebookChanges({ upserts: [], removedNumbers: [911, 912, 913, 914] });
    // JewelChat users come off the roster; the stranger (914) was never on it.
    expect(effects).toEqual({ removedJids: ['2@jc', '3@jc'], restored: [] });

    expect(row(911)).toBeUndefined();
    expect(row(912)).toMatchObject({
      JID: '2@jc', PHONEBOOK_CONTACT_NAME: null, IS_PHONEBOOK_CONTACT: 0, IS_UNKNOWN_ACCEPTED: 0,
    });
    // An ongoing chat doesn't suddenly show the unknown-sender prompt.
    expect(row(913)).toMatchObject({
      JID: '3@jc', PHONEBOOK_CONTACT_NAME: null, IS_PHONEBOOK_CONTACT: 0, IS_UNKNOWN_ACCEPTED: 1,
    });
    expect(await getPhonebookEntries()).toEqual([]);
  });
});
