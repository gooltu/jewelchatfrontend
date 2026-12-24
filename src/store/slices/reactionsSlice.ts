import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { signedOut } from './authSlice';

/**
 * Our own reaction changes not yet sent, keyed per target message
 * (pendingReactionKey). Each is our whole set on that message, so the latest
 * change for a message wins and only it is sent. Persisted, like
 * rosterSlice.pendingChanges: a reaction made offline or just before the app
 * is killed still goes out, on the next `connected` (chatService.flushPendingReactions).
 * The reaction itself is already in SQLite (MessageReaction); this is only
 * the outbox.
 */
export interface PendingReaction {
  chatRoomJid: string;
  isGroupMsg: boolean;
  /** The target's SENDER_MSG_ID. */
  targetId: string;
  /** The target's CREATOR_JID as this device stored it. */
  creator: string;
  emojis: string[];
}

interface ReactionsSliceState {
  pending: Record<string, PendingReaction>;
}

const initialState: ReactionsSliceState = { pending: {} };

export function pendingReactionKey(
  r: Pick<PendingReaction, 'chatRoomJid' | 'creator' | 'targetId'>,
): string {
  return `${r.chatRoomJid}|${r.creator}|${r.targetId}`;
}

function sameEmojis(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((emoji, i) => emoji === b[i]);
}

const reactionsSlice = createSlice({
  name: 'reactions',
  initialState,
  reducers: {
    reactionQueued(state, action: PayloadAction<PendingReaction>) {
      state.pending[pendingReactionKey(action.payload)] = action.payload;
    },
    reactionSent(state, action: PayloadAction<PendingReaction>) {
      const key = pendingReactionKey(action.payload);
      const pending = state.pending[key];
      // A newer change queued while this one was being sent stays queued.
      if (pending && sameEmojis(pending.emojis, action.payload.emojis)) delete state.pending[key];
    },
  },
  extraReducers: (builder) => {
    // Never send one account's reactions as the next one's.
    builder.addCase(signedOut, (state) => {
      state.pending = {};
    });
  },
});

export const { reactionQueued, reactionSent } = reactionsSlice.actions;
export default reactionsSlice.reducer;
