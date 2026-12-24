import { $msg, type StropheBuilder } from 'react-native-strophe';
import { firstChildByTagNameNs } from './xmlHelpers';
import { localReplyParentCreator } from './replyParent';
import { getMessageCreatorsBySenderMsgId } from '../database/messageRepository';

/**
 * Message reactions on the wire: XEP-0444, plus one app attribute.
 *
 *   <message to type id>
 *     <reactions xmlns="urn:xmpp:reactions:0" id="<target SENDER_MSG_ID>" creator="<target CREATOR_JID>">
 *       <reaction>👍</reaction>
 *     </reactions>
 *     <store xmlns="urn:xmpp:hints"/>
 *   </message>
 *
 * - The set is the reactor's *full* set on that message; an empty
 *   `<reactions/>` clears it. This app sends at most one emoji per person.
 * - `creator`: a message id is the author's own SQLite _ID, so it is only
 *   unique per author (our message 12 and the peer's message 12 are both in
 *   the room). `creator` is the target's CREATOR_JID as the *sender* stored
 *   it, the same convention as `<reply creator>`, and is normalised on receipt
 *   by localReplyParentCreator. A reaction without it (another client) is
 *   placed only when exactly one stored message in the room has that id.
 * - `<store/>` (XEP-0334): MongooseIM's MAM archives a message only if it has
 *   a body or this hint. This server has no offline queue (mod_offline_stub),
 *   so without it a reaction sent to someone offline would never reach them.
 * - Groups: mod_muc_light rebuilds the message's top-level attributes but
 *   keeps its children and their attributes, so all of this survives.
 */
export const REACTIONS_NS = 'urn:xmpp:reactions:0';
const HINTS_NS = 'urn:xmpp:hints';

export interface ReactionPayload {
  /** The target's SENDER_MSG_ID. */
  targetId: string;
  /** The target's CREATOR_JID as the sender stored it, or null (other clients). */
  creator: string | null;
  emojis: string[];
}

export function buildReactionStanza(args: {
  to: string;
  isGroupMsg: boolean;
  /** This stanza's own id, never a message's: the server's self-echo and the
   * room's reflection look messages up by id. */
  stanzaId: string;
  targetId: string;
  creator: string;
  emojis: string[];
}): StropheBuilder {
  let builder = $msg({
    to: args.to,
    type: args.isGroupMsg ? 'groupchat' : 'chat',
    id: args.stanzaId,
  }).c('reactions', { xmlns: REACTIONS_NS, id: args.targetId, creator: args.creator });
  for (const emoji of args.emojis) builder = builder.c('reaction').t(emoji).up();
  return builder.up().c('store', { xmlns: HINTS_NS });
}

/** The `<reactions/>` child of a message, or null if it carries none. */
export function readReactionsElement(message: Element): ReactionPayload | null {
  const elem = firstChildByTagNameNs(message, 'reactions', REACTIONS_NS);
  if (!elem) return null;
  // The RN DOM polyfill returns '' for a missing attribute.
  const targetId = elem.getAttribute('id') || null;
  if (!targetId) return null;
  const creator = elem.getAttribute('creator') || null;

  const emojis: string[] = [];
  const nodes = elem.getElementsByTagName('reaction');
  for (let i = 0; i < nodes.length; i += 1) {
    const text = nodes[i]?.textContent?.trim();
    if (text && !emojis.includes(text)) emojis.push(text);
  }
  return { targetId, creator, emojis };
}

/**
 * The CREATOR_JID this device stored the target under, or null when the
 * reaction can't be placed (no `creator` and zero or several candidates).
 * The target needn't be stored yet when `creator` is given: reactions are
 * keyed by id + creator, so one that arrives first shows once the message does.
 */
export async function resolveReactionTargetCreator(args: {
  chatRoomJid: string;
  isGroupMsg: boolean;
  myJid: string;
  payload: ReactionPayload;
}): Promise<string | null> {
  if (args.payload.creator) {
    return localReplyParentCreator({
      chatRoomJid: args.chatRoomJid,
      isGroupMsg: args.isGroupMsg,
      myJid: args.myJid,
      creator: args.payload.creator,
    });
  }
  const creators = await getMessageCreatorsBySenderMsgId(args.chatRoomJid, args.payload.targetId);
  return creators.length === 1 ? creators[0] : null;
}

/** A fresh id for an outgoing reaction stanza. */
export function newReactionStanzaId(): string {
  return `reaction-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
