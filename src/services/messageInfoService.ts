import { deriveMessageStatus, getMessageById } from '../database/messageRepository';
import { getReceipts } from '../database/messageReceiptRepository';
import { getGroupMembers } from '../database/groupMemberRepository';
import type { ChatMessage, GroupMember, MessageReceipt, MessageStatus } from '../types/chat';

/**
 * Message info (selection bar's Info action, own messages only): when one of
 * our messages was sent, delivered and read. Everything is already stored:
 * - 1:1: ChatMessage.TIME_SUBMITTED / TIME_DELIVERED / TIME_READ.
 * - Group: one MessageReceipt row per member who acked (stropheEvents
 *   `handleReceiptAck`; receipts come straight from each member, keyed by
 *   their bare JID), plus the current roster for who hasn't yet.
 * Times are when this device got the ack, not when the peer sent it.
 */

export interface MemberReceiptInfo {
  memberJid: string;
  deliveredAt: number | null;
  readAt: number | null;
}

export interface MessageInfo {
  message: ChatMessage;
  status: MessageStatus;
  /** Groups only (empty for 1:1): members who read it, newest first. */
  readBy: MemberReceiptInfo[];
  /** Groups only: delivered but not read yet, newest first. */
  deliveredTo: MemberReceiptInfo[];
  /** Groups only: current members with no receipt yet. */
  remaining: string[];
}

export async function loadMessageInfo(messageId: number): Promise<MessageInfo | null> {
  const message = await getMessageById(messageId);
  if (!message) return null;
  const status = deriveMessageStatus(message);
  if (!message.IS_GROUP_MSG || !message.CHAT_ROOM_JID || !message.SENDER_MSG_ID) {
    return { message, status, readBy: [], deliveredTo: [], remaining: [] };
  }
  const [receipts, members] = await Promise.all([
    getReceipts(message.CHAT_ROOM_JID, message.SENDER_MSG_ID),
    getGroupMembers(message.CHAT_ROOM_JID),
  ]);
  return { message, status, ...groupReceiptLists(message, receipts, members) };
}

/** Pure split of a group message's receipts; exported for tests. */
export function groupReceiptLists(
  message: Pick<ChatMessage, 'CREATOR_JID'>,
  receipts: MessageReceipt[],
  members: GroupMember[],
): Pick<MessageInfo, 'readBy' | 'deliveredTo' | 'remaining'> {
  const self = message.CREATOR_JID?.toLowerCase();
  const isOther = (jid: string | null): jid is string => !!jid && jid.toLowerCase() !== self;
  const byNewest =
    (at: (r: MemberReceiptInfo) => number | null) => (a: MemberReceiptInfo, b: MemberReceiptInfo) =>
      (at(b) ?? 0) - (at(a) ?? 0);

  const acked = receipts
    .filter((r) => isOther(r.MEMBER_JID) && (r.IS_DELIVERED || r.IS_READ))
    .map((r) => ({
      memberJid: r.MEMBER_JID!,
      deliveredAt: r.TIME_DELIVERED ?? r.TIME_READ ?? null,
      readAt: r.IS_READ ? (r.TIME_READ ?? null) : null,
    }));
  const readBy = acked.filter((r) => r.readAt != null).sort(byNewest((r) => r.readAt));
  const deliveredTo = acked.filter((r) => r.readAt == null).sort(byNewest((r) => r.deliveredAt));
  const ackedJids = new Set(acked.map((r) => r.memberJid.toLowerCase()));
  const remaining = members
    .map((m) => m.MEMBER_JID)
    .filter(isOther)
    .filter((jid) => !ackedJids.has(jid.toLowerCase()));
  return { readBy, deliveredTo, remaining };
}
