/**
 * Stanza handlers: maps incoming XMPP stanzas onto local SQLite rows via
 * the database/ repositories. Registered against a connected
 * StropheConnection by chatService (never called directly from screens —
 * see src/services/chatService.ts).
 *
 * Strophe.Connection#addHandler expects a *synchronous* handler returning
 * boolean (true = keep listening for future stanzas). Our persistence work
 * is async (SQLite), so each handler kicks off its async body with `void`
 * and returns `true` immediately — the stanza itself is not awaited by
 * Strophe either way.
 */
import { Strophe, type StropheConnection } from 'react-native-strophe';
import {
  getMessageById,
  getMessageBySenderMsgId,
  insertIncomingMessage,
  insertSystemMessage,
  markSubmitted,
  markDelivered,
  markRead,
  markOwnMessagesReadUpTo,
  getOwnUnreadMessagesUpTo,
  recomputeLastMessagePreview,
} from '../database/messageRepository';
import { upsertReceipt, getReceipts } from '../database/messageReceiptRepository';
import { replaceReactorReactions } from '../database/reactionRepository';
import {
  readReactionsElement,
  resolveReactionTargetCreator,
  type ReactionPayload,
} from './reactions';
import {
  incrementUnreadCount,
  updateLastMessagePreview,
  getContactByJid,
  upsertContact,
  insertBareContactIfMissing,
  isBlockedJid,
  updateGroupName,
  updateGroupAdminFlag,
  clearGroupLeft,
  setGroupVersion,
  advanceGroupVersion,
} from '../database/contactRepository';
import {
  upsertGroupMember,
  removeGroupMember,
  getGroupMember,
  getGroupMembers,
} from '../database/groupMemberRepository';
import { RECEIPTS_NS, CHAT_MARKERS_NS, buildReceivedStanza } from './receiptStanzas';
import { parseAffiliationUsers, readRoomVersions } from './muclight';
import { recordGroupExit } from './groupLeave';
import { isGenuineRosterPush, readRosterItems, type RosterItem } from './roster';
import {
  firstChildByTagName,
  firstChildByTagNameNs,
  readMediaElement,
  readMediaExtras,
  readMessageKind,
  readReplyElement,
} from './xmlHelpers';
import { resolveReplyParentId } from './replyParent';
import { resolveGroupMemberDisplayName } from '../services/identityService';
import { MSG_TYPE, type ChatMessage } from '../types/chat';
import { takeJewel } from '../services/jewelPoolService';

/** XEP-0085 Chat State Notifications. */
const CHAT_STATES_NS = 'http://jabber.org/protocol/chatstates';
const CHAT_STATE_TAGS = ['composing', 'paused', 'active', 'inactive', 'gone'];
/** mod_muc_light room-roster/rename notifications — see ChatServerConf/CLAUDE.md. */
const MUCLIGHT_AFFILIATIONS_NS = 'urn:xmpp:muclight:0#affiliations';
const MUCLIGHT_CONFIGURATION_NS = 'urn:xmpp:muclight:0#configuration';

export interface StropheEventCallbacks {
  onMessageStored?: (message: ChatMessage) => void | Promise<void>;
  onReactionsChanged?: (chatRoomJid: string, senderMsgId: string) => void;
  onTypingChanged?: (chatRoomJid: string, isTyping: boolean) => void;
  onGroupRosterChanged?: (groupJid: string) => void;
  /** Our stored member list for this group may be out of date (we were just
   * added, or missed a change): fetch it once (chatService.refreshGroupMembers). */
  onGroupRosterStale?: (groupJid: string) => void;
  onPresenceChanged?: (jid: string, isOnline: boolean) => void;
  onSubscriptionRequest?: (fromJid: string) => void;
  /** A roster push: the server changed these items (a subscription accepted, cancelled, or removed). */
  onRosterPush?: (items: RosterItem[]) => void;
}

/**
 * `myJid` is required to detect the server's self-echo (submit confirmation
 * — see handleSelfEcho) and to correlate an inbound `<received>`/`<displayed>`
 * back to the sender's own outgoing row.
 *
 * Returns the `addHandler` refs so the caller can `deleteHandler` them before
 * registering again. Strophe's `_doDisconnect` empties `connection.handlers`
 * on every disconnect, so these must be re-registered on every (re)connect —
 * see chatService.registerStanzaHandlersForSession.
 */
/** True for a MUC Light room JID (`<room>@muclight.<domain>`). */
function isMucLightJid(bareJid: string): boolean {
  const domain = Strophe.getDomainFromJid(bareJid) ?? '';
  return domain.startsWith('muclight.');
}

/** Per-conversation tail of the incoming-message chain (see registerStanzaHandlers). */
const messageQueues = new Map<string, Promise<void>>();

export function registerStanzaHandlers(
  connection: StropheConnection,
  myJid: string,
  callbacks: StropheEventCallbacks = {},
): unknown[] {
  const messageHandler = connection.addHandler(
    (stanza) => {
      // One at a time per conversation, in arrival order: each stanza awaits
      // several DB reads before its insert, so handling a burst concurrently
      // let later messages be stored (and numbered) before earlier ones
      // (e2e cases D10/D12). Keyed per conversation so a slow group
      // notification doesn't hold up other chats.
      const key = Strophe.getBareJidFromJid(stanza.getAttribute('from') ?? '') ?? '';
      const previous = messageQueues.get(key) ?? Promise.resolve();
      const next = previous
        .then(() => handleMessageStanza(stanza, connection, myJid, callbacks))
        .catch((err) => {
          if (__DEV__) console.log('[handleMessageStanza] threw', err);
        });
      messageQueues.set(key, next);
      void next.then(() => {
        if (messageQueues.get(key) === next) messageQueues.delete(key);
      });
      return true;
    },
    null,
    'message',
    null,
    null,
    null,
  );

  const presenceHandler = connection.addHandler(
    (stanza) => {
      handlePresenceStanza(stanza, myJid, callbacks);
      return true;
    },
    null,
    'presence',
    null,
    null,
    null,
  );

  // Roster pushes (RFC 6121 §2.1.6): every change to our roster, e.g. a
  // contact accepting our subscription. Ignored unless they come from our
  // own account. Not answered here: react-native-strophe's bundled roster
  // plugin already sends the required result for every push.
  const rosterPushHandler = connection.addHandler(
    (stanza) => {
      if (isGenuineRosterPush(stanza, myJid)) {
        const items = readRosterItems(stanza);
        if (items.length > 0) callbacks.onRosterPush?.(items);
      }
      return true;
    },
    Strophe.NS.ROSTER,
    'iq',
    'set',
    null,
    null,
  );

  return [messageHandler, presenceHandler, rosterPushHandler];
}

/**
 * Single dispatcher branching on the (possibly absent) `type` attribute,
 * rather than three separate `addHandler` registrations — RFC 6121 overloads
 * one stanza name for availability *and* subscription management, and this
 * mirrors that in code. `type` absent or `"unavailable"` -> availability
 * change (any-resource-available = online, no per-device granularity, same
 * simplification most 1:1 chat UIs make). `type="subscribe"` -> someone
 * wants to subscribe to *our* presence. Every other type
 * (`subscribed`/`unsubscribe`/`unsubscribed`/`probe`/`error`) has no state
 * this app tracks and is intentionally ignored.
 */
function handlePresenceStanza(
  stanza: Element,
  myJid: string,
  callbacks: StropheEventCallbacks,
): void {
  const from = stanza.getAttribute('from');
  if (!from) return;
  const bareJid = Strophe.getBareJidFromJid(from);
  if (!bareJid || bareJid === myJid) return; // ignore our own other-resource presence echoes

  // @xmldom/xmldom (polyfilled into react-native-strophe — see its own
  // header comment) returns `""` for a missing attribute, not `null` like
  // browser DOM — confirmed directly against this exact package. A
  // type-less (i.e. "available") presence stanza therefore has
  // `type === ''`, not `type === null`; normalize here so every other
  // check in this file can keep treating "absent" as falsy.
  const type = stanza.getAttribute('type') || null;
  if (type === 'subscribe') {
    callbacks.onSubscriptionRequest?.(bareJid);
  } else if (type === null || type === 'unavailable') {
    callbacks.onPresenceChanged?.(bareJid, type !== 'unavailable');
  }
}

async function handleMessageStanza(
  stanza: Element,
  connection: StropheConnection,
  myJid: string,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  const from = stanza.getAttribute('from');
  if (!from) return;

  // Server self-echo: confirms the server accepted a message *we* sent —
  // structurally different from a genuine incoming message, so this check
  // must run before any of the dispatch below (which all assume `from` is
  // someone else's JID).
  const fromBare = Strophe.getBareJidFromJid(from);
  if (fromBare === myJid) {
    if (__DEV__) {
      console.log(
        '[handleMessageStanza] self-echo candidate: from=%s to=%s id=%s type=%s',
        from,
        stanza.getAttribute('to'),
        stanza.getAttribute('id'),
        stanza.getAttribute('type'),
      );
    }
    await handleSelfEcho(stanza, myJid, callbacks);
    return;
  }

  const type = stanza.getAttribute('type'); // 'chat' | 'groupchat' | 'error' | ...
  const isGroupMsg = type === 'groupchat';

  // 1-1: the "room" is just the peer's bare JID. Group: the MUC room's bare JID.
  const chatRoomJid = Strophe.getBareJidFromJid(from);
  if (!chatRoomJid) return;

  // A bounce (type="error") is never a new message, and a room only ever
  // speaks in type="groupchat". Anything else from a room (or any error) used
  // to fall through to the 1:1 path and be stored as a second, 1:1 copy of a
  // group message, sender = the bare room JID (e2e cases G01/G09).
  if (type === 'error' || (!isGroupMsg && isMucLightJid(chatRoomJid))) {
    if (__DEV__) {
      console.log(
        '[handleMessageStanza] dropped non-message stanza from %s: %s',
        from,
        Strophe.serialize(stanza),
      );
    }
    return;
  }

  if (isGroupMsg) {
    const stanzaId = stanza.getAttribute('id');
    const affiliationsX = firstChildByTagNameNs(stanza, 'x', MUCLIGHT_AFFILIATIONS_NS);
    if (affiliationsX) {
      await handleGroupAffiliationsNotification(
        chatRoomJid,
        affiliationsX,
        myJid,
        stanzaId,
        callbacks,
      );
      return;
    }
    const configurationX = firstChildByTagNameNs(stanza, 'x', MUCLIGHT_CONFIGURATION_NS);
    if (configurationX) {
      await handleGroupConfigurationNotification(chatRoomJid, configurationX, stanzaId, callbacks);
      return;
    }
  }

  // Device-side block (services/unknownSenderService.ts): drop everything a
  // blocked 1:1 peer sends (messages, reactions, receipts, chat states)
  // before it is stored or receipted. The server has no blocking module, so
  // it still delivers them and the sender is never told.
  if (!isGroupMsg && (await isBlockedJid(chatRoomJid))) return;

  // 1-1: the author is the peer's bare JID (same as chatRoomJid). Group: the
  // full room@conference.domain/nickname JID identifies the author uniquely.
  const creatorJid = isGroupMsg ? from : chatRoomJid;
  const senderName = Strophe.getResourceFromJid(from);

  const reaction = readReactionsElement(stanza);
  if (reaction) {
    await handleReactionStanza(chatRoomJid, isGroupMsg, from, myJid, reaction, callbacks);
    return;
  }

  const chatState = firstChatStateTagName(stanza);
  if (chatState) {
    callbacks.onTypingChanged?.(chatRoomJid, chatState === 'composing');
  }

  const receivedElem = firstChildByTagNameNs(stanza, 'received', RECEIPTS_NS);
  if (receivedElem) {
    const id = receivedElem.getAttribute('id');
    if (id) await handleReceiptAck(id, from, myJid, 'delivered', callbacks);
    return;
  }

  const displayedElem = firstChildByTagNameNs(stanza, 'displayed', CHAT_MARKERS_NS);
  if (displayedElem) {
    const id = displayedElem.getAttribute('id');
    if (id) await handleReceiptAck(id, from, myJid, 'read', callbacks);
    return;
  }

  const bodyElem = firstChildByTagName(stanza, 'body');
  const msgText = bodyElem?.textContent ?? null;
  if (!msgText) return; // no body, no reaction/receipt/marker: e.g. a bare chat-state notification — nothing to persist

  const senderMsgId = stanza.getAttribute('id') ?? `${chatRoomJid}-${Date.now()}`;

  // A group room reflects every message to *all* occupants, including the
  // sender (unlike 1-1, where the sender never gets their own message back).
  // The reflection's `creatorJid` (the full room/<sender> JID) never matches
  // our own outgoing row's CREATOR_JID (our bare JID) — so without this
  // check, it would fail the dedup lookup below and insert as a duplicate
  // incoming copy of our own message. Mirrors handleSelfEcho's 1-1 concept.
  // Only when the occupant (the MUC-Light resource, the sender's bare JID) is
  // us: message ids are per-device SQLite _IDs, so another member's message
  // routinely carries an id equal to one of ours in the same room, and
  // matching on the id alone silently dropped it as "our echo".
  const isOwnGroupEcho = isGroupMsg && senderName?.toLowerCase() === myJid.toLowerCase();
  if (isOwnGroupEcho) {
    const ownRow = await getMessageBySenderMsgId(chatRoomJid, myJid, senderMsgId);
    if (ownRow) {
      await markSubmitted(ownRow._ID, Date.now());
      const updated = await getMessageBySenderMsgId(chatRoomJid, myJid, senderMsgId);
      if (updated) await callbacks.onMessageStored?.(updated);
      return;
    }
  }

  // Dedup on (SENDER_MSG_ID, CHAT_ROOM_JID, CREATOR_JID) — the same triple as
  // ChatMessage's UNIQUE constraint. Checked explicitly here so a redelivered
  // stanza short-circuits before even attempting the insert; the table's own
  // constraint (insertIncomingMessage uses INSERT OR IGNORE) is the backstop
  // in case two stanzas race this check concurrently.
  const existing = await getMessageBySenderMsgId(chatRoomJid, creatorJid, senderMsgId);
  if (existing) return;

  // Kind and forwarded flag: the <meta/> child, else the top-level
  // `msgtype`/`forwarded` attributes, else <media number/>. A group message
  // arrives without the attributes (the group server drops them), see
  // xmlHelpers.readMessageKind.
  const { msgType, isForwarded } = readMessageKind(stanza);

  // Bare (non-namespaced) <media/> — confirmed wire format from a real
  // prior-working implementation, not a registered XEP. Absent on plain
  // text messages.
  const {
    link: mediaLink,
    thumbnail: mediaThumbnail,
    durationMs: mediaDurationMs,
  } = readMediaElement(firstChildByTagName(stanza, 'media'));
  // Caption and album (migration 014): photos/videos only.
  const isPhotoOrVideo = msgType === MSG_TYPE.IMAGE || msgType === MSG_TYPE.VIDEO;
  const mediaExtras = isPhotoOrVideo ? readMediaExtras(stanza) : { caption: null, album: null };

  // Bare <reply/>: the quoted parent's SENDER_MSG_ID/CREATOR_JID, resolved
  // to this device's own local _ID (see replyParent.ts; catch-up does the same).
  const replyParentLocalId = await resolveReplyParentId({
    chatRoomJid,
    isGroupMsg,
    myJid,
    reply: readReplyElement(stanza),
  });

  // A 1:1 message from a JID with no Contact row yet would otherwise insert
  // fine (ChatMessage has no FK/existence check against Contact) while the
  // incrementUnreadCount/updateLastMessagePreview calls below silently no-op
  // (`UPDATE ... WHERE JID = ?` matching zero rows) — the message survives,
  // but the chat list's Contact-only query never surfaces it. Bare row here
  // (no name/JEWELCHAT_ID yet) is the same "first-seen room" concept already
  // used for a freshly-discovered group (see the #affiliations handler
  // below) — the list then displays it as "Unknown User" (utils/contactDisplay.ts
  // name fallback) until chatService.resolveUnknownSender fills it in.
  // insertBareContactIfMissing is a single `ON CONFLICT DO NOTHING` INSERT,
  // not a read-first check — one round trip, and structurally incapable of
  // overwriting a known contact's real data on a message from someone
  // already in Contact.
  if (!isGroupMsg) {
    await insertBareContactIfMissing(chatRoomJid);
  }

  const now = Date.now();
  const jewel = creatorJid === myJid ? null : takeJewel();
  await insertIncomingMessage({
    IS_GROUP_MSG: isGroupMsg ? 1 : 0,
    MSG_TYPE: msgType,
    CREATED_DATE: new Date(now).toISOString().slice(0, 10),
    CREATED_TIME: now,
    CHAT_ROOM_JID: chatRoomJid,
    CREATOR_JID: creatorJid,
    SENDER_NAME: senderName,
    SENDER_MSG_ID: senderMsgId,
    IS_READ: 0,
    TIME_READ: null,
    IS_DELIVERED: 1,
    TIME_DELIVERED: now,
    TIME_CREATED: now,
    IS_ERROR: 0,
    JEWEL_TYPE: jewel?.jeweltypeId ?? null,
    JEWEL_CODE: jewel?.code ?? null,
    IS_JEWEL_PICKED: 0,
    MSG_TEXT: msgText,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: mediaLink,
    MEDIA_CLOUD_THUMBNAIL: mediaThumbnail,
    IS_REPLY: replyParentLocalId ? 1 : 0,
    REPLY_PARENT: replyParentLocalId,
    IS_FORWARD: isForwarded ? 1 : 0,
    MEDIA_WIDTH: null,
    MEDIA_HEIGHT: null,
    MEDIA_DURATION_MS: mediaDurationMs,
    MEDIA_SIZE_BYTES: null,
    MEDIA_MIME: null,
    MEDIA_CAPTION: mediaExtras.caption,
    MEDIA_GROUP_ID: mediaExtras.album?.id ?? null,
    MEDIA_GROUP_INDEX: mediaExtras.album?.index ?? null,
  });

  await incrementUnreadCount(chatRoomJid);
  await updateLastMessagePreview(chatRoomJid, { msgText, msgType, createdTime: now });

  // Send a delivery receipt back unconditionally, matching this server's
  // own unconditional-receipt behavior (no <request/> needed on either
  // side). Sent before onMessageStored (which may itself send a
  // <displayed/> marker if the room is active) so <received/> always goes
  // out ahead of <displayed/>. Group messages are receipted directly to the
  // real sender (the resource embedded in `from` — MUC-Light has no
  // anonymity, see the group-receipts plan), not broadcast to the room.
  const receiptTo = isGroupMsg ? Strophe.getResourceFromJid(from) : from;
  if (receiptTo && connection.connected) {
    connection.send(buildReceivedStanza(receiptTo, senderMsgId).tree());
  }

  const stored = await getMessageBySenderMsgId(chatRoomJid, creatorJid, senderMsgId);
  if (stored) await callbacks.onMessageStored?.(stored);
}

/**
 * Server self-echo, if this server ever sends one for a given stanza —
 * `from`/`to` are swapped relative to a normal incoming message (`from` is
 * our own bare JID, `to` is the peer we originally sent to), and the `id`
 * matches the original SENDER_MSG_ID. **Not actually confirmed to happen
 * for 1-1 `type="chat"` messages** (see the group-reflection branch's own
 * comment above, a few lines up in this file, which says the opposite) —
 * syncService.ts's attemptSend now marks IS_SUBMITTED right after a
 * successful `connection.send()`, since that's the only signal 1-1 actually
 * gets. This handler is kept as a harmless, idempotent backstop in case the
 * server does echo some stanza class back.
 */
async function handleSelfEcho(
  stanza: Element,
  myJid: string,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  const to = stanza.getAttribute('to');
  const senderMsgId = stanza.getAttribute('id');
  if (!to || !senderMsgId) return;

  const peerChatRoomJid = Strophe.getBareJidFromJid(to) ?? to;
  const row = await getMessageBySenderMsgId(peerChatRoomJid, myJid, senderMsgId);
  if (!row) return;

  await markSubmitted(row._ID, Date.now());
  const updated = await getMessageBySenderMsgId(peerChatRoomJid, myJid, senderMsgId);
  if (updated) callbacks.onMessageStored?.(updated);
}

/**
 * Handles an inbound <received/>/<displayed/> ack for something *we* sent.
 * `id` is always the referenced row's own `_ID` (see insertOutgoingMessage's
 * doc comment), so it's globally unique on its own — a direct PK lookup,
 * not `chatRoomJid`, is what disambiguates it. That matters specifically for
 * a *group* ack: it arrives as a direct unicast (`from` = the acking
 * member's own bare JID, `type='chat'`, not routed through the room), so the
 * `chatRoomJid` computed earlier in handleMessageStanza (from `from`) would
 * be the acker's JID, not the group — meaningless here.
 */
async function handleReceiptAck(
  id: string,
  from: string,
  myJid: string,
  kind: 'delivered' | 'read',
  callbacks: StropheEventCallbacks,
): Promise<void> {
  const numericId = Number(id);
  if (!Number.isFinite(numericId)) return;

  const row = await getMessageById(numericId);
  if (!row || row.CREATOR_JID !== myJid) return; // not found / not ours — ignore defensively

  // A <received/> covers exactly one message (one is sent per message), but a
  // <displayed/> means "read up to here": the reader sends one for the newest
  // message only (chatService.markConversationRead), so it must mark every
  // earlier one of ours in the room too — otherwise only the last message of
  // each burst ever showed as read.
  const now = Date.now();
  if (!row.IS_GROUP_MSG) {
    if (kind === 'delivered') await markDelivered(row._ID, now);
    else if (row.CHAT_ROOM_JID)
      await markOwnMessagesReadUpTo(row.CHAT_ROOM_JID, myJid, row.SEQUENCE, now);
    else await markRead(row._ID, now);
  } else if (row.CHAT_ROOM_JID && row.SENDER_MSG_ID) {
    const ackerJid = Strophe.getBareJidFromJid(from);
    if (ackerJid) {
      const covered =
        kind === 'read'
          ? await getOwnUnreadMessagesUpTo(row.CHAT_ROOM_JID, myJid, row.SEQUENCE)
          : [row];
      for (const message of covered) {
        if (!message.SENDER_MSG_ID) continue;
        await upsertReceipt(row.CHAT_ROOM_JID, message.SENDER_MSG_ID, ackerJid, kind, now);
        await reconcileGroupReceiptAggregate(message, kind);
      }
    }
  }

  const updated = await getMessageById(numericId);
  if (updated) await callbacks.onMessageStored?.(updated);
}

/**
 * A group message's single ChatMessage.IS_DELIVERED/IS_READ flag only
 * flips once every *other current* member has acked (per-member acks live
 * in MessageReceipt) — someone who's since left the group is correctly
 * excluded rather than blocking the aggregate forever, since getGroupMembers
 * reflects the live roster, not a historical snapshot.
 */
async function reconcileGroupReceiptAggregate(
  message: ChatMessage,
  kind: 'delivered' | 'read',
): Promise<void> {
  if (!message.CHAT_ROOM_JID || !message.SENDER_MSG_ID) return;
  const members = await getGroupMembers(message.CHAT_ROOM_JID);
  const otherMemberJids = members
    .map((m) => m.MEMBER_JID)
    .filter((jid): jid is string => !!jid && jid !== message.CREATOR_JID);
  if (otherMemberJids.length === 0) return;

  const receipts = await getReceipts(message.CHAT_ROOM_JID, message.SENDER_MSG_ID);
  const ackedBy = new Set(
    receipts
      .filter((r) => (kind === 'delivered' ? r.IS_DELIVERED : r.IS_READ))
      .map((r) => r.MEMBER_JID),
  );
  const allAcked = otherMemberJids.every((jid) => ackedBy.has(jid));
  if (!allAcked) return;

  if (kind === 'delivered' && !message.IS_DELIVERED) await markDelivered(message._ID, Date.now());
  if (kind === 'read' && !message.IS_READ) await markRead(message._ID, Date.now());
}

/**
 * mod_muc_light sends this same notification shape for create, invite,
 * kick, promote, and destroy — it's the one mechanism covering all of them
 * (see ChatServerConf/CLAUDE.md). Lists every affected
 * `<user affiliation='member'|'owner'|'none'>jid</user>`; `'none'` for our
 * own JID means we were removed/left/the room was destroyed. Exported for
 * tests only; registerStanzaHandlers is its one caller.
 */
export async function handleGroupAffiliationsNotification(
  groupJid: string,
  xEl: Element,
  myJid: string,
  stanzaId: string | null,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  const users = parseAffiliationUsers(xEl);
  const myEntry = users.find((user) => user.jid.toLowerCase() === myJid.toLowerCase());

  // Snapshot affiliations as they stood *before* this notification, so the
  // system-message loop below can diff old -> new (added/removed/promoted/
  // demoted) once the roster mutation below has overwritten them.
  const oldAffiliations = new Map<string, string | null>();
  for (const user of users) {
    const existing = await getGroupMember(groupJid, user.jid);
    oldAffiliations.set(user.jid, existing?.AFFILIATION ?? null);
  }

  for (const user of users) {
    if (user.affiliation === 'none') {
      await removeGroupMember(groupJid, user.jid);
    } else {
      await upsertGroupMember(groupJid, user.jid, user.affiliation);
    }
  }

  if (myEntry?.affiliation === 'none') {
    // We left, were removed, or the room was deleted: keep the chat listed,
    // read-only, with a line saying so (chatserver/groupLeave.ts).
    await recordGroupExit(groupJid, stanzaId);
    callbacks.onGroupRosterChanged?.(groupJid);
    return;
  }

  const existingContact = await getContactByJid(groupJid);
  const isFirstSeenRoom = !existingContact;
  if (isFirstSeenRoom) {
    // Freshly created (our own reflected create notification) or newly
    // invited into an existing room — either way this device has never seen
    // this room before. CONTACT_NAME is left null here; chatService's
    // onGroupRosterChanged wiring fills it in via a #configuration get-IQ
    // (or the creator's own explicit upsertContact in chatService.createGroup
    // wins the race and this is a harmless no-op — last write, same value).
    await upsertContact({
      JEWELCHAT_ID: null,
      JID: groupJid,
      CONTACT_NUMBER: null,
      CONTACT_NAME: null,
      PHONEBOOK_CONTACT_NAME: null,
      IS_GROUP: 1,
      STATUS_MSG: null,
      IS_REGIS: 1,
      IS_GROUP_ADMIN: myEntry?.affiliation === 'owner' ? 1 : 0,
      IS_INVITED: 0,
      IS_BLOCKED: 0,
      IS_PHONEBOOK_CONTACT: 0,
      LAST_MSG_CREATED_TIME: null,
      MSG_TYPE: null,
      MSG_TEXT: null,
      SMALL_IMAGE: null,
      IMAGE_PATH: null,
    });
    // A message from this room may already be stored (it can arrive before
    // the "you were added" notification); its preview update found no row
    // then, and a row with no preview is hidden from the chat list.
    await recomputeLastMessagePreview(groupJid);
  } else if (myEntry) {
    // Contact already existed: this notification is a live promote/demote of
    // us within a room we're already in, or a re-invite into a room we had
    // left (its row stayed, read-only) — keep the mirrored flag in sync with
    // the same affiliation check, and make a left room writable again.
    if (existingContact.IS_GROUP_LEFT === 1) await clearGroupLeft(groupJid);
    await updateGroupAdminFlag(groupJid, myEntry.affiliation === 'owner');
  }

  await recordAffiliationSystemMessages(
    groupJid,
    users,
    oldAffiliations,
    isFirstSeenRoom,
    stanzaId,
    myJid,
    myEntry?.affiliation ?? null,
  );

  await followRosterVersion(groupJid, xEl, callbacks);
  callbacks.onGroupRosterChanged?.(groupJid);
}

/**
 * Keeps Contact.GROUP_VERSION (migration 015) in step with a live change.
 * A notice carries the change only, with `<prev-version>` when we were
 * already a member: if that is the version our roster matches, the change
 * just applied brings it to `<version>`. Without a matching prev-version
 * (we were just added, which also means the notice held only our own entry,
 * or we missed a change) the roster may be incomplete: mark it unknown and
 * fetch it once.
 */
async function followRosterVersion(
  groupJid: string,
  xEl: Element,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  const { prevVersion, version } = readRoomVersions(xEl);
  if (!version) return;
  if ((await getContactByJid(groupJid))?.GROUP_VERSION === version) return;
  if (prevVersion && (await advanceGroupVersion(groupJid, prevVersion, version))) return;
  await setGroupVersion(groupJid, null);
  callbacks.onGroupRosterStale?.(groupJid);
}

/**
 * Composes and persists the human-readable system-event row(s) for one
 * affiliations notification. No actor identity is ever available from this
 * stanza (only the affected user + their new affiliation), so every line is
 * necessarily passive ("X was added", never "Alice added X"). The whole
 * initial member list arrives in a single notification when a room is
 * created, so that case collapses to one "Group created" line instead of one
 * line per invitee.
 */
async function recordAffiliationSystemMessages(
  groupJid: string,
  users: { jid: string; affiliation: string }[],
  oldAffiliations: Map<string, string | null>,
  isFirstSeenRoom: boolean,
  stanzaId: string | null,
  myJid: string,
  myAffiliation: string | null,
): Promise<void> {
  const now = Date.now();

  if (isFirstSeenRoom) {
    // A room this device has no row for is either one we just created, or
    // one we were invited into: a new group, an existing one, or one we left
    // and then deleted the chat of. The stanza looks the same for all of
    // them, but this app creates groups with the creator as the only owner
    // and invites everyone else as a member, so our own affiliation tells.
    const created = myAffiliation === 'owner';
    await insertSystemMessage({
      chatRoomJid: groupJid,
      senderMsgId: `sys-${created ? 'created' : 'added'}-${stanzaId ?? now}`,
      text: created ? 'Group created' : 'You were added to the group',
      createdTime: now,
    });
    return;
  }

  for (const user of users) {
    const oldAffiliation = oldAffiliations.get(user.jid) ?? null;
    const newAffiliation = user.affiliation;
    if (oldAffiliation === newAffiliation) continue; // redundant re-notification of unchanged state

    let text: string | null = null;
    const isMe = user.jid.toLowerCase() === myJid.toLowerCase();
    if (oldAffiliation === null && newAffiliation !== 'none') {
      // Only reachable for us on a re-invite into a room we had left.
      text = isMe
        ? 'You were added to the group'
        : `${await resolveDisplayName(user.jid)} was added to the group`;
    } else if (oldAffiliation !== null && newAffiliation === 'none') {
      text = `${await resolveDisplayName(user.jid)} was removed from the group`;
    } else if (oldAffiliation === 'member' && newAffiliation === 'owner') {
      text = `${await resolveDisplayName(user.jid)} was promoted to owner`;
    } else if (oldAffiliation === 'owner' && newAffiliation === 'member') {
      text = `${await resolveDisplayName(user.jid)} was demoted to member`;
    }
    if (!text) continue;

    await insertSystemMessage({
      chatRoomJid: groupJid,
      senderMsgId: `sys-${stanzaId ?? now}-${user.jid}`,
      text,
      createdTime: now,
    });
  }
}

/**
 * jid -> display name for system-message text, preferring a local Contact
 * match (fast, no network) and otherwise falling through to the
 * game-server-backed resolver — never the raw JID. `chatserver/*` calling
 * into `services/identityService.ts` is a deliberate, pragmatic exception to
 * the screens-only layering rule in CLAUDE.md: this file already reaches
 * directly into `database/*Repository` throughout, so it isn't a "pure
 * protocol" file, and deferring resolution through the existing
 * StropheEventCallbacks indirection would meaningfully complicate system-
 * message composition for no real benefit. No import cycle —
 * identityService.ts doesn't import back into chatserver/* or chatService.ts.
 */
async function resolveDisplayName(jid: string): Promise<string> {
  const contact = await getContactByJid(jid);
  if (contact?.CONTACT_NAME) return contact.CONTACT_NAME;
  if (contact?.PHONEBOOK_CONTACT_NAME) return contact.PHONEBOOK_CONTACT_NAME;
  return resolveGroupMemberDisplayName(jid);
}

/** Rename notification — fired alongside a `set` `#configuration` IQ succeeding. */
async function handleGroupConfigurationNotification(
  groupJid: string,
  xEl: Element,
  stanzaId: string | null,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  // A rename bumps the room version too. It doesn't change members, so only
  // follow it when we hold the version it was made to; otherwise the next
  // connect's version check refetches the roster once.
  const { prevVersion, version } = readRoomVersions(xEl);
  if (prevVersion && version) await advanceGroupVersion(groupJid, prevVersion, version);

  const roomname = firstChildByTagName(xEl, 'roomname')?.textContent;
  if (!roomname) return;

  await updateGroupName(groupJid, roomname);
  const now = Date.now();
  await insertSystemMessage({
    chatRoomJid: groupJid,
    senderMsgId: `sys-rename-${stanzaId ?? now}`,
    text: `Group renamed to "${roomname}"`,
    createdTime: now,
  });
  callbacks.onGroupRosterChanged?.(groupJid);
}

/**
 * XEP-0444 reaction stanzas carry the *full* current set of the reactor's
 * emoji on the target message — not a diff — so this maps 1:1 onto
 * reactionRepository's replace-set-on-update semantics. See reactions.ts for
 * the wire format and how the target message is identified.
 */
async function handleReactionStanza(
  chatRoomJid: string,
  isGroupMsg: boolean,
  from: string,
  myJid: string,
  reaction: ReactionPayload,
  callbacks: StropheEventCallbacks,
): Promise<void> {
  // Reactors are bare JIDs: the peer in 1:1, the occupant's MUC-Light
  // resource (the member's bare JID) in a group.
  const reactorJid = isGroupMsg ? Strophe.getResourceFromJid(from) : chatRoomJid;
  if (!reactorJid) return;
  // The room reflects our own reactions back to us. They were stored when we
  // sent them, and a late echo would undo a newer change made since.
  if (reactorJid.toLowerCase() === myJid.toLowerCase()) return;

  const targetCreatorJid = await resolveReactionTargetCreator({
    chatRoomJid,
    isGroupMsg,
    myJid,
    payload: reaction,
  });
  if (!targetCreatorJid) return;

  await replaceReactorReactions({
    chatRoomJid,
    senderMsgId: reaction.targetId,
    targetCreatorJid,
    isGroupMsg,
    reactorJid,
    reactorName: null,
    emojis: reaction.emojis,
    reactedTime: Date.now(),
  });

  callbacks.onReactionsChanged?.(chatRoomJid, reaction.targetId);
}

function firstChatStateTagName(stanza: Element): string | null {
  for (const tag of CHAT_STATE_TAGS) {
    const node = firstChildByTagNameNs(stanza, tag, CHAT_STATES_NS);
    if (node) return tag;
  }
  return null;
}

export { firstChildByTagName, firstChildByTagNameNs } from './xmlHelpers';
