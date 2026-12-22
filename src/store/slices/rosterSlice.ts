import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/**
 * Persisted roster bookkeeping:
 * - `backfillComplete`: whether the one-time roster/presence-subscription
 *   backfill (chatService.backfillRosterSubscriptions) has already run.
 * - `pendingChanges`: roster adds/removes the phonebook sync asked for, by
 *   JID, until they're sent (chatService.flushRosterChanges, on every
 *   `connected`). Persisted so a removal decided while offline, or just before
 *   the app is killed, still reaches the server; otherwise a contact deleted
 *   from the phonebook would keep seeing our presence. The latest change for a
 *   JID wins, so a number deleted and re-added while offline sends only the add.
 */
export type RosterChange = { op: 'add'; name?: string } | { op: 'remove' };

interface RosterSliceState {
  backfillComplete: boolean;
  /** Absent in state persisted by older builds (redux-persist replaces the whole slice). */
  pendingChanges?: Record<string, RosterChange>;
}

const initialState: RosterSliceState = { backfillComplete: false, pendingChanges: {} };

const rosterSlice = createSlice({
  name: 'roster',
  initialState,
  reducers: {
    backfillMarkedComplete(state) {
      state.backfillComplete = true;
    },
    rosterChangeQueued(state, action: PayloadAction<{ jid: string; change: RosterChange }>) {
      state.pendingChanges = { ...state.pendingChanges, [action.payload.jid]: action.payload.change };
    },
    rosterChangeSent(state, action: PayloadAction<{ jid: string; change: RosterChange }>) {
      const pending = state.pendingChanges?.[action.payload.jid];
      // A newer change queued while this one was being sent stays queued.
      const sent = action.payload.change;
      if (pending && pending.op === sent.op && (pending.op === 'remove' || pending.name === (sent as { name?: string }).name)) {
        delete state.pendingChanges![action.payload.jid];
      }
    },
  },
});

export const { backfillMarkedComplete, rosterChangeQueued, rosterChangeSent } = rosterSlice.actions;
export default rosterSlice.reducer;
