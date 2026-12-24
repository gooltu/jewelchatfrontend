import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v10: a reaction names its target message by SENDER_MSG_ID *and* the
 * target's CREATOR_JID. SENDER_MSG_ID is the author's own SQLite _ID, so two
 * authors in one room routinely share one (our message 12 and the peer's
 * message 12): keyed by the id alone, a reaction showed on both.
 *
 * The UNIQUE constraint has to include the new column, and SQLite can't alter
 * a constraint, so the table is rebuilt. Existing rows:
 * - get TARGET_CREATOR_JID when exactly one stored message in the room has
 *   that id; ambiguous or orphaned ones are dropped (they can't be placed).
 * - group reactors are normalised from the occupant JID `room/<member>` to
 *   the member's bare JID, the form reactions are stored under from now on
 *   (ours is our own bare JID, so the room's echo of it matches).
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE MessageReaction_v10 (
      _ID INTEGER PRIMARY KEY AUTOINCREMENT,
      CHAT_ROOM_JID TEXT,
      SENDER_MSG_ID TEXT,
      TARGET_CREATOR_JID TEXT,
      IS_GROUP_MSG INTEGER DEFAULT 0,
      REACTOR_JID TEXT,
      REACTOR_NAME TEXT,
      EMOJI TEXT,
      REACTED_TIME INTEGER,
      UNIQUE (CHAT_ROOM_JID, SENDER_MSG_ID, TARGET_CREATOR_JID, REACTOR_JID, EMOJI)
    );

    INSERT OR IGNORE INTO MessageReaction_v10 (
      CHAT_ROOM_JID, SENDER_MSG_ID, TARGET_CREATOR_JID, IS_GROUP_MSG,
      REACTOR_JID, REACTOR_NAME, EMOJI, REACTED_TIME
    )
    SELECT
      r.CHAT_ROOM_JID,
      r.SENDER_MSG_ID,
      (SELECT m.CREATOR_JID FROM ChatMessage m
        WHERE m.CHAT_ROOM_JID = r.CHAT_ROOM_JID AND m.SENDER_MSG_ID = r.SENDER_MSG_ID),
      r.IS_GROUP_MSG,
      CASE WHEN r.IS_GROUP_MSG = 1 AND instr(r.REACTOR_JID, '/') > 0
        THEN substr(r.REACTOR_JID, instr(r.REACTOR_JID, '/') + 1)
        ELSE r.REACTOR_JID END,
      r.REACTOR_NAME,
      r.EMOJI,
      r.REACTED_TIME
    FROM MessageReaction r
    WHERE (SELECT COUNT(*) FROM ChatMessage m
      WHERE m.CHAT_ROOM_JID = r.CHAT_ROOM_JID AND m.SENDER_MSG_ID = r.SENDER_MSG_ID) = 1;

    DROP TABLE MessageReaction;
    ALTER TABLE MessageReaction_v10 RENAME TO MessageReaction;

    CREATE INDEX IF NOT EXISTS idx_reaction_message
      ON MessageReaction (CHAT_ROOM_JID, SENDER_MSG_ID, TARGET_CREATOR_JID);
  `);
}

export const version = 10;
