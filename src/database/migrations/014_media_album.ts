import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v14: captions on photos/videos and albums (several photos/videos sent
 * together). Each album item stays its own ChatMessage row, so reactions,
 * replies, stars and forwards keep working per item; the rows share
 * MEDIA_GROUP_ID (the sender's album id, the same on every device) and are
 * ordered by MEDIA_GROUP_INDEX. ChatDetailScreen draws consecutive rows of one
 * album as a single imageGroup bubble.
 *
 * Numbered 14, not 11: `master` already ships 011–013 (Jewel AI), and this
 * branch is merged into it before release. Columns are added only when missing.
 * A phone that ran a build of this branch on its own is already at version 14
 * and would skip 011–013 after the merge: clear that app's data.
 */
const COLUMNS: { name: string; type: string }[] = [
  { name: 'MEDIA_CAPTION', type: 'TEXT' },
  { name: 'MEDIA_GROUP_ID', type: 'TEXT' },
  { name: 'MEDIA_GROUP_INDEX', type: 'INTEGER' },
];

export async function up(db: SQLiteDatabase): Promise<void> {
  const existing = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(ChatMessage);`);
  const have = new Set(existing.map((column) => column.name));
  for (const column of COLUMNS) {
    if (!have.has(column.name)) {
      await db.execAsync(`ALTER TABLE ChatMessage ADD COLUMN ${column.name} ${column.type};`);
    }
  }
  await db.execAsync(
    `CREATE INDEX IF NOT EXISTS idx_chatmessage_media_group ON ChatMessage (CHAT_ROOM_JID, MEDIA_GROUP_ID);`,
  );
}

export const version = 14;
