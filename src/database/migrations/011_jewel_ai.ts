import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v11: Jewel AI (see CLAUDE.md "Jewel AI").
 *
 * - `AiThread` / `AiMessage`: 1:1 chats with Jewel AI. They live on this
 *   device only; the server never stores prompts or answers. Each thread
 *   belongs to the account that made it (`OWNER_USER_ID`), because sign-out
 *   keeps the SQLite file and the next account must not see them.
 * - `ChatMessage.AI_MODEL`: set on a group message that is a Jewel AI answer
 *   (the `<jewelai/>` child, see chatserver/jewelAi.ts). Null for every other row.
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS AiThread (
      _ID INTEGER PRIMARY KEY AUTOINCREMENT,
      OWNER_USER_ID TEXT NOT NULL,
      TITLE TEXT NOT NULL,
      MODEL_CHOICE TEXT NOT NULL DEFAULT 'auto',
      IS_PINNED INTEGER NOT NULL DEFAULT 0,
      CREATED_TIME INTEGER NOT NULL,
      UPDATED_TIME INTEGER NOT NULL,
      LAST_PREVIEW TEXT
    );
    CREATE INDEX IF NOT EXISTS AiThread_owner_updated ON AiThread (OWNER_USER_ID, UPDATED_TIME);
    CREATE TABLE IF NOT EXISTS AiMessage (
      _ID INTEGER PRIMARY KEY AUTOINCREMENT,
      THREAD_ID INTEGER NOT NULL REFERENCES AiThread (_ID) ON DELETE CASCADE,
      ROLE TEXT NOT NULL,
      TEXT TEXT NOT NULL DEFAULT '',
      MODEL TEXT,
      MODEL_CHOICE TEXT,
      STATUS TEXT NOT NULL DEFAULT 'done',
      ERROR_CODE TEXT,
      CREATED_TIME INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS AiMessage_thread ON AiMessage (THREAD_ID, _ID);
    ALTER TABLE ChatMessage ADD COLUMN AI_MODEL TEXT;
  `);
}

export const version = 11;
