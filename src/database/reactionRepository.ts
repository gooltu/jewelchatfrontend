import { getDatabase } from './index';
import type { MessageReaction, ReactionGroup } from '../types/chat';

/**
 * CRUD for MessageReaction. A reactor's emoji set on a message is always
 * replaced wholesale (delete-then-insert), matching how XEP-0444 reaction
 * stanzas send a full replacement set per update, not a diff.
 *
 * A target message is (CHAT_ROOM_JID, SENDER_MSG_ID, TARGET_CREATOR_JID):
 * SENDER_MSG_ID alone is only unique per author (migration 010).
 * TARGET_CREATOR_JID is the target's CREATOR_JID as this device stored it.
 * Reactors are bare JIDs, ours included, in groups too.
 */

export interface ReactionTarget {
  chatRoomJid: string;
  senderMsgId: string;
  targetCreatorJid: string;
}

/**
 * Replaces `reactorJid`'s prior reactions on the target with `emojis`. Pass
 * an empty array to clear all of a reactor's reactions on a message.
 */
export async function replaceReactorReactions(
  args: ReactionTarget & {
    isGroupMsg: boolean;
    reactorJid: string;
    reactorName: string | null;
    emojis: string[];
    reactedTime: number;
  },
): Promise<void> {
  const db = await getDatabase();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `DELETE FROM MessageReaction
       WHERE CHAT_ROOM_JID = ? AND SENDER_MSG_ID = ? AND TARGET_CREATOR_JID = ? AND REACTOR_JID = ?;`,
      [args.chatRoomJid, args.senderMsgId, args.targetCreatorJid, args.reactorJid],
    );

    for (const emoji of args.emojis) {
      await db.runAsync(
        `INSERT OR IGNORE INTO MessageReaction (
          CHAT_ROOM_JID, SENDER_MSG_ID, TARGET_CREATOR_JID, IS_GROUP_MSG, REACTOR_JID,
          REACTOR_NAME, EMOJI, REACTED_TIME
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          args.chatRoomJid,
          args.senderMsgId,
          args.targetCreatorJid,
          args.isGroupMsg ? 1 : 0,
          args.reactorJid,
          args.reactorName,
          emoji,
          args.reactedTime,
        ],
      );
    }
  });
}

export async function getReactionsForMessage(target: ReactionTarget): Promise<MessageReaction[]> {
  const db = await getDatabase();
  return db.getAllAsync<MessageReaction>(
    `SELECT * FROM MessageReaction
     WHERE CHAT_ROOM_JID = ? AND SENDER_MSG_ID = ? AND TARGET_CREATOR_JID = ?
     ORDER BY REACTED_TIME ASC, _ID ASC;`,
    [target.chatRoomJid, target.senderMsgId, target.targetCreatorJid],
  );
}

/** Pure grouping step of getGroupedReactionsForMessage, exported for tests. */
export function groupReactions(reactions: MessageReaction[]): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup>();
  for (const reaction of reactions) {
    if (!reaction.EMOJI) continue;
    const group = groups.get(reaction.EMOJI) ?? {
      emoji: reaction.EMOJI,
      count: 0,
      reactorJids: [],
      reactorNames: [],
    };
    group.count += 1;
    if (reaction.REACTOR_JID) group.reactorJids.push(reaction.REACTOR_JID);
    if (reaction.REACTOR_NAME) group.reactorNames.push(reaction.REACTOR_NAME);
    groups.set(reaction.EMOJI, group);
  }
  return Array.from(groups.values());
}

/** Same query as getReactionsForMessage, grouped by emoji for rendering reaction pills. */
export async function getGroupedReactionsForMessage(
  target: ReactionTarget,
): Promise<ReactionGroup[]> {
  return groupReactions(await getReactionsForMessage(target));
}

/** A conversation deleted for me takes its reactions with it. */
export async function deleteReactionsInRoom(chatRoomJid: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM MessageReaction WHERE CHAT_ROOM_JID = ?;`, [chatRoomJid]);
}

/** Messages deleted for me take their reactions with them. */
export async function deleteReactionsForMessages(targets: ReactionTarget[]): Promise<void> {
  if (targets.length === 0) return;
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    for (const target of targets) {
      await db.runAsync(
        `DELETE FROM MessageReaction
         WHERE CHAT_ROOM_JID = ? AND SENDER_MSG_ID = ? AND TARGET_CREATOR_JID = ?;`,
        [target.chatRoomJid, target.senderMsgId, target.targetCreatorJid],
      );
    }
  });
}
