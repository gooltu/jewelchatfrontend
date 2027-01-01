import { getDatabase } from './index';
import type { Contact } from '../types/chat';
import { WELCOME_CONTACT_JID } from '../utils/contactDisplay';

/** CRUD for the Contact table — also the source of the conversation list. */

/**
 * A row is a listed conversation once it has a message, and a group always
 * is: chatService.syncGroupRooms inserts every joined room with no preview,
 * and a fresh login backfills no history, so a quiet group would otherwise
 * never show up. Message-less groups sort after everything with a message.
 */
const LISTED_CONVERSATION = `(LAST_MSG_CREATED_TIME IS NOT NULL OR IS_GROUP = 1)`;
const CONVERSATION_ORDER = `ORDER BY LAST_MSG_CREATED_TIME IS NULL, LAST_MSG_CREATED_TIME DESC`;

/** Chat list — most recent first. Archived conversations drop out automatically. */
export async function getAllContacts(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(
    `SELECT * FROM Contact WHERE ${LISTED_CONVERSATION} AND IS_ARCHIVED = 0 ${CONVERSATION_ORDER};`,
  );
}

/** Archived conversations — backs ArchivedChatsScreen. */
export async function getArchivedContacts(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(
    `SELECT * FROM Contact WHERE ${LISTED_CONVERSATION} AND IS_ARCHIVED = 1 ${CONVERSATION_ORDER};`,
  );
}

/**
 * Called on every incoming 1:1 message (stropheEvents.ts/chatService.ts's
 * persistArchivedMessage) to make sure a Contact row exists before the
 * last-message-preview/unread-count UPDATEs that follow — without one,
 * those silently no-op and the conversation never surfaces in
 * getAllContacts(). A single `ON CONFLICT (JID) DO NOTHING` INSERT, not a
 * read-then-maybe-insert: one SQLite round trip either way (vs. a SELECT
 * first), and — unlike upsertContact's `DO UPDATE` — structurally incapable
 * of ever overwriting a known contact's real CONTACT_NAME/STATUS_MSG/
 * IS_BLOCKED/etc. back to null on a message from someone already known.
 */
export async function insertBareContactIfMissing(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO Contact (
      JEWELCHAT_ID, JID, CONTACT_NUMBER, CONTACT_NAME, PHONEBOOK_CONTACT_NAME,
      IS_GROUP, STATUS_MSG, IS_REGIS, IS_GROUP_ADMIN, IS_INVITED, IS_BLOCKED,
      IS_PHONEBOOK_CONTACT, LAST_MSG_CREATED_TIME, MSG_TYPE, MSG_TEXT,
      SMALL_IMAGE, IMAGE_PATH
    ) VALUES (NULL, ?, NULL, NULL, NULL, 0, NULL, 0, NULL, 0, 0, 0, NULL, NULL, NULL, NULL, NULL)
    ON CONFLICT (JID) DO NOTHING;`,
    [jid],
  );
}

/**
 * 1:1 chats whose sender was never resolved: a row with messages but no
 * JEWELCHAT_ID and no name (the bare row a first message inserts). Normally
 * resolved as the message is stored; these are the ones that failed then
 * (offline, server error), for chatService to retry on the next connect.
 */
export async function getUnresolvedChatJids(): Promise<string[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ JID: string }>(
    `SELECT JID FROM Contact
      WHERE JID IS NOT NULL AND IFNULL(IS_GROUP, 0) = 0 AND JEWELCHAT_ID IS NULL
        AND CONTACT_NAME IS NULL AND PHONEBOOK_CONTACT_NAME IS NULL
        AND LAST_MSG_CREATED_TIME IS NOT NULL AND JID != ?;`,
    [WELCOME_CONTACT_JID],
  );
  return rows.map((row) => row.JID);
}

/**
 * Contacts eligible for the contact pickers (new chat, new group, add group
 * member): a mirror of the phonebook. No strangers, no groups, no blocked
 * contacts, and never the Team Jewel Chat
 * welcome contact, which isn't a person you can chat with or add to a group.
 */
export async function getAllContactsForPicker(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(
    // Phonebook entries only: a stranger who messaged us has a Contact row
    // too (chat list, unknown-sender prompt) but isn't one of our contacts.
    `SELECT * FROM Contact
      WHERE IS_GROUP = 0 AND IS_BLOCKED = 0 AND IS_PHONEBOOK_CONTACT = 1
        AND (JID IS NULL OR JID != ?);`,
    [WELCOME_CONTACT_JID],
  );
}

/** All group `Contact` rows — used to reconcile against the server's `disco#items` room list. */
export async function getGroupContacts(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(`SELECT * FROM Contact WHERE IS_GROUP = 1;`);
}

/**
 * Phonebook contacts whose JewelChat identity has already been resolved
 * (JID set) — the one-time catch-up set for chatService.backfillRosterSubscriptions,
 * covering contacts resolved before roster/presence-subscription support existed.
 */
export async function getResolvedPhonebookContacts(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(
    `SELECT * FROM Contact WHERE JID IS NOT NULL AND IS_PHONEBOOK_CONTACT = 1;`,
  );
}

export async function getContactByJid(jid: string): Promise<Contact | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<Contact>(`SELECT * FROM Contact WHERE JID = ?;`, [jid]);
  return row ?? null;
}

export async function getContactById(id: number): Promise<Contact | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<Contact>(`SELECT * FROM Contact WHERE _ID = ?;`, [id]);
  return row ?? null;
}

/** Read-only phonebook cross-reference — see services/identityService.ts. */
export async function getContactByNumber(contactNumber: number): Promise<Contact | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<Contact>(`SELECT * FROM Contact WHERE CONTACT_NUMBER = ?;`, [
    contactNumber,
  ]);
  return row ?? null;
}

/**
 * Insert a new contact, or update the mutable fields if the JID already exists.
 * JEWELCHAT_ID is set when given and kept when not: resolveUnknownSender's
 * upsert onto a bare row is what marks it resolved (resolveSenderIfBare and
 * getUnresolvedChatJids skip rows that have one).
 */
export async function upsertContact(
  contact: Omit<
    Contact,
    | '_ID'
    | 'UNREAD_COUNT'
    | 'IS_ARCHIVED'
    | 'IS_PINNED'
    | 'PINNED_TIME'
    | 'IS_UNKNOWN_ACCEPTED'
    | 'IS_GROUP_LEFT'
    | 'GROUP_VERSION'
  >,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO Contact (
      JEWELCHAT_ID, JID, CONTACT_NUMBER, CONTACT_NAME, PHONEBOOK_CONTACT_NAME,
      IS_GROUP, STATUS_MSG, IS_REGIS, IS_GROUP_ADMIN, IS_INVITED, IS_BLOCKED,
      IS_PHONEBOOK_CONTACT, LAST_MSG_CREATED_TIME, MSG_TYPE, MSG_TEXT,
      SMALL_IMAGE, IMAGE_PATH
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (JID) DO UPDATE SET
      JEWELCHAT_ID = COALESCE(excluded.JEWELCHAT_ID, Contact.JEWELCHAT_ID),
      CONTACT_NAME = excluded.CONTACT_NAME,
      PHONEBOOK_CONTACT_NAME = excluded.PHONEBOOK_CONTACT_NAME,
      STATUS_MSG = excluded.STATUS_MSG,
      IS_REGIS = excluded.IS_REGIS,
      IS_GROUP_ADMIN = excluded.IS_GROUP_ADMIN,
      IS_INVITED = excluded.IS_INVITED,
      IS_BLOCKED = excluded.IS_BLOCKED,
      IS_PHONEBOOK_CONTACT = excluded.IS_PHONEBOOK_CONTACT,
      SMALL_IMAGE = excluded.SMALL_IMAGE,
      IMAGE_PATH = excluded.IMAGE_PATH;`,
    [
      contact.JEWELCHAT_ID,
      contact.JID,
      contact.CONTACT_NUMBER,
      contact.CONTACT_NAME,
      contact.PHONEBOOK_CONTACT_NAME,
      contact.IS_GROUP,
      contact.STATUS_MSG,
      contact.IS_REGIS,
      contact.IS_GROUP_ADMIN,
      contact.IS_INVITED,
      contact.IS_BLOCKED,
      contact.IS_PHONEBOOK_CONTACT,
      contact.LAST_MSG_CREATED_TIME,
      contact.MSG_TYPE,
      contact.MSG_TEXT,
      contact.SMALL_IMAGE,
      contact.IMAGE_PATH,
    ],
  );
}

/** One phonebook number as the sync compares it: see getPhonebookEntries. */
export interface PhonebookEntry {
  contactNumber: number;
  phonebookName: string;
}

/**
 * What a phonebook change means for the XMPP roster, for
 * chatService.queueRosterChanges: JewelChat users no longer in the phonebook
 * (remove from the roster, so they stop seeing our presence), and ones back in
 * it (add and subscribe again).
 */
export interface PhonebookRosterEffects {
  removedJids: string[];
  restored: { jid: string; name: string }[];
}

/** Every number currently marked as in the phonebook, with its stored name. */
export async function getPhonebookEntries(): Promise<PhonebookEntry[]> {
  const db = await getDatabase();
  return db.getAllAsync<PhonebookEntry>(
    `SELECT CONTACT_NUMBER AS contactNumber, PHONEBOOK_CONTACT_NAME AS phonebookName
      FROM Contact WHERE IS_PHONEBOOK_CONTACT = 1 AND CONTACT_NUMBER IS NOT NULL;`,
  );
}

/**
 * Applies one phonebook sync's differences in a single transaction (one
 * commit, not one per contact). `upserts` add or rename numbers; they only
 * touch PHONEBOOK_CONTACT_NAME/IS_PHONEBOOK_CONTACT, so a sync never clobbers
 * JEWELCHAT_ID/JID/IS_REGIS resolved by contactSyncService.resolveContactOnTap,
 * and a stranger's row that already has this number becomes a phonebook
 * contact in place. `removedNumbers` are no longer in the phone's
 * address book:
 * - a row that is only a phonebook entry (no JID, no messages) is deleted;
 * - any other row (resolved identity, or a conversation) is kept but stops
 *   being a phonebook contact: it leaves the pickers, and its title falls back
 *   to its own name or the number. A conversation is marked as answered
 *   (IS_UNKNOWN_ACCEPTED), so an ongoing chat doesn't suddenly show the
 *   unknown-sender prompt.
 */
export async function applyPhonebookChanges(changes: {
  upserts: PhonebookEntry[];
  removedNumbers: number[];
}): Promise<PhonebookRosterEffects> {
  const effects: PhonebookRosterEffects = { removedJids: [], restored: [] };
  if (changes.upserts.length === 0 && changes.removedNumbers.length === 0) return effects;
  const db = await getDatabase();
  const resolvedRow = async (contactNumber: number) =>
    (
      await db.getAllAsync<{
        JID: string | null;
        IS_PHONEBOOK_CONTACT: number | null;
        IS_BLOCKED: number | null;
      }>('SELECT JID, IS_PHONEBOOK_CONTACT, IS_BLOCKED FROM Contact WHERE CONTACT_NUMBER = ?;', [
        contactNumber,
      ])
    )[0];
  await db.withTransactionAsync(async () => {
    for (const entry of changes.upserts) {
      const before = await resolvedRow(entry.contactNumber);
      await db.runAsync(
        `INSERT INTO Contact (CONTACT_NUMBER, PHONEBOOK_CONTACT_NAME, IS_PHONEBOOK_CONTACT)
        VALUES (?, ?, 1)
        ON CONFLICT (CONTACT_NUMBER) DO UPDATE SET
          PHONEBOOK_CONTACT_NAME = excluded.PHONEBOOK_CONTACT_NAME,
          IS_PHONEBOOK_CONTACT = 1;`,
        [entry.contactNumber, entry.phonebookName],
      );
      // A JewelChat user becoming a phonebook contact again (deleted and
      // re-added, or a stranger saved to the phonebook) shares presence again.
      if (before?.JID && before.IS_PHONEBOOK_CONTACT !== 1 && before.IS_BLOCKED !== 1) {
        effects.restored.push({ jid: before.JID, name: entry.phonebookName });
      }
    }
    for (const contactNumber of changes.removedNumbers) {
      const before = await resolvedRow(contactNumber);
      await db.runAsync(
        `DELETE FROM Contact WHERE CONTACT_NUMBER = ? AND IS_PHONEBOOK_CONTACT = 1
          AND JID IS NULL AND LAST_MSG_CREATED_TIME IS NULL;`,
        [contactNumber],
      );
      await db.runAsync(
        `UPDATE Contact SET
          IS_PHONEBOOK_CONTACT = 0,
          PHONEBOOK_CONTACT_NAME = NULL,
          IS_UNKNOWN_ACCEPTED = CASE WHEN LAST_MSG_CREATED_TIME IS NOT NULL THEN 1 ELSE IS_UNKNOWN_ACCEPTED END
        WHERE CONTACT_NUMBER = ? AND IS_PHONEBOOK_CONTACT = 1;`,
        [contactNumber],
      );
      // Only a row with a JID can be on the roster (rows without one are deleted above).
      if (before?.JID && before.IS_PHONEBOOK_CONTACT === 1) effects.removedJids.push(before.JID);
    }
  });
  return effects;
}

/**
 * Merges a resolved JewelChat identity into the contact row for this phone
 * number. Keyed on CONTACT_NUMBER (not JID, unlike upsertContact) because at
 * this point the row is a phonebook-only contact that has no JID yet —
 * upsertContact's `ON CONFLICT (JID)` would insert a brand-new row instead
 * of updating this one, colliding with it on the CONTACT_NUMBER unique
 * constraint.
 */
export async function attachJewelchatIdentity(entry: {
  contactNumber: number;
  jewelchatId: number;
  jid: string;
  statusMsg: string | null;
}): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO Contact (CONTACT_NUMBER, JEWELCHAT_ID, JID, STATUS_MSG, IS_REGIS)
    VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (CONTACT_NUMBER) DO UPDATE SET
      JEWELCHAT_ID = excluded.JEWELCHAT_ID,
      JID = excluded.JID,
      STATUS_MSG = excluded.STATUS_MSG,
      IS_REGIS = 1;`,
    [entry.contactNumber, entry.jewelchatId, entry.jid, entry.statusMsg],
  );
}

/**
 * The reverse merge direction from attachJewelchatIdentity: here the JID row
 * already exists (chatService.resolveUnknownSender just resolved a message
 * sender's identity) and a *separate*, pre-existing phonebook-only row (no
 * JID yet) might already own this phone number — CONTACT_NUMBER and JID are
 * independent UNIQUE constraints on the same table, so a plain upsertContact
 * can't fold one into the other. Deletes the redundant phonebook-only row
 * and copies its PHONEBOOK_CONTACT_NAME onto the JID row, preserving the JID
 * row's own _ID/UNREAD_COUNT/LAST_MSG_CREATED_TIME (the conversation's
 * already-accumulated chat-list metadata). No-op if no such row exists.
 */
export async function mergePhonebookContactIntoJid(jid: string, phone: number): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const phonebookRow = await db.getFirstAsync<Contact>(
      `SELECT * FROM Contact WHERE CONTACT_NUMBER = ? AND JID IS NULL;`,
      [phone],
    );
    if (!phonebookRow) return;
    // Delete before update — a brief moment where neither row holds this
    // CONTACT_NUMBER, never two at once, since the column has a UNIQUE
    // constraint.
    await db.runAsync(`DELETE FROM Contact WHERE _ID = ?;`, [phonebookRow._ID]);
    await db.runAsync(
      `UPDATE Contact SET CONTACT_NUMBER = ?, PHONEBOOK_CONTACT_NAME = ?, IS_PHONEBOOK_CONTACT = 1 WHERE JID = ?;`,
      [phone, phonebookRow.PHONEBOOK_CONTACT_NAME, jid],
    );
  });
}

/** Updates the chat-list preview fields after a new message is sent/received. */
export async function updateLastMessagePreview(
  jid: string,
  args: { msgText: string | null; msgType: number | null; createdTime: number },
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE Contact SET MSG_TEXT = ?, MSG_TYPE = ?, LAST_MSG_CREATED_TIME = ? WHERE JID = ?;`,
    [args.msgText, args.msgType, args.createdTime, jid],
  );
}

/**
 * Flags a group as one we're no longer in (it stays listed, read-only) and
 * drops the admin mirror. Only acts once: returns false if the row was
 * already flagged or doesn't exist, so the live notification and the leave
 * IQ's own success path can both call it without writing two system lines.
 */
export async function markGroupLeft(jid: string): Promise<boolean> {
  const db = await getDatabase();
  const result = await db.runAsync(
    `UPDATE Contact SET IS_GROUP_LEFT = 1, IS_GROUP_ADMIN = 0
     WHERE JID = ? AND IS_GROUP = 1 AND IFNULL(IS_GROUP_LEFT, 0) = 0;`,
    [jid],
  );
  return result.changes > 0;
}

/** We're in this group again (re-added): the composer comes back. */
export async function clearGroupLeft(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_GROUP_LEFT = 0 WHERE JID = ?;`, [jid]);
}

/** Renames a group room locally — driven by a live `#configuration` notification or a `disco#items` reconcile. */
export async function updateGroupName(jid: string, name: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET CONTACT_NAME = ? WHERE JID = ?;`, [name, jid]);
}

/**
 * Reflects the signed-in user's own `GroupMembers.AFFILIATION` for this room
 * onto `Contact.IS_GROUP_ADMIN` — the authoritative permission check stays
 * `AFFILIATION === 'owner'`; this column just mirrors it for anything that
 * reads the Contact row directly (e.g. inspecting the table, list rendering).
 */
export async function updateGroupAdminFlag(jid: string, isAdmin: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_GROUP_ADMIN = ? WHERE JID = ?;`, [isAdmin ? 1 : 0, jid]);
}

export async function incrementUnreadCount(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET UNREAD_COUNT = UNREAD_COUNT + 1 WHERE JID = ?;`, [jid]);
}

export async function resetUnreadCount(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET UNREAD_COUNT = 0 WHERE JID = ?;`, [jid]);
}

export async function setBlocked(jid: string, isBlocked: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_BLOCKED = ? WHERE JID = ?;`, [isBlocked ? 1 : 0, jid]);
}

/** Every blocked 1:1 contact, by display name, for Settings › Blocked contacts. */
export async function getBlockedContacts(): Promise<Contact[]> {
  const db = await getDatabase();
  return db.getAllAsync<Contact>(
    `SELECT * FROM Contact WHERE IS_BLOCKED = 1 AND JID IS NOT NULL AND IFNULL(IS_GROUP, 0) = 0
     ORDER BY COALESCE(CONTACT_NAME, PHONEBOOK_CONTACT_NAME, CAST(CONTACT_NUMBER AS TEXT), JID) COLLATE NOCASE;`,
  );
}

/** True if this JID's Contact row is blocked — checked before storing any incoming 1:1 stanza. */
export async function isBlockedJid(jid: string): Promise<boolean> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ IS_BLOCKED: number }>(
    `SELECT IS_BLOCKED FROM Contact WHERE JID = ?;`,
    [jid],
  );
  return row?.IS_BLOCKED === 1;
}

/** Records the user's "Continue" (or "Add to contacts") answer on the unknown-sender prompt. */
export async function setUnknownAccepted(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_UNKNOWN_ACCEPTED = 1 WHERE JID = ?;`, [jid]);
}

/**
 * Stores a resolved sender's phone number on their JID row, but only if that
 * row has none yet and no other row already holds the number. CONTACT_NUMBER
 * is UNIQUE, so a plain UPDATE could fail. A phonebook-only row that holds
 * the number should be folded in with mergePhonebookContactIntoJid first.
 */
export async function setContactNumberIfUnset(jid: string, phone: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE Contact SET CONTACT_NUMBER = ?
    WHERE JID = ? AND CONTACT_NUMBER IS NULL
      AND NOT EXISTS (SELECT 1 FROM Contact WHERE CONTACT_NUMBER = ?);`,
    [phone, jid, phone],
  );
}

export async function setArchived(jid: string, archived: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_ARCHIVED = ? WHERE JID = ?;`, [archived ? 1 : 0, jid]);
}

export async function setPinned(jid: string, pinned: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET IS_PINNED = ?, PINNED_TIME = ? WHERE JID = ?;`, [
    pinned ? 1 : 0,
    pinned ? Date.now() : null,
    jid,
  ]);
}

export async function deleteContact(jid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM Contact WHERE JID = ?;`, [jid]);
}

/**
 * Records the MUC Light room version our stored roster now matches (null:
 * unknown, so the next group sync refetches it). See migration 015.
 */
export async function setGroupVersion(groupJid: string, version: string | null): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE Contact SET GROUP_VERSION = ? WHERE JID = ? AND IS_GROUP = 1;`, [
    version,
    groupJid,
  ]);
}

/**
 * A live membership/config change moves the room from `prevVersion` to
 * `version`. Applied only when our stored version is `prevVersion`, i.e. the
 * roster we hold is exactly the one the change was made to. Returns whether
 * it moved; false means our roster may be stale.
 */
export async function advanceGroupVersion(
  groupJid: string,
  prevVersion: string,
  version: string,
): Promise<boolean> {
  const db = await getDatabase();
  const result = await db.runAsync(
    `UPDATE Contact SET GROUP_VERSION = ? WHERE JID = ? AND IS_GROUP = 1 AND GROUP_VERSION = ?;`,
    [version, groupJid, prevVersion],
  );
  return result.changes > 0;
}
