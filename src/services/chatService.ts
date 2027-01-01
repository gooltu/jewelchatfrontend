import { $msg, $pres, Strophe } from 'react-native-strophe';
import {
  connect as stropheConnect,
  disconnect as stropheDisconnect,
  getConnection,
  isConnected,
  onConnectionStatusChange,
  type ConnectionStatus,
} from '../chatserver/stropheClient';
import type { PickerMediaItem } from '@components/design-system';
import { registerStanzaHandlers } from '../chatserver/stropheEvents';
import { buildDisplayedStanza, buildReceivedStanza } from '../chatserver/receiptStanzas';
import * as roster from '../chatserver/roster';
import {
  fetchArchivedMessages,
  fetchArchivedRoomMessages,
  type ArchivedMessage,
  type ArchivedReaction,
} from '../chatserver/messageArchive';
import {
  buildReactionStanza,
  newReactionStanzaId,
  resolveReactionTargetCreator,
} from '../chatserver/reactions';
import {
  deleteReactionsForMessages,
  deleteReactionsInRoom,
  replaceReactorReactions,
  type ReactionTarget,
} from '../database/reactionRepository';
import { reactionQueued, reactionSent } from '../store/slices/reactionsSlice';
import { resolveReplyParentId } from '../chatserver/replyParent';
import { cancelOwnGroupExit, expectOwnGroupExit, recordGroupExit } from '../chatserver/groupLeave';
import {
  createGroupRoom,
  renameGroupRoom,
  setGroupAffiliation,
  fetchGroupAffiliations,
  fetchGroupConfig,
  destroyGroupRoom,
  fetchGroupRooms,
} from '../chatserver/muclight';
import {
  insertOutgoingMessage,
  insertIncomingMessage,
  markAllReadInRoom,
  markSubmitted,
  markJewelPicked,
  markError,
  markMediaUploaded,
  getMessageBySenderMsgId,
  getMessageById,
  getUnreadMessages,
  getPendingMediaUploads,
  setStarred,
  setStarredMany,
  deleteMessage,
  deleteMessages,
  deleteAllMessagesInRoom,
  recomputeLastMessagePreview,
  getMessagesByIds as getMessagesByIdsFromDb,
  getAlbumMessages as getAlbumMessagesFromDb,
} from '../database/messageRepository';
import * as mediaUploadService from '@media/mediaUploadService';
import type { PreparedUpload } from '@media/mediaUploadService';
import {
  resetUnreadCount,
  updateLastMessagePreview,
  upsertContact,
  incrementUnreadCount,
  getContactByJid,
  getUnresolvedChatJids,
  getContactByNumber,
  getGroupContacts,
  insertBareContactIfMissing,
  isBlockedJid,
  setContactNumberIfUnset,
  getResolvedPhonebookContacts,
  attachJewelchatIdentity,
  mergePhonebookContactIntoJid,
  updateGroupName,
  updateGroupAdminFlag,
  setGroupVersion,
  deleteContact,
  clearGroupLeft,
  setArchived,
  setPinned,
} from '../database/contactRepository';
import { WELCOME_CONTACT_JID } from '../utils/contactDisplay';
import { getGroupJidsWithMembers, replaceGroupMembers } from '../database/groupMemberRepository';
import * as contactLookupApi from '../gameserver/contactLookupApi';
import { enqueueOutgoingMessage, flushPendingMessages, setSubmittedListener } from './syncService';
import { takeJewel, ensureJewelPoolReady } from './jewelPoolService';
import * as timeSyncService from './timeSyncService';
import * as catchUpCheckpoint from './catchUpCheckpoint';
import * as chatSyncTracker from './chatSyncTracker';
import * as pushService from './pushService';
import { store } from '../store';
import {
  activeConversationSet,
  connectionStatusChanged,
  typingReceived,
  presenceReceived,
  presenceCleared,
  type XmppConnectionStatus,
} from '../store/slices/chatSlice';
import { jewelPicked } from '../store/slices/gameSlice';
import {
  backfillMarkedComplete,
  rosterChangeQueued,
  rosterChangeSent,
  rosterFetched,
  rosterItemsPushed,
  type RosterChange,
} from '../store/slices/rosterSlice';
import { MSG_TYPE, type ChatMessage, type Contact } from '../types/chat';
import { MAX_JEWEL_CAPACITY, sumPickableJewels } from '../types/game';
import { sortInChatOrder } from '../utils/messageSelection';

/**
 * Orchestration layer between screens and gameserver/chatserver/db/redux.
 * Screens never import chatserver, database/*Repository, or gameserver
 * directly — they call this service, which decides what SQLite write,
 * what stanza, and what Redux dispatch a given user action implies.
 */

const CHAT_STATES_NS = 'http://jabber.org/protocol/chatstates';

type RoomListener = () => void;
const roomListeners = new Map<string, Set<RoomListener>>();
const allRoomsListeners = new Set<RoomListener>();

/** Lets useMessages re-query SQLite when a specific room's rows change. */
export function subscribeToRoom(jid: string, listener: RoomListener): () => void {
  if (!roomListeners.has(jid)) roomListeners.set(jid, new Set());
  roomListeners.get(jid)?.add(listener);
  return () => {
    roomListeners.get(jid)?.delete(listener);
  };
}

/** Lets useConversations re-query the Contact table when any room changes. */
export function subscribeToAllRooms(listener: RoomListener): () => void {
  allRoomsListeners.add(listener);
  return () => {
    allRoomsListeners.delete(listener);
  };
}

/** Refreshes every list view of the Contact table (chat list, pickers) after a change not tied to one room, e.g. a phonebook sync. */
export function notifyAllRooms(): void {
  allRoomsListeners.forEach((listener) => listener());
}

export function notifyRoom(jid: string): void {
  roomListeners.get(jid)?.forEach((listener) => listener());
  allRoomsListeners.forEach((listener) => listener());
}

// Lets syncService.ts's attemptSend trigger a UI refresh right after
// markSubmitted, the same way every other DB write in this file does —
// registered here (not a circular import) since syncService can't import
// notifyRoom back from this module.
setSubmittedListener((jid) => notifyRoom(jid));

// Maps stropheClient's transport-level status to the coarser status the UI
// cares about. connfail/authfail/conntimeout/error/disconnected all collapse
// to 'reconnecting' because stropheClient auto-retries all of them unless
// disconnect() was called explicitly (handled separately, below).
const STATUS_MAP: Record<ConnectionStatus, XmppConnectionStatus> = {
  connecting: 'connecting',
  authenticating: 'connecting',
  attached: 'connecting',
  connected: 'connected',
  disconnecting: 'disconnected',
  disconnected: 'reconnecting',
  connfail: 'reconnecting',
  authfail: 'reconnecting',
  conntimeout: 'reconnecting',
  error: 'reconnecting',
  redirect: 'connecting',
};

/** `addHandler` refs from the most recent registerStanzaHandlersForSession call. */
let stanzaHandlerRefs: unknown[] = [];
let statusUnsubscribe: (() => void) | null = null;

/**
 * Runs on EVERY transition to 'connected', not once per Connection object.
 * Strophe's `_doDisconnect` empties `connection.handlers` on every disconnect
 * (backgrounding, network drop, airplane mode), and stropheClient.connect()
 * reuses the same Connection across reconnects — so a once-per-object guard
 * left a reconnected session with no handlers at all: every incoming message,
 * receipt, chat-state and presence was received and silently dropped until
 * the process restarted. Found by the E2E suite (e2e/README.md).
 *
 * The previous refs are deleted first, so a 'connected' that arrives without
 * an intervening disconnect can't double-register (deleteHandler on a ref
 * Strophe already wiped is a no-op).
 */
function registerStanzaHandlersForSession(myJid: string): void {
  const connection = getConnection();
  if (!connection) return;

  for (const ref of stanzaHandlerRefs) connection.deleteHandler(ref);

  stanzaHandlerRefs = registerStanzaHandlers(connection, myJid, {
    onMessageStored: (message) => handleIncomingMessageStored(message),
    onReactionsChanged: (chatRoomJid) => notifyRoom(chatRoomJid),
    onTypingChanged: (chatRoomJid, isTyping) => {
      store.dispatch(typingReceived({ jid: chatRoomJid, isTyping }));
    },
    onGroupRosterChanged: (groupJid) => {
      void resolveMissingGroupName(groupJid);
      notifyRoom(groupJid);
    },
    onGroupRosterStale: (groupJid) => {
      refreshGroupMembers(groupJid).catch((error: unknown) => {
        if (__DEV__) console.log('[chatService] stale roster refresh failed:', error);
      });
    },
    onPresenceChanged: (jid, isOnline) => {
      store.dispatch(presenceReceived({ jid, isOnline, timestamp: Date.now() }));
    },
    onSubscriptionRequest: (fromJid) => {
      void handleIncomingSubscriptionRequest(fromJid);
    },
    onRosterPush: (items) => {
      store.dispatch(rosterItemsPushed(items));
    },
  });
}

/**
 * An incoming presence `subscribe` request, gated by this device's own
 * phonebook — mirrors the server-side trust model a real XMPP client
 * applies: only let someone see your presence if you actually know them.
 * `fromJid`'s node is the game server's userid (JIDs are minted as
 * `${userId}@${domain}`, see authService.ts), so `downloadContactById` maps
 * it back to a phone number without the requester needing to tell us one.
 */
async function handleIncomingSubscriptionRequest(fromJid: string): Promise<void> {
  const connection = getConnection();
  if (!connection || !isConnected()) return;

  const userId = Number(Strophe.getNodeFromJid(fromJid));
  if (!Number.isFinite(userId)) return;

  try {
    const result = await contactLookupApi.downloadContactById(userId);
    const phone = result ? Number(result.phone) : null;
    const existing =
      phone !== null && Number.isFinite(phone) ? await getContactByNumber(phone) : null;
    // The lookups above take a network round trip; the connection may have
    // dropped meanwhile, and Strophe throws on a send over a closed socket.
    if (!isConnected()) return;

    // A row alone isn't enough: a stranger who messaged us, or a contact
    // since deleted from the phonebook, has one too. Nor is a phonebook
    // contact we blocked: blocking cancels the subscription both ways.
    if (existing?.IS_PHONEBOOK_CONTACT !== 1 || existing.IS_BLOCKED === 1) {
      roster.sendPresenceUnsubscribed(connection, fromJid);
      return;
    }

    roster.sendRosterAdd(
      connection,
      fromJid,
      existing.PHONEBOOK_CONTACT_NAME ?? existing.CONTACT_NAME ?? undefined,
    );
    // Accept, and reciprocate — see the plan's "reciprocal subscribe on
    // accept" design note: accepting only lets *them* see *our* presence;
    // subscribing back is what gets this relationship to subscription='both'
    // without depending on the other side's own lazy discovery ever firing.
    roster.sendPresenceSubscribed(connection, fromJid);
    roster.sendPresenceSubscribe(connection, fromJid);

    if (result && phone !== null && (!existing.JEWELCHAT_ID || !existing.JID)) {
      await attachJewelchatIdentity({
        contactNumber: phone,
        jewelchatId: result.jewelchatId,
        jid: fromJid,
        statusMsg: result.status,
      });
    }
  } catch (error) {
    if (__DEV__) console.log('[chatService] handleIncomingSubscriptionRequest failed:', error);
  }
}

/**
 * Best-effort roster add + outgoing subscribe — no offline queue, same "a
 * screen/service calling this while disconnected sees nothing happen"
 * posture as sendTypingIndicator/the group-management functions below, since
 * this is protocol housekeeping, not a user-facing send needing a retry
 * guarantee.
 */
export function addToRosterAndSubscribe(jid: string, name?: string): void {
  const connection = getConnection();
  if (!connection || !isConnected()) return;
  roster.sendRosterAdd(connection, jid, name);
  roster.sendPresenceSubscribe(connection, jid);
}

/**
 * Roster changes the phonebook sync decided on: a number deleted from the
 * phonebook is removed from the roster, which cancels the presence
 * subscription both ways (they stop seeing our presence, we stop seeing
 * theirs); a number added back is re-added and re-subscribed. Unlike
 * addToRosterAndSubscribe, these are queued (persisted, rosterSlice) and sent
 * now if connected, else on the next `connected`, because a missed removal
 * would leave a deleted contact watching our online status indefinitely.
 */
export function queueRosterChanges(changes: { jid: string; change: RosterChange }[]): void {
  if (changes.length === 0) return;
  for (const change of changes) store.dispatch(rosterChangeQueued(change));
  flushRosterChanges();
}

/** Sends every queued roster change; a no-op while disconnected. */
export function flushRosterChanges(): void {
  const pending = store.getState().roster.pendingChanges ?? {};
  for (const [jid, change] of Object.entries(pending)) {
    const connection = getConnection();
    if (!connection || !isConnected()) return;
    try {
      if (change.op === 'remove') {
        roster.sendRosterRemove(connection, jid);
        store.dispatch(presenceCleared(jid));
      } else {
        roster.sendRosterAdd(connection, jid, change.name);
        roster.sendPresenceSubscribe(connection, jid);
      }
      store.dispatch(rosterChangeSent({ jid, change }));
    } catch (error) {
      // Strophe throws on a send over a socket that just closed: keep it queued.
      if (__DEV__) console.log('[chatService] flushRosterChanges failed:', error);
      return;
    }
  }
}

/**
 * Resolves a chat-list row for a sender we have no Contact data for beyond
 * their JID — a bare Contact row already exists for it (written the moment
 * the message arrived, see stropheEvents.ts/persistArchivedMessage), so
 * ChatListScreen shows it as "Unknown User" until this fills it in. Mirrors
 * handleIncomingSubscriptionRequest's phone-number-gated trust model, just
 * triggered by opening the chat (ChatListScreen.openConversation) instead of
 * an incoming presence subscribe request: look the JID up on the game
 * server, merge in any pre-existing phonebook-only row for that phone
 * number, and only add to the roster + subscribe if that phonebook match
 * was actually found — never for a genuine stranger.
 */
/** In-flight resolveUnknownSender calls, one per JID (see below). */
const resolvingSenders = new Map<string, Promise<void>>();

/**
 * Opening a chat from the list resolves its sender, and ChatDetailScreen does
 * too as it mounts, so two calls for the same JID used to run at once. The
 * second read the row before the first merged the phonebook entry into it,
 * then upserted that stale, nameless copy over the merge, and its own merge
 * found the phonebook row already gone. The contact ended up with a number
 * but no name and showed the unknown-sender prompt (e2e cases D20/D21/U05).
 * Concurrent calls for one JID now share a single run.
 */
export function resolveUnknownSender(jid: string): Promise<void> {
  const inFlight = resolvingSenders.get(jid);
  if (inFlight) return inFlight;
  const run = resolveUnknownSenderOnce(jid).finally(() => resolvingSenders.delete(jid));
  resolvingSenders.set(jid, run);
  return run;
}

/**
 * Resolves a 1:1 sender as soon as their message is stored, while their
 * Contact row is still the bare one the message handler inserted (no name, no
 * JEWELCHAT_ID). Without this the row stayed "Unknown User" in the chat list
 * until it was tapped, even for someone in the phonebook, because only
 * opening a chat ran resolveUnknownSender (e2e X01: the simulator listed the
 * emulator, a phonebook contact, as "Unknown User"). Still per contact and
 * only once: a resolved row has a JEWELCHAT_ID, and concurrent calls share
 * one run.
 */
export async function resolveSenderIfBare(jid: string): Promise<void> {
  try {
    const row = await getContactByJid(jid);
    if (!row || row.IS_GROUP || row.JEWELCHAT_ID || row.CONTACT_NAME || row.PHONEBOOK_CONTACT_NAME)
      return;
    await resolveUnknownSender(jid);
  } catch (error) {
    if (__DEV__) console.log('[chatService] resolveSenderIfBare failed:', error);
  }
}

/**
 * Fetches our roster's subscription states on each connect (pushes keep them
 * current while connected). profilePicService shows a photo only for someone
 * whose item is `to`/`both`. A failure keeps the last known states.
 */
async function syncRosterSubscriptions(): Promise<void> {
  const connection = getConnection();
  if (!connection || !isConnected()) return;
  try {
    store.dispatch(rosterFetched(await roster.fetchRoster(connection)));
  } catch (error) {
    if (__DEV__) console.log('[chatService] syncRosterSubscriptions failed:', error);
  }
}

/**
 * Retries every 1:1 sender whose lookup failed when their message arrived
 * (getUnresolvedChatJids), on each connect. One at a time: a backlog is
 * usually short, and it keeps a reconnect from firing a burst of requests.
 */
async function resolveUnresolvedSenders(): Promise<void> {
  try {
    for (const jid of await getUnresolvedChatJids()) {
      await resolveUnknownSender(jid);
    }
  } catch (error) {
    if (__DEV__) console.log('[chatService] resolveUnresolvedSenders failed:', error);
  }
}

async function resolveUnknownSenderOnce(jid: string): Promise<void> {
  const userId = Number(Strophe.getNodeFromJid(jid));
  if (!Number.isFinite(userId)) return;

  try {
    const result = await contactLookupApi.downloadContactById(userId);
    if (!result) return;

    // upsertContact's ON CONFLICT overwrites these, so carry over whatever the
    // row already has: a block, or a name, must survive a re-resolve.
    const existing = await getContactByJid(jid);

    // Deliberately not setting CONTACT_NAME from result.name — matches the
    // existing product rule in identityService.ts ("the game server's own
    // name field is fetched but deliberately never shown"). ON CONFLICT
    // (JID) updates the bare row in place; it does not insert a second row.
    await upsertContact({
      JEWELCHAT_ID: result.jewelchatId,
      JID: jid,
      CONTACT_NUMBER: null,
      CONTACT_NAME: existing?.CONTACT_NAME ?? null,
      PHONEBOOK_CONTACT_NAME: existing?.PHONEBOOK_CONTACT_NAME ?? null,
      IS_GROUP: 0,
      STATUS_MSG: result.status,
      IS_REGIS: 1,
      IS_GROUP_ADMIN: null,
      IS_INVITED: 0,
      IS_BLOCKED: existing?.IS_BLOCKED ?? 0,
      IS_PHONEBOOK_CONTACT: existing?.IS_PHONEBOOK_CONTACT ?? 0,
      LAST_MSG_CREATED_TIME: null,
      MSG_TYPE: null,
      MSG_TEXT: null,
      SMALL_IMAGE: null,
      IMAGE_PATH: null,
    });

    const phone = Number(result.phone);
    if (Number.isFinite(phone)) {
      await mergePhonebookContactIntoJid(jid, phone);
      const merged = await getContactByJid(jid);
      if (merged?.PHONEBOOK_CONTACT_NAME) {
        if (merged.IS_BLOCKED !== 1) addToRosterAndSubscribe(jid, merged.PHONEBOOK_CONTACT_NAME);
      } else {
        // A stranger: keep their number so the unknown-sender prompt and
        // the chat list can show it, and "Add to contacts" can pre-fill it.
        await setContactNumberIfUnset(jid, phone);
      }
    }
    notifyRoom(jid);
  } catch (error) {
    if (__DEV__) console.log('[chatService] resolveUnknownSender failed:', error);
  }
}

/**
 * One-time catch-up for contacts whose JewelChat identity was resolved
 * *before* roster/presence-subscription support existed —
 * contactSyncService.resolveContactOnTap only triggers addToRosterAndSubscribe
 * at the moment of first resolution, so anything resolved earlier needs this
 * explicit backfill. Gated by rosterSlice.backfillComplete (persisted) so it
 * only ever runs once ever, not on every reconnect — same one-shot pattern as
 * authService.refreshAchievements. Run from connect()'s own 'connected'
 * handler (not authService) so it's never racing a not-yet-established
 * connection — addToRosterAndSubscribe silently no-ops while disconnected,
 * which would otherwise let this mark itself complete having sent nothing.
 */
async function backfillRosterSubscriptions(): Promise<void> {
  if (store.getState().roster.backfillComplete) return;
  try {
    const contacts = await getResolvedPhonebookContacts();
    for (const contact of contacts) {
      if (!contact.JID) continue;
      addToRosterAndSubscribe(
        contact.JID,
        contact.CONTACT_NAME ?? contact.PHONEBOOK_CONTACT_NAME ?? undefined,
      );
    }
    store.dispatch(backfillMarkedComplete());
  } catch (error) {
    if (__DEV__) console.log('[chatService] backfillRosterSubscriptions failed:', error);
  }
}

/**
 * A group `Contact` row created from a live `#affiliations` notification
 * (stropheEvents.ts) doesn't know the room's name yet — filled in here via a
 * best-effort `#configuration` get-IQ. No-ops if the name is already set
 * (e.g. `createGroup` below already wrote the correct one, or a previous
 * call to this same function already resolved it).
 */
async function resolveMissingGroupName(groupJid: string): Promise<void> {
  const contact = await getContactByJid(groupJid);
  if (!contact || contact.CONTACT_NAME) return;
  try {
    const { roomname } = await fetchGroupConfig(groupJid);
    if (roomname) {
      await updateGroupName(groupJid, roomname);
      notifyRoom(groupJid);
    }
  } catch (error) {
    if (__DEV__) console.log('[chatService] resolveMissingGroupName failed:', error);
  }
}

async function handleIncomingMessageStored(message: ChatMessage): Promise<void> {
  if (!message.CHAT_ROOM_JID) return;
  notifyRoom(message.CHAT_ROOM_JID);
  if (!message.IS_GROUP_MSG) void resolveSenderIfBare(message.CHAT_ROOM_JID);

  // Auto-mark-read + send a <displayed/> receipt if the conversation is
  // currently open on screen — without this, a message arriving while the
  // room is already open only gets receipted the next time the screen is
  // re-entered (setActiveConversation's own markConversationRead call).
  if (store.getState().chat.activeConversationJid === message.CHAT_ROOM_JID) {
    await markConversationRead(message.CHAT_ROOM_JID);
  }
}

/**
 * Connects to the chat server. `password` is the game server refresh token
 * — the chat server authenticates SASL against the refresh token, not the
 * short-lived access token (see authService's completeAuth/restoreSession).
 */
export function connect(jid: string, password: string): void {
  if (!statusUnsubscribe) {
    catchUpCheckpoint.configureCatchUpCheckpoint(timeSyncService.recordCaughtUpChatTime);
    chatSyncTracker.configureChatSyncTracker(() => sessionLive);
    // Keeps the catch-up start point near "now" while live, so a kill or
    // crash in the foreground refetches at most this much.
    setInterval(catchUpCheckpoint.recordIfCaughtUp, catchUpCheckpoint.HEARTBEAT_MS);
    statusUnsubscribe = onConnectionStatusChange((status) => {
      store.dispatch(connectionStatusChanged(STATUS_MAP[status]));
      if (status !== 'connected') {
        if (sessionLive && !intentionalDisconnect) droppedAtMs = Date.now();
        sessionLive = false;
        catchUpCheckpoint.sessionEnded();
        return;
      }
      if (status === 'connected') {
        sessionLive = true;
        catchUpCheckpoint.sessionWentLive();
        intentionalDisconnect = false;
        registerStanzaHandlersForSession(jid);
        broadcastPresence();
        // XEP-0357 enable on every (re)connect. Idempotent (same per-install
        // node id), and it picks up a rotated FCM token. See pushService.ts.
        // Not before sign-in completes: sign-up connects right after the OTP
        // (authService.startChatWarmup), and the notification permission
        // prompt shouldn't cover the name screen. completeAuth registers then.
        if (store.getState().auth.status === 'signedIn') void pushService.ensurePushRegistered(jid);
        const dropStartedAtMs = droppedAtMs;
        droppedAtMs = null;
        // Registered now, before any await, so nothing marks the device
        // caught up while the drop's catch-up is still due.
        if (dropStartedAtMs !== null) catchUpCheckpoint.beginCatchUp();
        if (chatSyncTracker.isResyncRunning()) {
          // resyncAfterForeground syncs the clock and the room list itself
          // (once, not twice) and catches up from the checkpoint, which never
          // advances past a drop; the drop's own catch-up is kept anyway.
          if (dropStartedAtMs !== null) void catchUpAfterDrop(dropStartedAtMs);
        } else {
          // Nothing to catch up (a fresh sign-in): caught up once the clock
          // delta the checkpoint is recorded in is known. A no-op while a
          // catch-up (drop) is pending.
          void chatSyncTracker.track(
            Promise.all([
              timeSyncService.syncChatTimeDelta().then(catchUpCheckpoint.markCaughtUpIfIdle),
              syncGroupRooms().then(() =>
                dropStartedAtMs === null ? undefined : catchUpAfterDrop(dropStartedAtMs),
              ),
            ]),
          );
        }
        void backfillRosterSubscriptions();
        void syncRosterSubscriptions();
        void resolveUnresolvedSenders();
        flushRosterChanges();
        flushPendingReactions();
        // Send the read markers a chat opened while offline held back.
        const activeJid = store.getState().chat.activeConversationJid;
        if (activeJid) void markConversationRead(activeJid);
      }
    });
  }
  stropheConnect(jid, password);
}

/**
 * connect(), unless a session is already up or on its way. Sign-up connects
 * right after the OTP (authService.startChatWarmup), and completeAuth then
 * calls this, so it must not restart that session.
 */
export function connectIfIdle(jid: string, password: string): void {
  const status = store.getState().chat.connectionStatus;
  if (status === 'connected' || status === 'connecting') return;
  connect(jid, password);
}

/** Registers push now if the session is up (completeAuth, after a sign-up
 * whose session connected before sign-in finished). Otherwise the next
 * 'connected' does it. */
export function registerPushIfConnected(jid: string): void {
  if (isConnected()) void pushService.ensurePushRegistered(jid);
}

/** Chat first: resolves when the current chat sync is done (see chatSyncTracker). */
export const whenChatSynced = chatSyncTracker.whenChatSynced;

/** True between a 'connected' status and the next status change. */
let sessionLive = false;
/** Set by disconnect(): a background/logout disconnect isn't a new "drop" —
 * foreground's resyncAfterForeground does that catch-up from the recorded
 * background time instead (an earlier, still-pending drop is kept). */
let intentionalDisconnect = false;
/** App time a live session was lost unexpectedly (network drop, server
 * closing the stream), until the reconnect's catch-up takes it. */
let droppedAtMs: number | null = null;

/**
 * MAM catch-up after an unexpected drop while the app stayed in the
 * foreground (e.g. a network loss): Strophe reconnects by itself, but nothing
 * delivered during the gap is ever replayed live (no offline queue, and a
 * group message only exists in the room's archive), and the regular
 * catch-up only runs from the last *background* time, in
 * resyncAfterForeground. Found by the e2e group suite's airplane-mode step:
 * group messages sent while the phone was offline never showed up.
 */
async function catchUpAfterDrop(droppedAtAppMs: number): Promise<void> {
  // beginCatchUp ran in the 'connected' handler.
  let ok = false;
  try {
    const deltaChat = await timeSyncService.getChatServerTimeDelta();
    if (deltaChat === null) return;
    const reconnectedAtAppMs = Date.now();
    const startMs = droppedAtAppMs + deltaChat - HISTORY_START_OVERLAP_MS;
    await downloadHistorySinceBackground(startMs);
    ok = true;
    void scheduleSettledHistoryRecheck(startMs, reconnectedAtAppMs);
  } catch (error) {
    if (__DEV__) console.log('[history] catch-up after drop failed:', error);
  } finally {
    catchUpCheckpoint.endCatchUp(ok);
  }
}

/** Broadcasts available presence — called once per successful (re)connect. */
function broadcastPresence(): void {
  const connection = getConnection();
  if (!connection || !isConnected()) return;
  connection.send($pres().tree());
}

/**
 * Foreground resync: reconnects only if the connection isn't already
 * 'connected' — useAppState.ts's chatSessionReset resets connectionStatus
 * to 'disconnected' on every backgrounding, so this always reconnects after
 * a real background/foreground cycle, not just after a full disconnect.
 * broadcastPresence() double-checks the real Strophe connection object
 * itself (see isConnected()) before sending, since Redux's connectionStatus
 * is a cache that can still lag the actual socket state. Best-effort:
 * errors are logged (dev only) and swallowed so a failed resync never
 * blocks the UI.
 */
export function resyncAfterForeground(jid: string, password: string): Promise<void> {
  // Tracked synchronously, before connecting, so the 'connected' handler
  // sees it and leaves the time/room sync to this resync.
  return chatSyncTracker.track(runResync(jid, password), 'resync');
}

async function runResync(jid: string, password: string): Promise<void> {
  // Taken before reconnecting, so the re-check window always covers the
  // reconnect gap even if the steps below (first catch-up included) are slow.
  const resyncStartedAtMs = Date.now();
  // Before connecting: the 'connected' handler must not mark the device
  // caught up while this catch-up is still due.
  catchUpCheckpoint.beginCatchUp();
  let ok = false;
  try {
    if (store.getState().chat.connectionStatus !== 'connected') {
      await connectAndWait(jid, password);
    } else {
      broadcastPresence();
    }
    // Explicit, direct resend of anything still IS_SUBMITTED=0 — the only
    // recovery path for a message whose self-echo was missed (no timeout
    // fallback, see syncService.ts's attemptSend). Not relied upon solely
    // via the indirect onConnectionStatusChange→flushPendingMessages chain:
    // that only fires on an actual transition to 'connected', and its
    // listener only exists once this process has sent something.
    await flushPendingMessages();
    await timeSyncService.syncChatTimeDelta();
    void resumePendingMediaUploads();
    // Rooms first: the catch-up below only queries rooms already known
    // locally, so a group this account was added to while backgrounded
    // (its live invite missed) would otherwise never get its messages
    // fetched, and the chat list hides a group with no messages. Found by
    // the e2e group suite, with the phone's screen timing out between steps.
    await syncGroupRooms();
    const historyStartMs = await downloadHistorySinceBackground();
    ok = true;
    void scheduleSettledHistoryRecheck(historyStartMs, resyncStartedAtMs);
  } catch (error) {
    if (__DEV__) {
      console.log('[chatService] resyncAfterForeground failed:', error);
    }
  } finally {
    catchUpCheckpoint.endCatchUp(ok);
  }
}

/**
 * Reconciles local group `Contact` rows against the server's `disco#items`
 * room list — the source of truth for "which rooms is this account actually
 * still in." Catches renames/removals/destructions that happened while this
 * device was offline (no live notification to replay), mirroring
 * ChatServerConf/xmpp/app.js's own `refreshMucRooms`. Best-effort, matching
 * every other step in resyncAfterForeground/connect's status-change handler.
 * Exported for tests only.
 */
export async function syncGroupRooms(): Promise<void> {
  try {
    const serverRooms = await fetchGroupRooms();
    const serverJids = new Set(serverRooms.map((room) => room.jid));

    const localGroups = await getGroupContacts();
    const localJids = new Set(localGroups.map((contact) => contact.JID));

    for (const room of serverRooms) {
      if (!localJids.has(room.jid)) {
        await upsertContact({
          JEWELCHAT_ID: null,
          JID: room.jid,
          CONTACT_NUMBER: null,
          CONTACT_NAME: room.name,
          PHONEBOOK_CONTACT_NAME: null,
          IS_GROUP: 1,
          STATUS_MSG: null,
          IS_REGIS: 1,
          IS_GROUP_ADMIN: null,
          IS_INVITED: 0,
          IS_BLOCKED: 0,
          IS_PHONEBOOK_CONTACT: 0,
          LAST_MSG_CREATED_TIME: null,
          MSG_TYPE: null,
          MSG_TEXT: null,
          SMALL_IMAGE: null,
          IMAGE_PATH: null,
        });
        // A message from this room can be stored before its row exists (it
        // arrived during the reconnect, before this list came back), and then
        // its preview update had no row to write to. Without a preview the
        // chat list hides the row (e2e G01 run on a reconnecting app).
        await recomputeLastMessagePreview(room.jid);
      } else {
        const existing = localGroups.find((contact) => contact.JID === room.jid);
        if (room.name && existing && existing.CONTACT_NAME !== room.name) {
          await updateGroupName(room.jid, room.name);
        }
        // Re-added while offline to a room we had left.
        if (existing?.IS_GROUP_LEFT === 1) await clearGroupLeft(room.jid);
      }
      notifyRoom(room.jid);
    }

    // Rooms we're no longer in (left, removed or deleted while offline) stay
    // listed, read-only, instead of disappearing (chatserver/groupLeave.ts).
    for (const contact of localGroups) {
      if (contact.JID && !serverJids.has(contact.JID) && contact.IS_GROUP_LEFT !== 1) {
        await recordGroupExit(contact.JID);
        notifyRoom(contact.JID);
      }
    }

    await refreshStaleGroupRosters(serverRooms, localGroups);
  } catch (error) {
    if (__DEV__) console.log('[chatService] syncGroupRooms failed:', error);
  }
}

/**
 * Member lists are needed for group ticks (a message is delivered/read once
 * every other member acked) and Message info's "Remaining". Downloading every
 * group's list on each connect would be wasteful, so only a room whose
 * version (listed per room in the disco#items above) differs from the one our
 * stored roster matches, or with no roster stored, is fetched, one at a time.
 * On a normal reconnect that is none. Exported for tests.
 */
export async function refreshStaleGroupRosters(
  serverRooms: { jid: string; version: string | null }[],
  localGroups: Pick<Contact, 'JID' | 'GROUP_VERSION'>[],
): Promise<void> {
  const withMembers = await getGroupJidsWithMembers();
  const storedVersion = new Map(localGroups.map((c) => [c.JID, c.GROUP_VERSION]));
  for (const room of serverRooms) {
    // A room listed without a version (not seen on this server) is fetched
    // only when nothing is stored, rather than on every connect.
    const stale =
      !withMembers.has(room.jid) ||
      (room.version !== null && storedVersion.get(room.jid) !== room.version);
    if (!stale) continue;
    try {
      await refreshGroupMembers(room.jid);
    } catch (error) {
      if (__DEV__) console.log('[chatService] roster refresh failed for %s:', room.jid, error);
    }
  }
}

/**
 * The catch-up starts this long before the recorded background time. A
 * message the server delivered to the old session in its last moments (just
 * before the app recorded that time and the socket closed) is never
 * processed live, and its archive timestamp is slightly *earlier* than the
 * recorded time, so a catch-up starting exactly there skips it. Found by e2e
 * flow 09-reconnect. The overlap is cheap: persistArchivedMessage dedups by
 * SENDER_MSG_ID.
 */
const HISTORY_START_OVERLAP_MS = 5_000;
/** The second catch-up only covers this much time before the reconnect. */
const HISTORY_RECHECK_WINDOW_MS = 10_000;
/** How long to wait before re-checking, so the server's archive has settled. */
const HISTORY_RECHECK_DELAY_MS = 3_000;

/**
 * Runs a small second MAM catch-up a few seconds after a reconnect, covering
 * only HISTORY_RECHECK_WINDOW_MS before the resync started (never earlier
 * than the first catch-up's own start) up to now.
 *
 * Why: the server has no offline queue (`mod_offline_stub`, see
 * ChatServerConf/CLAUDE.md), so a message that arrives in the ~100 ms
 * between the old session closing and the new one sending its initial
 * presence is never delivered live; it only exists in the MAM archive. The
 * first catch-up runs right after login and can query before the server has
 * written that message to the archive, so it finds nothing. Re-querying
 * once the archive has settled picks it up. The window is deliberately
 * short: that race only happens around the reconnect itself, and re-fetching
 * the whole time spent in the background could mean hundreds of messages.
 * Repeats are harmless: persistArchivedMessage dedups by SENDER_MSG_ID.
 * Found by e2e flow 02-receive-message once PLAIN login made reconnects fast.
 */
async function scheduleSettledHistoryRecheck(
  startMs: number | null,
  resyncStartedAtMs: number,
): Promise<void> {
  if (startMs === null) return;
  const deltaChat = await timeSyncService.getChatServerTimeDelta();
  if (deltaChat === null) return;
  const reconnectedAtMs = resyncStartedAtMs + deltaChat;
  const windowStartMs = Math.max(startMs, reconnectedAtMs - HISTORY_RECHECK_WINDOW_MS);

  setTimeout(() => {
    downloadHistorySinceBackground(windowStartMs).catch((error) => {
      if (__DEV__) console.log('[history] settled re-check failed:', error);
    });
  }, HISTORY_RECHECK_DELAY_MS);
}

/**
 * Downloads whatever arrived in the account's MAM archive since this device
 * was last known to be caught up (timeSyncService.getCaughtUpChatTime, kept
 * by catchUpCheckpoint.ts) and merges it into local SQLite. No-op if no
 * checkpoint was ever recorded on this sign-in (startMs null) or there's no
 * session JID.
 * Queries the account's own (1-1) archive plus every known group room's own
 * archive individually — MAM has no single "all my rooms" query, so each
 * local group Contact gets its own `to`-addressed request. One room's query
 * failing (e.g. it was destroyed, or the server rejects a non-occupant) is
 * best-effort and must not block backfill for every other conversation.
 * `fromMs` overrides the start (used by scheduleSettledHistoryRecheck);
 * returns the start actually used, or null if nothing was queried.
 */
async function downloadHistorySinceBackground(fromMs?: number): Promise<number | null> {
  let startMs = fromMs ?? null;
  if (startMs === null) {
    const caughtUpAtMs = await timeSyncService.getCaughtUpChatTime();
    startMs = caughtUpAtMs === null ? null : caughtUpAtMs - HISTORY_START_OVERLAP_MS;
  }
  const myJid = store.getState().auth.jid;
  if (startMs === null || !myJid) return null;

  const archived: ArchivedMessage[] = [];
  const archivedReactions: ArchivedReaction[] = [];
  const onReaction = (reaction: ArchivedReaction) => archivedReactions.push(reaction);
  await fetchArchivedMessages(startMs, myJid, (message) => archived.push(message), onReaction);

  const groups = await getGroupContacts();
  for (const group of groups) {
    if (!group.JID) continue;
    try {
      await fetchArchivedRoomMessages(
        startMs,
        group.JID,
        myJid,
        (message) => archived.push(message),
        onReaction,
      );
    } catch (error) {
      if (__DEV__) console.log(`[history] room MAM query failed for ${group.JID}:`, error);
    }
  }

  const touchedRooms = new Set<string>();
  for (const message of archived) {
    if (await persistArchivedMessage(message, myJid)) touchedRooms.add(message.chatRoomJid);
  }
  // In archive order, so each reactor ends on their latest set.
  for (const reaction of archivedReactions) {
    if (await persistArchivedReaction(reaction, myJid)) touchedRooms.add(reaction.chatRoomJid);
  }
  touchedRooms.forEach((roomJid) => notifyRoom(roomJid));
  // Caught-up messages land in the open chat without passing through
  // handleIncomingMessageStored, so mark them read (and send the marker) here.
  const activeJid = store.getState().chat.activeConversationJid;
  if (activeJid && touchedRooms.has(activeJid)) await markConversationRead(activeJid);

  if (__DEV__) {
    console.log(`[history] since ${startMs}: ${archived.length} archived message(s) found`);
  }
  return startMs;
}

/**
 * Applies one archived reaction (see reactions.ts). Our own are skipped: they
 * were stored when we made them, and replaying an older one from the overlap
 * window would undo a newer change still waiting in the outbox.
 */
async function persistArchivedReaction(
  reaction: ArchivedReaction,
  myJid: string,
): Promise<boolean> {
  if (reaction.reactorJid.toLowerCase() === myJid.toLowerCase()) return false;
  if (!reaction.isGroupMsg && (await isBlockedJid(reaction.chatRoomJid))) return false;
  const targetCreatorJid = await resolveReactionTargetCreator({
    chatRoomJid: reaction.chatRoomJid,
    isGroupMsg: reaction.isGroupMsg,
    myJid,
    payload: reaction.reaction,
  });
  if (!targetCreatorJid) return false;
  await replaceReactorReactions({
    chatRoomJid: reaction.chatRoomJid,
    senderMsgId: reaction.reaction.targetId,
    targetCreatorJid,
    isGroupMsg: reaction.isGroupMsg,
    reactorJid: reaction.reactorJid,
    reactorName: null,
    emojis: reaction.reaction.emojis,
    reactedTime: reaction.timestampMs,
  });
  return true;
}

/**
 * Returns true if this call changed local state (newly inserted, or an
 * existing own row got reconciled — see the group self-reflection check
 * below) — false if it was a pure no-op dedup hit.
 */
async function persistArchivedMessage(message: ArchivedMessage, myJid: string): Promise<boolean> {
  // Our own group messages are stored locally under CREATOR_JID = myJid
  // (bare — see sendTextMessage), never under the full room/nickname JID
  // MAM returns them as. Mirrors stropheEvents.ts's live self-reflection
  // check: reconcile against that row instead of falling through to the
  // generic dedup lookup below, which would miss it (different CREATOR_JID)
  // and insert a duplicate copy of a message we already have.
  const isOwnGroupMessage =
    message.isGroupMsg && Strophe.getResourceFromJid(message.creatorJid) === myJid;
  if (isOwnGroupMessage) {
    const ownRow = await getMessageBySenderMsgId(message.chatRoomJid, myJid, message.senderMsgId);
    if (ownRow) {
      if (!ownRow.IS_SUBMITTED) await markSubmitted(ownRow._ID, message.timestampMs);
      return true;
    }
  }

  const existing = await getMessageBySenderMsgId(
    message.chatRoomJid,
    message.creatorJid,
    message.senderMsgId,
  );
  if (existing) return false;

  const isOwnSentMessage = isOwnGroupMessage || message.creatorJid === myJid;

  // Same gap as stropheEvents.ts's live handleMessageStanza: a backfilled
  // 1:1 message for a JID with no Contact row would insert into ChatMessage
  // fine but leave incrementUnreadCount/updateLastMessagePreview below as
  // silent no-ops, making it invisible to the Contact-only chat list.
  // insertBareContactIfMissing (a single `ON CONFLICT DO NOTHING` INSERT) is
  // used instead of a read-first check for the same reason as in
  // stropheEvents.ts — one round trip, never overwrites a known contact.
  if (!message.isGroupMsg) {
    // Device-side block (see unknownSenderService.ts): never store a
    // blocked peer's backfilled messages.
    if (!isOwnSentMessage && (await isBlockedJid(message.chatRoomJid))) return false;
    await insertBareContactIfMissing(message.chatRoomJid);
    void resolveSenderIfBare(message.chatRoomJid);
  }

  const jewel = isOwnSentMessage ? null : takeJewel();
  // Same resolution as live receive. The archive returns a room's (and the
  // 1:1 archive's) messages oldest first and they're stored in that order, so
  // a parent sent in the same gap is already stored when its reply comes.
  const replyParentLocalId = await resolveReplyParentId({
    chatRoomJid: message.chatRoomJid,
    isGroupMsg: message.isGroupMsg,
    myJid,
    reply: message.replyTo,
  });

  await insertIncomingMessage({
    IS_GROUP_MSG: message.isGroupMsg ? 1 : 0,
    MSG_TYPE: message.msgType,
    CREATED_DATE: new Date(message.timestampMs).toISOString().slice(0, 10),
    CREATED_TIME: message.timestampMs,
    CHAT_ROOM_JID: message.chatRoomJid,
    CREATOR_JID: message.creatorJid,
    SENDER_NAME: message.senderName,
    SENDER_MSG_ID: message.senderMsgId,
    IS_READ: isOwnSentMessage ? 1 : 0, // your own already-sent message isn't "unread" to you
    TIME_READ: null,
    IS_DELIVERED: 1,
    TIME_DELIVERED: message.timestampMs,
    TIME_CREATED: message.timestampMs,
    IS_ERROR: 0,
    JEWEL_TYPE: jewel?.jeweltypeId ?? null,
    JEWEL_CODE: jewel?.code ?? null,
    IS_JEWEL_PICKED: 0,
    MSG_TEXT: message.msgText,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: message.mediaLink,
    MEDIA_CLOUD_THUMBNAIL: message.mediaThumbnail,
    IS_REPLY: replyParentLocalId ? 1 : 0,
    REPLY_PARENT: replyParentLocalId,
    IS_FORWARD: message.isForwarded ? 1 : 0,
    MEDIA_WIDTH: null,
    MEDIA_HEIGHT: null,
    MEDIA_DURATION_MS: message.mediaDurationMs,
    MEDIA_SIZE_BYTES: null,
    MEDIA_MIME: null,
    MEDIA_CAPTION: message.mediaCaption,
    MEDIA_GROUP_ID: message.mediaGroup?.id ?? null,
    MEDIA_GROUP_INDEX: message.mediaGroup?.index ?? null,
  });

  if (!isOwnSentMessage) await incrementUnreadCount(message.chatRoomJid);

  // Matches stropheEvents.ts's live receipt behavior — a backfilled peer
  // message hasn't been receipted yet (the live receive path that normally
  // sends this never ran while we were backgrounded), so without this the
  // sender's own device stays stuck showing "sent" forever even though
  // we've now actually pulled the message down. Group messages are receipted
  // directly to the real sender (the resource embedded in creatorJid — see
  // the load-bearing protocol fact in the group-receipts plan), not the room.
  if (!isOwnSentMessage && isConnected()) {
    const receiptTo = message.isGroupMsg
      ? Strophe.getResourceFromJid(message.creatorJid)
      : message.chatRoomJid;
    if (receiptTo) {
      getConnection()?.send(buildReceivedStanza(receiptTo, message.senderMsgId).tree());
    }
  }

  await updateLastMessagePreview(message.chatRoomJid, {
    msgText: message.msgText,
    msgType: message.msgType,
    createdTime: message.timestampMs,
  });
  return true;
}

/** Like connect(), but resolves once status hits 'connected' (or rejects after timeoutMs). */
function connectAndWait(jid: string, password: string, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error('connectAndWait: timed out waiting for connected status'));
    }, timeoutMs);
    const unsubscribe = onConnectionStatusChange((status) => {
      if (status === 'connected') {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
    connect(jid, password);
  });
}

export function disconnect(): void {
  intentionalDisconnect = true;
  // A pending drop (droppedAtMs) is kept: if the app is backgrounded while
  // still offline, the foreground catch-up starts at the background time and
  // would skip everything from the drop until then. The next 'connected'
  // runs the drop's catch-up too (repeats are deduped). Logout clears it.
  catchUpCheckpoint.sessionEnded();
  stropheDisconnect();
  store.dispatch(connectionStatusChanged('disconnected'));
}

const WELCOME_CONTACT_NUMBER = 910000000000;
const WELCOME_CONTACT_NAME = 'Team Jewel Chat';
const WELCOME_MESSAGES = [
  'Welcome to Jewel Chat!',
  "This is your Team Jewel Chat inbox — we'll use it to share updates and tips.",
  "You can message your contacts, react to messages, and see when they're typing.",
  'Your chats are stored securely on this device.',
  'If you ever need help, just reach out here.',
];

/**
 * Seeds the first-run "Team Jewel Chat" welcome conversation. Idempotent —
 * upsertContact (UNIQUE JID) and insertIncomingMessage (INSERT OR IGNORE on
 * the same SENDER_MSG_IDs every call) make a repeat call from completeAuth a
 * safe no-op, so no separate "already seeded" guard is needed.
 *
 * Primes the jewel pool (awaited, unlike the normal reactive/fire-and-forget
 * refill — see jewelPoolService.ensureJewelPoolReady) before seeding, so these
 * messages carry real server-issued jewels on the very first run rather than
 * racing a background fetch: the user's first look at the chat tab should
 * already show jeweled welcome messages, not bare ones that gain jewels later.
 */
export async function seedWelcomeContact(): Promise<void> {
  await upsertContact({
    JEWELCHAT_ID: 1,
    JID: WELCOME_CONTACT_JID,
    CONTACT_NUMBER: WELCOME_CONTACT_NUMBER,
    CONTACT_NAME: WELCOME_CONTACT_NAME,
    PHONEBOOK_CONTACT_NAME: WELCOME_CONTACT_NAME,
    IS_GROUP: 0,
    STATUS_MSG: null,
    IS_REGIS: 1,
    IS_GROUP_ADMIN: null,
    IS_INVITED: 0,
    IS_BLOCKED: 0,
    IS_PHONEBOOK_CONTACT: 0,
    LAST_MSG_CREATED_TIME: null,
    MSG_TYPE: null,
    MSG_TEXT: null,
    SMALL_IMAGE: null,
    IMAGE_PATH: null,
  });

  // Awaited so the pool has real jewels to draw from before the loop below
  // starts taking from it — see this function's doc comment.
  await ensureJewelPoolReady();

  let lastCreatedTime = Date.now();
  for (let i = 0; i < WELCOME_MESSAGES.length; i += 1) {
    const createdTime = Date.now() + i;
    const text = WELCOME_MESSAGES[i] ?? '';
    const jewel = takeJewel();
    // Sequential awaits (not Promise.all): insertIncomingMessage computes
    // SEQUENCE from MAX(SEQUENCE) per call, so this keeps the 5 seed
    // messages in ascending order.
    await insertIncomingMessage({
      IS_GROUP_MSG: 0,
      MSG_TYPE: 0,
      CREATED_DATE: new Date(createdTime).toISOString().slice(0, 10),
      CREATED_TIME: createdTime,
      CHAT_ROOM_JID: WELCOME_CONTACT_JID,
      CREATOR_JID: WELCOME_CONTACT_JID,
      SENDER_NAME: WELCOME_CONTACT_NAME,
      SENDER_MSG_ID: `welcome-seed-${i + 1}`,
      IS_READ: 0,
      TIME_READ: null,
      IS_DELIVERED: 1,
      TIME_DELIVERED: createdTime,
      TIME_CREATED: createdTime,
      IS_ERROR: 0,
      JEWEL_TYPE: jewel?.jeweltypeId ?? null,
      JEWEL_CODE: jewel?.code ?? null,
      IS_JEWEL_PICKED: 0,
      MSG_TEXT: text,
      MEDIA_UPLOADED: 0,
      MEDIA_CLOUD: null,
      MEDIA_CLOUD_THUMBNAIL: null,
      IS_REPLY: 0,
      REPLY_PARENT: null,
      IS_FORWARD: 0,
      MEDIA_WIDTH: null,
      MEDIA_HEIGHT: null,
      MEDIA_DURATION_MS: null,
      MEDIA_SIZE_BYTES: null,
      MEDIA_MIME: null,
    });
    await incrementUnreadCount(WELCOME_CONTACT_JID);
    lastCreatedTime = createdTime;
  }

  await updateLastMessagePreview(WELCOME_CONTACT_JID, {
    msgText: WELCOME_MESSAGES[WELCOME_MESSAGES.length - 1] ?? null,
    msgType: 0,
    createdTime: lastCreatedTime,
  });
  notifyRoom(WELCOME_CONTACT_JID);
}

/**
 * The chat screen that is mounted, kept apart from Redux's
 * activeConversationJid. Backgrounding clears that (chatSessionReset) while
 * the screen stays mounted, so without this the chat you return to would
 * never be marked read and no read receipt would go out.
 */
let mountedConversationJid: string | null = null;

export function setActiveConversation(jid: string | null): void {
  mountedConversationJid = jid;
  store.dispatch(activeConversationSet(jid));
  if (jid) {
    void markConversationRead(jid);
    void pushService.dismissNotificationsForConversation(jid);
  }
}

/**
 * On return from background: makes the still-mounted chat screen the active
 * conversation again and marks it read. Messages that arrive during the
 * reconnect are then marked read as they're stored, and the `connected`
 * handler sends the markers once the session is up.
 */
export function restoreActiveConversation(): void {
  if (mountedConversationJid && !store.getState().chat.activeConversationJid) {
    setActiveConversation(mountedConversationJid);
  }
}

/**
 * Display name for a conversation, from the local Contact row. Used by a
 * notification tap, since the FCM payload can't always carry a name: the
 * server doesn't know group names, and 1:1 names there are profile names,
 * not your phonebook name for them.
 */
export async function getConversationTitle(chatRoomJid: string): Promise<string | null> {
  const contact = await getContactByJid(chatRoomJid);
  return contact?.PHONEBOOK_CONTACT_NAME ?? contact?.CONTACT_NAME ?? null;
}

/**
 * Sign-out teardown for the chat side. Removes this device's push
 * subscription first, while the connection is still up, then disconnects.
 */
export async function teardownForLogout(): Promise<void> {
  await pushService.unregisterPush();
  droppedAtMs = null; // the next session is a fresh login, nothing to catch up
  disconnect();
  catchUpCheckpoint.resetCatchUpCheckpoint();
  // Otherwise the next account on this device would start its catch-up
  // from this one's last checkpoint.
  await timeSyncService.clearCaughtUpChatTime().catch(() => {});
}

/** Going to the background: records the catch-up start point if this device
 * is caught up (otherwise the next catch-up starts from the older point, so a
 * catch-up cut short by backgrounding isn't skipped). Call before disconnect(). */
export function recordCaughtUpPoint(): void {
  catchUpCheckpoint.recordIfCaughtUp();
}

/**
 * Marks a room read locally, then sends one <displayed/> marker per
 * distinct sender among what was just marked read — per XEP-0333, one
 * marker implies "displayed, and everything before it too" for that
 * sender's thread, so only the latest per sender needs one. For 1-1 this is
 * always exactly one sender (the peer), matching the prior behavior; a group
 * room can have several, each unicast directly to that member (not the
 * room) — same routing as the delivered receipt.
 */
export async function markConversationRead(chatRoomJid: string): Promise<void> {
  const myJid = store.getState().auth.jid;
  if (!myJid) return;

  // Offline (e.g. a chat opened from a notification before the reconnect
  // finishes): leave everything unread. Marking it read here would mean the
  // <displayed/> markers are never sent, so the sender never sees the blue
  // ticks. The 'connected' handler runs this again for the open chat.
  const connection = getConnection();
  if (!connection || !isConnected()) return;

  const unread = await getUnreadMessages(chatRoomJid, myJid);
  const latestBySender = new Map<string, ChatMessage>();
  for (const msg of unread) {
    if (!msg.CREATOR_JID || !msg.SENDER_MSG_ID) continue;
    const current = latestBySender.get(msg.CREATOR_JID);
    if (!current || msg.SEQUENCE > current.SEQUENCE) latestBySender.set(msg.CREATOR_JID, msg);
  }
  for (const msg of latestBySender.values()) {
    const to = msg.IS_GROUP_MSG
      ? Strophe.getResourceFromJid(msg.CREATOR_JID as string)
      : chatRoomJid;
    if (to && msg.SENDER_MSG_ID)
      connection.send(buildDisplayedStanza(to, msg.SENDER_MSG_ID).tree());
  }

  await markAllReadInRoom(chatRoomJid, myJid, Date.now());
  await resetUnreadCount(chatRoomJid);
  notifyRoom(chatRoomJid);
}

/**
 * Picks a message's jewel: queues it in Redux's game.pickedJewels (flushed
 * later via authService.flushPickedJewels -> POST /bulkPickJewelVerified) and
 * persists IS_JEWEL_PICKED so it never resurfaces, even across reloads.
 * Re-checks the MAX_JEWEL_CAPACITY cap defensively — the UI (useCanPickJewel)
 * already gates the press, this is just a race-safety backstop.
 */
export async function pickJewel(message: ChatMessage): Promise<void> {
  if (!message.JEWEL_TYPE || !message.JEWEL_CODE || !message.CHAT_ROOM_JID) return;
  const game = store.getState().game;
  const totalOwned = sumPickableJewels(game.jewels);
  if (totalOwned + (game.pickedJewels ?? []).length >= MAX_JEWEL_CAPACITY) return;

  store.dispatch(jewelPicked({ type: message.JEWEL_TYPE, code: message.JEWEL_CODE }));
  await markJewelPicked(message._ID, true);
  notifyRoom(message.CHAT_ROOM_JID);
}

/**
 * Copies `message` into each target room — see forwardMessages, which this
 * is the one-message case of.
 */
export function forwardMessage(message: ChatMessage, targetJids: string[]): Promise<void> {
  return forwardMessages([message], targetJids);
}

/**
 * Copies `messages` into each target room as brand-new outgoing rows
 * (IS_FORWARD: 1, no reply context — forwarding drops it, standard chat-app
 * behavior) and sends them through the normal enqueueOutgoingMessage/
 * attemptSend path. Copies the full media-metadata set (not just the
 * link/thumbnail) so a forwarded voice note keeps its duration and a
 * forwarded image/video keeps its dimensions — deliberately does NOT go
 * through sendImageMessage/sendVoiceMessage etc., since the media is
 * already hosted (MEDIA_CLOUD) and must not be re-uploaded.
 *
 * Order: a selection arrives in tap order, so it is sorted into chat order
 * first, and each row is inserted (which assigns its SEQUENCE) and enqueued
 * one at a time. syncService sends its queue serially, so every target
 * receives the messages in the order they appeared in the source chat.
 * The target's chat-list preview is written once, from the last message.
 */
/** An album's key in its room: an album id is only unique per sender. */
function albumKey(message: ChatMessage): string | null {
  return message.MEDIA_GROUP_ID ? `${message.CREATOR_JID ?? ''}|${message.MEDIA_GROUP_ID}` : null;
}

export function forwardMessages(messages: ChatMessage[], targetJids: string[]): Promise<void> {
  return copyMessagesTo(messages, targetJids, { forwarded: true });
}

/**
 * Sends copies of photos/videos (or any messages) again as our own new
 * messages, without the "Forwarded" label: the media viewer's Send again.
 * The S3 key is reused, so nothing is uploaded twice.
 */
export function sendMessagesAgain(messages: ChatMessage[], targetJid: string): Promise<void> {
  return copyMessagesTo(messages, [targetJid], { forwarded: false });
}

/** Rows by local `_ID` for the media viewer and album screen, in the order given. */
export function getMessagesByIds(ids: number[]): Promise<ChatMessage[]> {
  return getMessagesByIdsFromDb(ids);
}

/** Every photo/video of one album, in album order. */
export function getAlbumMessages(
  chatRoomJid: string,
  creatorJid: string,
  mediaGroupId: string,
): Promise<ChatMessage[]> {
  return getAlbumMessagesFromDb(chatRoomJid, creatorJid, mediaGroupId);
}

async function copyMessagesTo(
  messages: ChatMessage[],
  targetJids: string[],
  options: { forwarded: boolean },
): Promise<void> {
  const myJid = store.getState().auth.jid;
  if (!myJid || messages.length === 0) return;
  const ordered = sortInChatOrder(messages.filter((m) => m.MSG_TYPE !== MSG_TYPE.SYSTEM));
  if (ordered.length === 0) return;

  // Album items forwarded together stay an album in each target, under a new
  // id (an album id is the sender's, and we are the sender now); a lone item
  // picked out of an album goes as a plain photo/video.
  const albumSizes = new Map<string, number>();
  for (const message of ordered) {
    const key = albumKey(message);
    if (key) albumSizes.set(key, (albumSizes.get(key) ?? 0) + 1);
  }

  for (const targetJid of targetJids) {
    const targetContact = await getContactByJid(targetJid);
    const isGroupMsg = targetContact?.IS_GROUP === 1;
    let last: { message: ChatMessage; createdTime: number } | null = null;
    const targetAlbums = new Map<string, { id: string; next: number }>();
    for (const message of ordered) {
      const now = Date.now();
      const key = albumKey(message);
      let album: { id: string; index: number } | null = null;
      if (key && (albumSizes.get(key) ?? 0) > 1) {
        const entry = targetAlbums.get(key) ?? { id: newMediaGroupId(), next: 0 };
        album = { id: entry.id, index: entry.next };
        entry.next += 1;
        targetAlbums.set(key, entry);
      }
      const forwarded = await insertOutgoingMessage({
        IS_GROUP_MSG: isGroupMsg ? 1 : 0,
        MSG_TYPE: message.MSG_TYPE,
        CREATED_DATE: new Date(now).toISOString().slice(0, 10),
        CREATED_TIME: now,
        CHAT_ROOM_JID: targetJid,
        CREATOR_JID: myJid,
        SENDER_NAME: null,
        TIME_CREATED: now,
        JEWEL_TYPE: null,
        JEWEL_CODE: null,
        IS_JEWEL_PICKED: 0,
        MSG_TEXT: message.MSG_TEXT,
        MEDIA_UPLOADED: message.MEDIA_UPLOADED,
        MEDIA_CLOUD: message.MEDIA_CLOUD,
        MEDIA_CLOUD_THUMBNAIL: message.MEDIA_CLOUD_THUMBNAIL,
        IS_REPLY: 0,
        REPLY_PARENT: null,
        IS_FORWARD: options.forwarded ? 1 : 0,
        MEDIA_WIDTH: message.MEDIA_WIDTH,
        MEDIA_HEIGHT: message.MEDIA_HEIGHT,
        MEDIA_DURATION_MS: message.MEDIA_DURATION_MS,
        MEDIA_SIZE_BYTES: message.MEDIA_SIZE_BYTES,
        MEDIA_MIME: message.MEDIA_MIME,
        MEDIA_CAPTION: message.MEDIA_CAPTION ?? null,
        MEDIA_GROUP_ID: album?.id ?? null,
        MEDIA_GROUP_INDEX: album?.index ?? null,
      });
      enqueueOutgoingMessage(forwarded);
      last = { message, createdTime: now };
    }

    if (last) {
      await updateLastMessagePreview(targetJid, {
        msgText: last.message.MSG_TEXT,
        msgType: last.message.MSG_TYPE,
        createdTime: last.createdTime,
      });
    }
    notifyRoom(targetJid);
  }
}

export async function setConversationArchived(jid: string, archived: boolean): Promise<void> {
  await setArchived(jid, archived);
  notifyRoom(jid);
}

export async function setConversationPinned(jid: string, pinned: boolean): Promise<void> {
  await setPinned(jid, pinned);
  notifyRoom(jid);
}

/**
 * Local-only ("for me") conversation clear — deletes message history and
 * clears the chat-list preview, but (deliberately, unlike deleteContact)
 * leaves the Contact row itself intact, so the conversation reappears
 * normally — with no earlier history — the moment a new message is sent or
 * received, same as any contact with no LAST_MSG_CREATED_TIME yet. Distinct
 * from "Leave group" (GroupInfoScreen), which is server-side and explicit.
 * The one exception is a group we're no longer in: nothing can arrive in it
 * again, and every group row is listed, so its row goes too.
 */
export async function deleteConversation(jid: string): Promise<void> {
  const contact = await getContactByJid(jid);
  await deleteAllMessagesInRoom(jid);
  await deleteReactionsInRoom(jid);
  if (contact?.IS_GROUP === 1 && contact.IS_GROUP_LEFT === 1) {
    await deleteContact(jid);
  } else {
    await recomputeLastMessagePreview(jid);
  }
  notifyRoom(jid);
}

export async function toggleMessageStar(message: ChatMessage): Promise<void> {
  await setStarred(message._ID, !message.IS_STARRED);
  if (message.CHAT_ROOM_JID) notifyRoom(message.CHAT_ROOM_JID);
}

/**
 * Bulk star/unstar for a multi-select: one UPDATE, then one refresh per room
 * touched (a selection is always from one chat today, but nothing here
 * relies on that).
 */
export async function setMessagesStarred(messages: ChatMessage[], starred: boolean): Promise<void> {
  if (messages.length === 0) return;
  await setStarredMany(
    messages.map((m) => m._ID),
    starred,
  );
  roomsOf(messages).forEach((jid) => notifyRoom(jid));
}

/**
 * Local-only ("for me") delete — no retraction stanza, available for both
 * our own and others' messages. Must recompute the room's chat-list preview
 * afterward: deleteMessage alone would leave Contact's MSG_TEXT/MSG_TYPE/
 * LAST_MSG_CREATED_TIME pointing at a row that no longer exists if it
 * happened to be the newest one in the room.
 */
export async function deleteMessageForMe(message: ChatMessage): Promise<void> {
  await deleteMessage(message._ID);
  await deleteReactionsForMessages(reactionTargetsOf([message]));
  if (message.CHAT_ROOM_JID) {
    await recomputeLastMessagePreview(message.CHAT_ROOM_JID);
    notifyRoom(message.CHAT_ROOM_JID);
  }
}

/**
 * Bulk "delete for me" for a multi-select — our own and others' messages
 * alike, local-only like deleteMessageForMe. One DELETE for all rows, then
 * the chat-list preview is recomputed and the room refreshed once per room,
 * not once per message.
 */
export async function deleteMessagesForMe(messages: ChatMessage[]): Promise<void> {
  if (messages.length === 0) return;
  await deleteMessages(messages.map((m) => m._ID));
  await deleteReactionsForMessages(reactionTargetsOf(messages));
  for (const jid of roomsOf(messages)) {
    await recomputeLastMessagePreview(jid);
    notifyRoom(jid);
  }
}

function reactionTargetsOf(messages: ChatMessage[]): ReactionTarget[] {
  return messages.flatMap((m) =>
    m.CHAT_ROOM_JID && m.SENDER_MSG_ID && m.CREATOR_JID
      ? [
          {
            chatRoomJid: m.CHAT_ROOM_JID,
            senderMsgId: m.SENDER_MSG_ID,
            targetCreatorJid: m.CREATOR_JID,
          },
        ]
      : [],
  );
}

/**
 * Sets our reaction on a message: one emoji, or none (`null`). Like most
 * chat apps, a person has at most one reaction per message here, so picking
 * another replaces it (the wire format allows a set; we receive sets fine).
 * Stored at once, then sent now or, offline, on the next `connected`
 * (reactionsSlice outbox). Reactions are only ever sent, never retried per
 * stanza: the latest set per message is what goes out.
 */
export async function setMessageReaction(
  message: ChatMessage,
  emoji: string | null,
): Promise<void> {
  const myJid = store.getState().auth.jid;
  const chatRoomJid = message.CHAT_ROOM_JID;
  const targetId = message.SENDER_MSG_ID;
  const creator = message.CREATOR_JID;
  if (!myJid || !chatRoomJid || !targetId || !creator) return;
  const isGroupMsg = message.IS_GROUP_MSG === 1;
  const emojis = emoji ? [emoji] : [];

  await replaceReactorReactions({
    chatRoomJid,
    senderMsgId: targetId,
    targetCreatorJid: creator,
    isGroupMsg,
    reactorJid: myJid,
    reactorName: null,
    emojis,
    reactedTime: Date.now(),
  });
  notifyRoom(chatRoomJid);

  store.dispatch(reactionQueued({ chatRoomJid, isGroupMsg, targetId, creator, emojis }));
  flushPendingReactions();
}

/** Sends every queued reaction change; a no-op while disconnected. */
export function flushPendingReactions(): void {
  const pending = Object.values(store.getState().reactions.pending);
  for (const reaction of pending) {
    const connection = getConnection();
    if (!connection || !isConnected()) return;
    try {
      connection.send(
        buildReactionStanza({
          to: reaction.chatRoomJid,
          isGroupMsg: reaction.isGroupMsg,
          stanzaId: newReactionStanzaId(),
          targetId: reaction.targetId,
          creator: reaction.creator,
          emojis: reaction.emojis,
        }).tree(),
      );
      store.dispatch(reactionSent(reaction));
    } catch (error) {
      // Strophe throws on a send over a socket that just closed: keep it queued.
      if (__DEV__) console.log('[chatService] flushPendingReactions failed:', error);
      return;
    }
  }
}

function roomsOf(messages: ChatMessage[]): string[] {
  return Array.from(
    new Set(messages.map((m) => m.CHAT_ROOM_JID).filter((jid): jid is string => !!jid)),
  );
}

export interface SendTextMessageParams {
  chatRoomJid: string;
  isGroupMsg: boolean;
  text: string;
  senderJid: string;
  senderName: string | null;
  replyParent?: number | null;
}

/**
 * Offline-first send: the message is written to SQLite with
 * IS_SUBMITTED = 0 *before* any network attempt, then handed to
 * syncService, which owns the actual stanza send + retry-on-reconnect.
 */
export async function sendTextMessage(params: SendTextMessageParams): Promise<ChatMessage> {
  const now = Date.now();

  const message = await insertOutgoingMessage({
    IS_GROUP_MSG: params.isGroupMsg ? 1 : 0,
    MSG_TYPE: 0,
    CREATED_DATE: new Date(now).toISOString().slice(0, 10),
    CREATED_TIME: now,
    CHAT_ROOM_JID: params.chatRoomJid,
    CREATOR_JID: params.senderJid,
    SENDER_NAME: params.senderName,
    TIME_CREATED: now,
    JEWEL_TYPE: null,
    JEWEL_CODE: null,
    IS_JEWEL_PICKED: 0,
    MSG_TEXT: params.text,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: null,
    MEDIA_CLOUD_THUMBNAIL: null,
    IS_REPLY: params.replyParent ? 1 : 0,
    REPLY_PARENT: params.replyParent ?? null,
    IS_FORWARD: 0,
    MEDIA_WIDTH: null,
    MEDIA_HEIGHT: null,
    MEDIA_DURATION_MS: null,
    MEDIA_SIZE_BYTES: null,
    MEDIA_MIME: null,
  });

  await updateLastMessagePreview(params.chatRoomJid, {
    msgText: params.text,
    msgType: 0,
    createdTime: now,
  });
  notifyRoom(params.chatRoomJid);

  enqueueOutgoingMessage(message);
  return message;
}

export interface SendMediaMessageParams {
  chatRoomJid: string;
  isGroupMsg: boolean;
  senderJid: string;
  senderName: string | null;
  item: PickerMediaItem;
}

export function sendStickerMessage(params: SendMediaMessageParams): Promise<ChatMessage> {
  return sendMediaMessage(params, MSG_TYPE.STICKER, 'Sticker');
}

export function sendGifMessage(params: SendMediaMessageParams): Promise<ChatMessage> {
  return sendMediaMessage(params, MSG_TYPE.GIF, 'GIF');
}

/**
 * Same offline-first shape as sendTextMessage. MSG_TEXT is a plain
 * placeholder word ('Sticker'/'GIF'), not the media URL — confirmed wire
 * format from a real prior-working implementation; the real URL lives in
 * MEDIA_CLOUD/MEDIA_CLOUD_THUMBNAIL, carried over the wire as a <media/>
 * element by syncService.ts.
 */
async function sendMediaMessage(
  params: SendMediaMessageParams,
  msgType: number,
  placeholderText: string,
): Promise<ChatMessage> {
  const now = Date.now();

  const message = await insertOutgoingMessage({
    IS_GROUP_MSG: params.isGroupMsg ? 1 : 0,
    MSG_TYPE: msgType,
    CREATED_DATE: new Date(now).toISOString().slice(0, 10),
    CREATED_TIME: now,
    CHAT_ROOM_JID: params.chatRoomJid,
    CREATOR_JID: params.senderJid,
    SENDER_NAME: params.senderName,
    TIME_CREATED: now,
    JEWEL_TYPE: null,
    JEWEL_CODE: null,
    IS_JEWEL_PICKED: 0,
    MSG_TEXT: placeholderText,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: params.item.fullUri,
    MEDIA_CLOUD_THUMBNAIL: params.item.previewUri,
    IS_REPLY: 0,
    REPLY_PARENT: null,
    IS_FORWARD: 0,
    MEDIA_WIDTH: null,
    MEDIA_HEIGHT: null,
    MEDIA_DURATION_MS: null,
    MEDIA_SIZE_BYTES: null,
    MEDIA_MIME: null,
  });

  await updateLastMessagePreview(params.chatRoomJid, {
    msgText: placeholderText,
    msgType,
    createdTime: now,
  });
  notifyRoom(params.chatRoomJid);

  enqueueOutgoingMessage(message);
  return message;
}

export interface SendPreparedMediaParams {
  chatRoomJid: string;
  isGroupMsg: boolean;
  senderJid: string;
  senderName: string | null;
  prepared: PreparedUpload;
  /** Text sent with the photo/video (migration 014). Also the body, so
   * older app versions and the chat-list preview show it. */
  caption?: string | null;
  /** Album membership when several photos/videos are sent together. */
  album?: { id: string; index: number } | null;
}

/**
 * Photo/video can't follow sendMediaMessage's "insert, then immediately
 * enqueue" shape unmodified: the stanza must carry the final S3 key, which
 * doesn't exist until the upload finishes. So the row is inserted with
 * MEDIA_UPLOADED = 0 and MEDIA_CLOUD holding the local prepared file's own
 * file:// URI (the bubble renders optimistically from that — no special
 * "uploading" chrome, see MessageBubble's confirmed image/video content
 * shapes), and enqueueOutgoingMessage is deferred until
 * uploadAndSendMedia's fire-and-forget finishes.
 */
async function sendPreparedMediaMessage(
  params: SendPreparedMediaParams,
  msgType: number,
  placeholderText: string,
): Promise<ChatMessage> {
  const now = Date.now();
  const kind =
    msgType === MSG_TYPE.VIDEO ? 'video' : msgType === MSG_TYPE.VOICE ? 'voice' : 'image';
  const caption = kind === 'voice' ? null : params.caption?.trim() || null;
  const bodyText = caption ?? placeholderText;

  const message = await insertOutgoingMessage({
    IS_GROUP_MSG: params.isGroupMsg ? 1 : 0,
    MSG_TYPE: msgType,
    CREATED_DATE: new Date(now).toISOString().slice(0, 10),
    CREATED_TIME: now,
    CHAT_ROOM_JID: params.chatRoomJid,
    CREATOR_JID: params.senderJid,
    SENDER_NAME: params.senderName,
    TIME_CREATED: now,
    JEWEL_TYPE: null,
    JEWEL_CODE: null,
    IS_JEWEL_PICKED: 0,
    MSG_TEXT: bodyText,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: params.prepared.localUri,
    MEDIA_CLOUD_THUMBNAIL: params.prepared.thumbnailLocalUri,
    IS_REPLY: 0,
    REPLY_PARENT: null,
    IS_FORWARD: 0,
    MEDIA_WIDTH: params.prepared.width,
    MEDIA_HEIGHT: params.prepared.height,
    MEDIA_DURATION_MS: params.prepared.durationMs,
    MEDIA_SIZE_BYTES: params.prepared.sizeBytes,
    MEDIA_MIME: params.prepared.mimeType,
    MEDIA_CAPTION: caption,
    MEDIA_GROUP_ID: kind === 'voice' ? null : (params.album?.id ?? null),
    MEDIA_GROUP_INDEX: kind === 'voice' ? null : (params.album?.index ?? null),
  });

  await updateLastMessagePreview(params.chatRoomJid, {
    msgText: bodyText,
    msgType,
    createdTime: now,
  });
  notifyRoom(params.chatRoomJid);

  void queueMediaUpload(message, kind);
  return message;
}

export function sendImageMessage(params: SendPreparedMediaParams): Promise<ChatMessage> {
  return sendPreparedMediaMessage(params, MSG_TYPE.IMAGE, 'Photo');
}

export function sendVideoMessage(params: SendPreparedMediaParams): Promise<ChatMessage> {
  return sendPreparedMediaMessage(params, MSG_TYPE.VIDEO, 'Video');
}

export function sendVoiceMessage(params: SendPreparedMediaParams): Promise<ChatMessage> {
  return sendPreparedMediaMessage(params, MSG_TYPE.VOICE, 'Voice message');
}

/** A photo or video picked for sending, already prepared for upload. */
export interface PreparedMediaItem {
  kind: 'image' | 'video';
  prepared: PreparedUpload;
}

/** A fresh album id: unique per sender, the same on every device. */
export function newMediaGroupId(): string {
  return `album-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sends photos/videos picked together, in the order given. One item is sent
 * as a lone photo/video; two or more as an album: separate messages sharing a
 * MEDIA_GROUP_ID, drawn as one bubble. The caption goes on the first item,
 * so it arrives (and is shown) with the album's first upload.
 * Rows are inserted one by one, and queueMediaUpload uploads one message at a
 * time per chat, so the items arrive in this order.
 */
export async function sendMediaItems(
  params: Omit<SendPreparedMediaParams, 'prepared' | 'album' | 'caption'> & {
    items: PreparedMediaItem[];
    caption?: string | null;
  },
): Promise<ChatMessage[]> {
  const { items, caption, ...base } = params;
  const albumId = items.length > 1 ? newMediaGroupId() : null;
  const sent: ChatMessage[] = [];
  for (const [index, item] of items.entries()) {
    const itemParams: SendPreparedMediaParams = {
      ...base,
      prepared: item.prepared,
      caption: index === 0 ? caption : null,
      album: albumId ? { id: albumId, index } : null,
    };
    sent.push(
      await (item.kind === 'video' ? sendVideoMessage(itemParams) : sendImageMessage(itemParams)),
    );
  }
  return sent;
}

/** Rebuilds a PreparedUpload from a row's own columns — used by both the initial send and every resume attempt. */
function preparedUploadFromRow(message: ChatMessage): PreparedUpload {
  return {
    localUri: message.MEDIA_CLOUD ?? '',
    thumbnailLocalUri: message.MEDIA_CLOUD_THUMBNAIL,
    width: message.MEDIA_WIDTH,
    height: message.MEDIA_HEIGHT,
    durationMs: message.MEDIA_DURATION_MS,
    sizeBytes: message.MEDIA_SIZE_BYTES ?? 0,
    mimeType:
      message.MEDIA_MIME ??
      (message.MSG_TYPE === MSG_TYPE.VIDEO
        ? 'video/mp4'
        : message.MSG_TYPE === MSG_TYPE.VOICE
          ? 'audio/m4a'
          : 'image/jpeg'),
  };
}

/**
 * Uploads a pending IMAGE/VIDEO row's prepared local file and, only once
 * that succeeds, stamps the real key(s) in and hands it to
 * enqueueOutgoingMessage — single-attempt, no in-process backoff loop;
 * recovery is resumePendingMediaUploads's job (foreground resume + cold
 * launch), not a retry timer here. Exported so FailedCaption's retry
 * handler (ChatDetailScreen) can re-run it directly on tap.
 */
export async function uploadAndSendMedia(
  message: ChatMessage,
  kind: 'image' | 'video' | 'voice',
): Promise<void> {
  const prepared = preparedUploadFromRow(message);

  try {
    if (!mediaUploadService.localFileExists(prepared.localUri)) {
      await markError(message._ID, true);
      if (message.CHAT_ROOM_JID) notifyRoom(message.CHAT_ROOM_JID);
      return;
    }

    const uploaded = await mediaUploadService.uploadPreparedMedia(prepared, kind);
    await markMediaUploaded(message._ID, uploaded);
    const updated = await getMessageById(message._ID);
    if (!updated) return;
    if (updated.CHAT_ROOM_JID) notifyRoom(updated.CHAT_ROOM_JID);
    enqueueOutgoingMessage(updated);
  } catch (error) {
    if (__DEV__) console.log('[chatService] uploadAndSendMedia failed:', error);
    await markError(message._ID, true);
    if (message.CHAT_ROOM_JID) notifyRoom(message.CHAT_ROOM_JID);
  }
}

/** Tail of each chat's media-upload chain, see queueMediaUpload. */
const mediaUploadChains = new Map<string, Promise<void>>();

/**
 * Runs uploadAndSendMedia one message at a time per chat, in the order the
 * rows were written. The stanza is only enqueued once its upload finishes,
 * so parallel uploads let a small photo overtake a video shared before it
 * and the peer received them in the wrong order (several files shared into
 * JewelChat at once, see incomingShareService).
 */
function queueMediaUpload(message: ChatMessage, kind: 'image' | 'video' | 'voice'): Promise<void> {
  const room = message.CHAT_ROOM_JID ?? '';
  const next = (mediaUploadChains.get(room) ?? Promise.resolve()).then(async () => {
    // resumePendingMediaUploads can queue a row that's already further up
    // this chain; by its turn that earlier run may have uploaded it.
    const current = await getMessageById(message._ID);
    if (!current || current.MEDIA_UPLOADED === 1) return;
    await uploadAndSendMedia(current, kind);
  });
  mediaUploadChains.set(room, next);
  void next.finally(() => {
    if (mediaUploadChains.get(room) === next) mediaUploadChains.delete(room);
  });
  return next;
}

/**
 * Resumes anything still sitting at MEDIA_UPLOADED = 0 — the only recovery
 * path for an upload interrupted by the app being backgrounded/killed
 * mid-upload, since getPendingOutgoingMessages (syncService's own retry
 * scan) only sees rows after enqueueOutgoingMessage has already run. Called
 * from resyncAfterForeground below and from authService.restoreSession on
 * cold launch.
 */
export async function resumePendingMediaUploads(): Promise<void> {
  const pending = await getPendingMediaUploads();
  for (const message of pending) {
    const kind =
      message.MSG_TYPE === MSG_TYPE.VIDEO
        ? 'video'
        : message.MSG_TYPE === MSG_TYPE.VOICE
          ? 'voice'
          : 'image';
    void queueMediaUpload(message, kind);
  }
}

/**
 * Tap-to-retry for FailedCaption (ChatDetailScreen) — same handler for every
 * failed message kind: clear IS_ERROR, then re-run whichever send path
 * actually applies. IMAGE/VIDEO re-upload from the still-local prepared file
 * (uploadAndSendMedia itself handles "the file is gone" by re-failing);
 * everything else just re-enqueues the already-written row.
 */
export async function retryFailedMessage(message: ChatMessage): Promise<void> {
  await markError(message._ID, false);
  if (message.CHAT_ROOM_JID) notifyRoom(message.CHAT_ROOM_JID);

  if (
    message.MSG_TYPE === MSG_TYPE.IMAGE ||
    message.MSG_TYPE === MSG_TYPE.VIDEO ||
    message.MSG_TYPE === MSG_TYPE.VOICE
  ) {
    const kind =
      message.MSG_TYPE === MSG_TYPE.VIDEO
        ? 'video'
        : message.MSG_TYPE === MSG_TYPE.VOICE
          ? 'voice'
          : 'image';
    await uploadAndSendMedia(message, kind);
    return;
  }

  enqueueOutgoingMessage(message);
}

export function sendTypingIndicator(
  chatRoomJid: string,
  isGroupMsg: boolean,
  isTyping: boolean,
): void {
  const connection = getConnection();
  if (!connection || !isConnected()) return;

  const stanza = $msg({ to: chatRoomJid, type: isGroupMsg ? 'groupchat' : 'chat' }).c(
    isTyping ? 'composing' : 'paused',
    { xmlns: CHAT_STATES_NS },
  );
  connection.send(stanza.tree());
}

/**
 * Group management: thin wrappers over muclight.ts's protocol calls, each
 * requiring a live connection (like sendTypingIndicator above) — unlike
 * messages, group management has no offline queue; a screen calling one of
 * these while disconnected sees the rejection directly.
 */

export interface CreateGroupParams {
  name: string;
  memberJids: string[];
  myJid: string;
}

/**
 * Creates the room, then persists the authoritative member list from the
 * room-created notification (not a guess) and the room's `Contact` row.
 * stropheEvents.ts's own `onGroupRosterChanged` handling will also see this
 * same notification and upsert a (name-less) `Contact` row independently —
 * harmless overlap, `upsertContact`'s `ON CONFLICT (JID)` just applies the
 * correct name last.
 */
export async function createGroup(params: CreateGroupParams): Promise<{ roomJid: string }> {
  const { roomJid, members, version } = await createGroupRoom({
    roomName: params.name,
    memberJids: params.memberJids,
  });

  await replaceGroupMembers(
    roomJid,
    members.map((member) => ({ memberJid: member.jid, affiliation: member.affiliation })),
  );
  await upsertContact({
    JEWELCHAT_ID: null,
    JID: roomJid,
    CONTACT_NUMBER: null,
    CONTACT_NAME: params.name,
    PHONEBOOK_CONTACT_NAME: null,
    IS_GROUP: 1,
    STATUS_MSG: null,
    IS_REGIS: 1,
    IS_GROUP_ADMIN: 1,
    IS_INVITED: 0,
    IS_BLOCKED: 0,
    IS_PHONEBOOK_CONTACT: 0,
    LAST_MSG_CREATED_TIME: null,
    MSG_TYPE: null,
    MSG_TEXT: null,
    SMALL_IMAGE: null,
    IMAGE_PATH: null,
  });
  await setGroupVersion(roomJid, version);
  notifyRoom(roomJid);

  return { roomJid };
}

export async function renameGroup(groupJid: string, name: string): Promise<void> {
  await renameGroupRoom(groupJid, name);
  await updateGroupName(groupJid, name);
  notifyRoom(groupJid);
}

export async function inviteMember(groupJid: string, memberJid: string): Promise<void> {
  await setGroupAffiliation(groupJid, memberJid, 'member');
}

export async function promoteMember(groupJid: string, memberJid: string): Promise<void> {
  await setGroupAffiliation(groupJid, memberJid, 'owner');
}

export async function demoteMember(groupJid: string, memberJid: string): Promise<void> {
  await setGroupAffiliation(groupJid, memberJid, 'member');
}

export async function removeMember(groupJid: string, memberJid: string): Promise<void> {
  await setGroupAffiliation(groupJid, memberJid, 'none');
}

/**
 * Self-kick — the mod_muc_light way to leave a room you're a member of. The
 * chat stays listed, read-only, with "You left the group"
 * (chatserver/groupLeave.ts); the live notification may write it first.
 */
export async function leaveGroup(groupJid: string, myJid: string): Promise<void> {
  await exitGroup(groupJid, 'left', () => setGroupAffiliation(groupJid, myJid, 'none'));
}

export async function destroyGroup(groupJid: string): Promise<void> {
  await exitGroup(groupJid, 'deleted', () => destroyGroupRoom(groupJid));
}

async function exitGroup(
  groupJid: string,
  kind: 'left' | 'deleted',
  sendIq: () => Promise<unknown>,
): Promise<void> {
  expectOwnGroupExit(groupJid, kind);
  try {
    await sendIq();
  } catch (error) {
    cancelOwnGroupExit(groupJid);
    throw error;
  }
  await recordGroupExit(groupJid);
  notifyRoom(groupJid);
}

/** Re-fetches the live roster from the server and replaces the local `GroupMembers` cache — used by GroupInfoScreen on mount. */
export async function refreshGroupMembers(groupJid: string): Promise<void> {
  // We're no longer in this room: the server won't give us its roster.
  const contact = await getContactByJid(groupJid);
  if (contact?.IS_GROUP_LEFT === 1) return;
  // Send the version our stored roster matches (only if we have one stored):
  // an unchanged room answers empty, so nothing is downloaded (migration 015).
  const knownVersion =
    contact?.GROUP_VERSION && (await getGroupJidsWithMembers()).has(groupJid)
      ? contact.GROUP_VERSION
      : null;
  const result = await fetchGroupAffiliations(groupJid, knownVersion);
  if (__DEV__) {
    console.log(
      '[chatService] roster fetch %s (ours %s): %s',
      groupJid,
      knownVersion,
      result ? `${result.members.length} members, version ${result.version}` : 'unchanged',
    );
  }
  if (!result) return;
  const { members } = result;
  await replaceGroupMembers(
    groupJid,
    members.map((member) => ({ memberJid: member.jid, affiliation: member.affiliation })),
  );
  const myJid = store.getState().auth.jid;
  const myEntry = members.find((member) => member.jid.toLowerCase() === myJid?.toLowerCase());
  if (myEntry) await updateGroupAdminFlag(groupJid, myEntry.affiliation === 'owner');
  await setGroupVersion(groupJid, result.version);
  notifyRoom(groupJid);
}
