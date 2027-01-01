import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v15: Contact.GROUP_VERSION, the MUC Light room version our stored
 * GroupMembers roster matches. The server bumps it on every membership (and
 * config) change and lists it per room in the disco#items the app already
 * fetches on connect, so a group's member list is re-downloaded only when its
 * version moved or nothing is stored (chatService.syncGroupRooms). NULL means
 * unknown: the next sync fetches that group once. No backfill needed.
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`ALTER TABLE Contact ADD COLUMN GROUP_VERSION TEXT DEFAULT NULL;`);
}

export const version = 15;
