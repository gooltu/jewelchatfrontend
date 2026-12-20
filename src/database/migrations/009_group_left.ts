import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v9: a group you are no longer in (left, removed, or the room was deleted)
 * stays in the chat list as a read-only conversation instead of its row being
 * deleted — see chatserver/groupLeave.ts. Default 0, no backfill: rooms
 * already gone were deleted before this shipped.
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`ALTER TABLE Contact ADD COLUMN IS_GROUP_LEFT INTEGER DEFAULT 0;`);
}

export const version = 9;
