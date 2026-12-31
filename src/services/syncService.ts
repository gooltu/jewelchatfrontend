import { $msg } from 'react-native-strophe';
import { getConnection, isConnected, onConnectionStatusChange } from '../chatserver/stropheClient';
import {
  withMediaElement,
  withMediaExtrasElements,
  withMetaElement,
  withReplyElement,
  withActiveChatState,
} from '../chatserver/receiptStanzas';
import {
  getPendingOutgoingMessages,
  getMessageById,
  markError,
  markSubmitted,
} from '../database/messageRepository';
import { MSG_TYPE, type ChatMessage } from '../types/chat';

/**
 * Offline send queue: syncService is the only place that turns a
 * SQLite-pending (IS_SUBMITTED = 0) ChatMessage row into an actual XMPP
 * stanza, with retry-on-reconnect and terminal-failure handling
 * (IS_ERROR = 1 after retries are exhausted).
 */

const MAX_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 20_000;

/**
 * Set once by chatService.ts (same `set*Provider` callback-registration
 * pattern as gameserver/client.ts's setAuthTokenProvider — avoids a
 * circular import, since chatService.ts already imports from this module).
 * Lets attemptSend tell the UI layer to re-read a room's messages right
 * after markSubmitted below, the same way chatService's own notifyRoom
 * calls do after every other DB write.
 */
let submittedListener: ((chatRoomJid: string) => void) | null = null;

export function setSubmittedListener(listener: (chatRoomJid: string) => void): void {
  submittedListener = listener;
}

interface RetryState {
  attempts: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const retryStateById = new Map<number, RetryState>();
/** Message _IDs with an attemptSend currently running (see attemptSend). */
const sendingIds = new Set<number>();

/**
 * Every send goes through this one chain, so stanzas leave in the order they
 * were queued. Each attempt starts with an async SQLite re-read, so firing
 * them all at once let them overtake each other: three messages written
 * offline reached the peer as 3, 1, 2 after reconnecting (e2e case D18).
 */
let sendChain: Promise<void> = Promise.resolve();

function queueAttempt(message: ChatMessage): Promise<void> {
  const run = () => attemptSend(message);
  sendChain = sendChain.then(run, run);
  return sendChain;
}
let flushListenerRegistered = false;

/** Cancels any pending retry timer for this message and forgets its attempts. */
function clearRetry(id: number): void {
  const state = retryStateById.get(id);
  if (state?.timer) clearTimeout(state.timer);
  retryStateById.delete(id);
}

function ensureFlushOnReconnect(): void {
  if (flushListenerRegistered) return;
  flushListenerRegistered = true;
  onConnectionStatusChange((status) => {
    if (status === 'connected') {
      void flushPendingMessages();
    }
  });
}

/** Called by chatService right after an outgoing message is written to SQLite. */
export function enqueueOutgoingMessage(message: ChatMessage): void {
  ensureFlushOnReconnect();
  void queueAttempt(message);
}

/** Called on reconnect to resume anything still sitting at IS_SUBMITTED = 0. */
export async function flushPendingMessages(): Promise<void> {
  const pending = await getPendingOutgoingMessages(); // ORDER BY SEQUENCE
  let last: Promise<void> = Promise.resolve();
  for (const message of pending) {
    last = queueAttempt(message);
  }
  await last;
}

/**
 * Sends one pending message. Guarded so each message goes on the wire once:
 *
 * - Callers can hold a stale copy (a retry timer captured `message` while
 *   offline; flushPendingMessages read it before another flush marked it
 *   sent), so the row is re-read from SQLite and skipped if it's already
 *   submitted, failed or deleted.
 * - Two flushes can overlap after a foreground reconnect (the 'connected'
 *   listener and chatService.resyncAfterForeground both call
 *   flushPendingMessages), so an attempt already in progress for the same
 *   _ID makes this a no-op.
 * - A successful send cancels any retry timer still pending for it.
 *
 * Without these, a message sent while offline was delivered twice: once by
 * the reconnect flush, and again ~10 s later when the leftover retry timer
 * fired (found by e2e flow 07-offline-queue).
 */
async function attemptSend(queued: ChatMessage): Promise<void> {
  if (sendingIds.has(queued._ID)) return;
  sendingIds.add(queued._ID);
  try {
    const message = await getMessageById(queued._ID);
    if (!message || message.IS_SUBMITTED || message.IS_ERROR) {
      clearRetry(queued._ID);
      return;
    }
    await sendNow(message);
  } finally {
    sendingIds.delete(queued._ID);
  }
}

async function sendNow(message: ChatMessage): Promise<void> {
  const connection = getConnection();
  if (!connection || !isConnected() || !message.CHAT_ROOM_JID || !message.SENDER_MSG_ID) {
    scheduleRetry(message);
    return;
  }

  try {
    // `msgtype`/`forwarded` are top-level attributes (not the XMPP `type`
    // attribute, which is already 'chat'/'groupchat' routing) carrying this
    // app's own MSG_TYPE/IS_FORWARD explicitly, for both 1-1 and group — not
    // a registered XEP, same informal-extension convention as the bare
    // <media/> element below. Without `forwarded` making the trip, only the
    // sender's own local copy would ever render the "Forwarded" label — the
    // recipient's insertIncomingMessage has no other way to know.
    // The group server drops both attributes (it keeps only a groupchat
    // message's id and children), so withMetaElement repeats them in a child
    // element below.
    let stanza = $msg({
      to: message.CHAT_ROOM_JID,
      type: message.IS_GROUP_MSG ? 'groupchat' : 'chat',
      id: message.SENDER_MSG_ID,
      msgtype: String(message.MSG_TYPE ?? MSG_TYPE.TEXT),
      ...(message.IS_FORWARD ? { forwarded: '1' } : {}),
    }).c('body', {}).t(message.MSG_TEXT ?? '');

    stanza = withMetaElement(stanza, {
      msgType: message.MSG_TYPE ?? MSG_TYPE.TEXT,
      isForwarded: !!message.IS_FORWARD,
    });

    if (
      message.MSG_TYPE === MSG_TYPE.STICKER ||
      message.MSG_TYPE === MSG_TYPE.GIF ||
      message.MSG_TYPE === MSG_TYPE.IMAGE ||
      message.MSG_TYPE === MSG_TYPE.VIDEO ||
      message.MSG_TYPE === MSG_TYPE.VOICE
    ) {
      stanza = withMediaElement(stanza, {
        msgType: message.MSG_TYPE,
        link: message.MEDIA_CLOUD ?? '',
        thumbnail: message.MEDIA_CLOUD_THUMBNAIL,
        // The receiver has no other way to learn the length, so its bubble
        // would show 0:00 (stropheEvents/messageArchive read it back).
        duration:
          message.MSG_TYPE === MSG_TYPE.VOICE || message.MSG_TYPE === MSG_TYPE.VIDEO
            ? message.MEDIA_DURATION_MS
            : null,
      });
      // Caption and album (migration 014), photo/video only.
      if (message.MSG_TYPE === MSG_TYPE.IMAGE || message.MSG_TYPE === MSG_TYPE.VIDEO) {
        stanza = withMediaExtrasElements(stanza, {
          caption: message.MEDIA_CAPTION,
          album: message.MEDIA_GROUP_ID
            ? { id: message.MEDIA_GROUP_ID, index: message.MEDIA_GROUP_INDEX ?? 0 }
            : null,
        });
      }
    }

    if (message.IS_REPLY && message.REPLY_PARENT) {
      // REPLY_PARENT is this device's own local _ID — meaningless to the
      // recipient. Resolve to the parent's wire-stable identity (its own
      // SENDER_MSG_ID + CREATOR_JID, the same tuple getMessageBySenderMsgId
      // dedups on) before putting anything on the wire. If the parent was
      // since deleted-for-me, just send the reply with no quote attached
      // rather than failing the send.
      const parent = await getMessageById(message.REPLY_PARENT);
      if (parent?.SENDER_MSG_ID && parent.CREATOR_JID) {
        stanza = withReplyElement(stanza, { id: parent.SENDER_MSG_ID, creator: parent.CREATOR_JID });
      }
    }

    stanza = withActiveChatState(stanza);

    connection.send(stanza.tree());

    // A successful handoff to a connected transport is the "sent" signal
    // for a 1-1 chat — confirmed (see stropheEvents.ts's group-reflection
    // comment) that this server never echoes a 1-1 `type="chat"` message
    // back to its own sender, so waiting on a self-echo there meant
    // IS_SUBMITTED could never flip and the bubble stayed on the pending
    // clock forever. Group messages get this immediately too rather than
    // waiting on MUC-Light's room reflection (stropheEvents.ts's `ownRow`
    // branch) — harmless if that reflection arrives afterward, since
    // markSubmitted is idempotent.
    await markSubmitted(message._ID, Date.now());
    clearRetry(message._ID);
    if (message.CHAT_ROOM_JID) submittedListener?.(message.CHAT_ROOM_JID);
  } catch (err) {
    if (__DEV__) console.log('[attemptSend] threw', err);
    scheduleRetry(message);
  }
}

function scheduleRetry(message: ChatMessage): void {
  const state = retryStateById.get(message._ID) ?? { attempts: 0, timer: null };
  if (state.timer) return; // a retry is already pending for this message

  if (state.attempts >= MAX_ATTEMPTS) {
    retryStateById.delete(message._ID);
    void markError(message._ID, true);
    return;
  }

  const delay = Math.min(BASE_RETRY_DELAY_MS * 2 ** state.attempts, MAX_RETRY_DELAY_MS);
  state.attempts += 1;
  state.timer = setTimeout(() => {
    state.timer = null;
    void queueAttempt(message);
  }, delay);
  retryStateById.set(message._ID, state);
}
