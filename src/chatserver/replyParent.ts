import { Strophe } from 'react-native-strophe';
import { getMessageBySenderMsgId } from '../database/messageRepository';

/**
 * A `<reply/>` names the quoted parent by its SENDER_MSG_ID and CREATOR_JID
 * (wire-stable), never by a local _ID. Each device resolves that back to its
 * own local copy of the parent, through the same lookup incoming messages
 * dedup on. Used by live receive (stropheEvents) and history catch-up
 * (chatService.persistArchivedMessage), so both store the same REPLY_PARENT.
 */

/**
 * The CREATOR_JID this device stored the quoted parent under. A group message
 * is stored under the occupant JID `room/<member bare JID>` on every device
 * except its author's, which stored it as an outgoing row under its own bare
 * JID. The sender puts whichever form *it* stored in `creator`, so normalise:
 * our own message -> our bare JID, anyone else's -> the occupant JID.
 * Otherwise the quote is lost on the quoted author's device (they quoted us)
 * or on everyone else's (the sender quoted themselves). 1:1 creators are bare
 * JIDs on both sides already.
 */
export function localReplyParentCreator(args: {
  chatRoomJid: string;
  isGroupMsg: boolean;
  myJid: string;
  creator: string;
}): string {
  if (!args.isGroupMsg) return args.creator;
  const quotedMember = Strophe.getResourceFromJid(args.creator) ?? args.creator;
  return quotedMember.toLowerCase() === args.myJid.toLowerCase()
    ? args.myJid
    : `${args.chatRoomJid}/${quotedMember}`;
}

/** This device's local _ID of the quoted parent, or null if it isn't stored
 * here (not arrived yet, or deleted-for-me): the reply then stores without a
 * quote, and toQuotedContent's fallback handles it. */
export async function resolveReplyParentId(args: {
  chatRoomJid: string;
  isGroupMsg: boolean;
  myJid: string;
  reply: { id: string; creator: string } | null;
}): Promise<number | null> {
  if (!args.reply) return null;
  const creator = localReplyParentCreator({ ...args, creator: args.reply.creator });
  const parent = await getMessageBySenderMsgId(args.chatRoomJid, creator, args.reply.id);
  return parent?._ID ?? null;
}
