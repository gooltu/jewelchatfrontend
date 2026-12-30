import { createSlice, createEntityAdapter, type PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

/**
 * Ephemeral/UI chat state only. Message history and conversation metadata
 * live in SQLite (see src/database/) — this slice never holds a message
 * list. Collections here use createEntityAdapter, keyed by conversation
 * JID: per-JID typing indicators and per-JID unsent draft text.
 */

export type XmppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

interface TypingEntry {
  /** Conversation JID — entity adapter id. */
  jid: string;
  isTyping: boolean;
  updatedAt: number;
}

interface DraftEntry {
  /** Conversation JID — entity adapter id. */
  jid: string;
  text: string;
  updatedAt: number;
}

/** 1:1 peer online/offline state — see ChatDetailScreen's header subtitle. */
interface PresenceEntry {
  /** Peer's bare JID — entity adapter id. */
  jid: string;
  isOnline: boolean;
  /** Set whenever isOnline flips to false; null until the first such flip. */
  lastSeenMs: number | null;
}

const typingAdapter = createEntityAdapter<TypingEntry, string>({
  selectId: (entry) => entry.jid,
});

const draftsAdapter = createEntityAdapter<DraftEntry, string>({
  selectId: (entry) => entry.jid,
});

const presenceAdapter = createEntityAdapter<PresenceEntry, string>({
  selectId: (entry) => entry.jid,
});

interface ChatState {
  activeConversationJid: string | null;
  connectionStatus: XmppConnectionStatus;
  typing: ReturnType<typeof typingAdapter.getInitialState>;
  drafts: ReturnType<typeof draftsAdapter.getInitialState>;
  presence: ReturnType<typeof presenceAdapter.getInitialState>;
}

const initialState: ChatState = {
  activeConversationJid: null,
  connectionStatus: 'disconnected',
  typing: typingAdapter.getInitialState(),
  drafts: draftsAdapter.getInitialState(),
  presence: presenceAdapter.getInitialState(),
};

const chatSlice = createSlice({
  name: 'chat',
  initialState,
  reducers: {
    activeConversationSet(state, action: PayloadAction<string | null>) {
      state.activeConversationJid = action.payload;
    },
    connectionStatusChanged(state, action: PayloadAction<XmppConnectionStatus>) {
      state.connectionStatus = action.payload;
    },
    typingReceived(state, action: PayloadAction<{ jid: string; isTyping: boolean }>) {
      typingAdapter.upsertOne(state.typing, {
        jid: action.payload.jid,
        isTyping: action.payload.isTyping,
        updatedAt: Date.now(),
      });
    },
    draftChanged(state, action: PayloadAction<{ jid: string; text: string }>) {
      if (action.payload.text.length === 0) {
        draftsAdapter.removeOne(state.drafts, action.payload.jid);
        return;
      }
      draftsAdapter.upsertOne(state.drafts, {
        jid: action.payload.jid,
        text: action.payload.text,
        updatedAt: Date.now(),
      });
    },
    draftCleared(state, action: PayloadAction<string>) {
      draftsAdapter.removeOne(state.drafts, action.payload);
    },
    presenceReceived(
      state,
      action: PayloadAction<{ jid: string; isOnline: boolean; timestamp: number }>,
    ) {
      const existing = state.presence.entities[action.payload.jid];
      presenceAdapter.upsertOne(state.presence, {
        jid: action.payload.jid,
        isOnline: action.payload.isOnline,
        lastSeenMs: action.payload.isOnline
          ? existing?.lastSeenMs ?? null
          : action.payload.timestamp,
      });
    },
    /** We no longer share presence with this JID (removed from the roster). */
    presenceCleared(state, action: PayloadAction<string>) {
      presenceAdapter.removeOne(state.presence, action.payload);
    },
    /**
     * Called on app backgrounding (see useAppState.ts). connectionStatus/
     * activeConversationJid/typing are all stale the instant the app
     * backgrounds — the OS can kill the underlying XMPP socket without
     * warning, so a cached 'connected' status left over from before
     * backgrounding caused resyncAfterForeground to skip reconnecting and
     * call broadcastPresence() on a dead socket (INVALID_STATE_ERR).
     * Drafts are deliberately untouched — losing a half-typed message on
     * every app-switch would be a real regression.
     */
    chatSessionReset(state) {
      state.connectionStatus = 'disconnected';
      state.activeConversationJid = null;
      state.typing = typingAdapter.getInitialState();
    },
  },
});

export const {
  activeConversationSet,
  connectionStatusChanged,
  typingReceived,
  draftChanged,
  draftCleared,
  presenceReceived,
  presenceCleared,
  chatSessionReset,
} = chatSlice.actions;

export default chatSlice.reducer;

export const typingSelectors = typingAdapter.getSelectors<RootState>((state) => state.chat.typing);
export const draftsSelectors = draftsAdapter.getSelectors<RootState>((state) => state.chat.drafts);
export const presenceSelectors = presenceAdapter.getSelectors<RootState>((state) => state.chat.presence);
