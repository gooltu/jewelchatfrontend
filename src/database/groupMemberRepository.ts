import { getDatabase } from './index';
import type { GroupMember } from '../types/chat';

/** CRUD for GroupMembers. */

export async function getGroupMembers(groupJid: string): Promise<GroupMember[]> {
  const db = await getDatabase();
  return db.getAllAsync<GroupMember>(`SELECT * FROM GroupMembers WHERE GROUP_JID = ?;`, [groupJid]);
}

/** Groups with at least one stored member (chatService.syncGroupRooms refetches the rest). */
export async function getGroupJidsWithMembers(): Promise<Set<string>> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ GROUP_JID: string }>(
    `SELECT DISTINCT GROUP_JID FROM GroupMembers WHERE GROUP_JID IS NOT NULL;`,
  );
  return new Set(rows.map((row) => row.GROUP_JID));
}

export async function getGroupMember(
  groupJid: string,
  memberJid: string,
): Promise<GroupMember | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<GroupMember>(
    `SELECT * FROM GroupMembers WHERE GROUP_JID = ? AND MEMBER_JID = ?;`,
    [groupJid, memberJid],
  );
  return row ?? null;
}

export async function upsertGroupMember(
  groupJid: string,
  memberJid: string,
  affiliation: string | null,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO GroupMembers (GROUP_JID, MEMBER_JID, AFFILIATION) VALUES (?, ?, ?)
     ON CONFLICT (GROUP_JID, MEMBER_JID) DO UPDATE SET AFFILIATION = excluded.AFFILIATION;`,
    [groupJid, memberJid, affiliation],
  );
}

export async function removeGroupMember(groupJid: string, memberJid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM GroupMembers WHERE GROUP_JID = ? AND MEMBER_JID = ?;`, [
    groupJid,
    memberJid,
  ]);
}

/** Replaces a group's full roster (e.g. after fetching XMPP MUC affiliations).
 * Upserts rather than plain-inserts: expo-sqlite's withTransactionAsync isn't
 * exclusive, so stropheEvents' upsertGroupMember for the same affiliations
 * stanza (e.g. the room-created notification during createGroup) can land
 * between the DELETE and the INSERTs, and a plain INSERT then fails the
 * (GROUP_JID, MEMBER_JID) unique constraint — which failed group creation. */
export async function replaceGroupMembers(
  groupJid: string,
  members: { memberJid: string; affiliation: string | null }[],
): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM GroupMembers WHERE GROUP_JID = ?;`, [groupJid]);
    for (const member of members) {
      await db.runAsync(
        `INSERT INTO GroupMembers (GROUP_JID, MEMBER_JID, AFFILIATION) VALUES (?, ?, ?)
         ON CONFLICT (GROUP_JID, MEMBER_JID) DO UPDATE SET AFFILIATION = excluded.AFFILIATION;`,
        [groupJid, member.memberJid, member.affiliation],
      );
    }
  });
}
