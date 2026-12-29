import type { SQLiteDatabase } from 'expo-sqlite';
import { aiPreviewText } from '../../utils/aiPreview';

/**
 * v12: data repair only, no schema change. Until now a chat-list preview was
 * the last message's raw text, so a chat whose last message is a Jewel AI
 * answer (`ChatMessage.AI_MODEL` set: posted to a group, or forwarded from
 * an AI chat) showed Markdown such as "### Cities | Mumbai | 21 |". New
 * previews are written as plain text (contactRepository.updateLastMessagePreview);
 * this rewrites the ones already stored. The conversion runs in JS, since
 * SQLite can't parse Markdown.
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  const rows = await db.getAllAsync<{ JID: string; MSG_TEXT: string }>(
    `SELECT c.JID AS JID, m.MSG_TEXT AS MSG_TEXT
       FROM Contact c
       JOIN ChatMessage m ON m._ID = (
         SELECT _ID FROM ChatMessage WHERE CHAT_ROOM_JID = c.JID ORDER BY SEQUENCE DESC LIMIT 1
       )
      WHERE m.AI_MODEL IS NOT NULL AND m.MSG_TEXT IS NOT NULL;`,
  );
  for (const row of rows) {
    await db.runAsync(`UPDATE Contact SET MSG_TEXT = ? WHERE JID = ?;`, [aiPreviewText(row.MSG_TEXT), row.JID]);
  }
}

export const version = 12;
