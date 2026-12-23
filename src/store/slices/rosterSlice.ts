import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { RosterItem, RosterSubscription } from '../../chatserver/roster';
import { signedOut } from './authSlice';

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
 * - `subscriptions`: our roster's subscription state per bare JID, from
 *   fetchRoster on each connect and the server's roster pushes. `to`/`both`
 *   means that person lets us see their presence, which is what decides
 *   whether we show their profile picture (profilePicService). Persisted so
 *   cached photos still show offline; cleared on sign-out.
 */
export type RosterChange = { op: 'add'; name?: string } | { op: 'remove' };

interface RosterSliceState {
  backfillComplete: boolean;
  /** Absent in state persisted by older builds (redux-persist replaces the whole slice). */
  pendingChanges?: Record<string, RosterChange>;
  /** Absent in state persisted by older builds. */
  subscriptions?: Record<string, RosterSubscription>;
}

const initialState: RosterSliceState = { backfillComplete: false, pendingChanges: {}, subscriptions: {} };

const rosterSlice = createSlice({
  name: 'roster',
  initialState,
  reducers: {
    backfillMarkedComplete(state) {
      state.backfillComplete = true;
    },
    rosterChangeQueued(state, action: PayloadAction<{ jid: string; change: RosterChange }>) {
      state.pendingChanges = { ...state.pendingChanges, [action.payload.jid]: action.payload.change };
      // A removal (blocked, or gone from the phonebook) stops their photo at
      // once, even offline; the server's push would only confirm it later.
      if (action.payload.change.op === 'remove' && state.subscriptions?.[action.payload.jid]) {
        const subscriptions = { ...state.subscriptions };
        delete subscriptions[action.payload.jid];
        state.subscriptions = subscriptions;
      }
    },
    rosterChangeSent(state, action: PayloadAction<{ jid: string; change: RosterChange }>) {
      const pending = state.pendingChanges?.[action.payload.jid];
      // A newer change queued while this one was being sent stays queued.
      const sent = action.payload.change;
      if (pending && pending.op === sent.op && (pending.op === 'remove' || pending.name === (sent as { name?: string }).name)) {
        delete state.pendingChanges![action.payload.jid];
      }
    },
    /** The whole roster (fetchRoster): replaces every subscription we knew. */
    rosterFetched(state, action: PayloadAction<RosterItem[]>) {
      const subscriptions: Record<string, RosterSubscription> = {};
      for (const item of action.payload) {
        if (item.subscription !== 'remove') subscriptions[item.jid] = item.subscription;
      }
      state.subscriptions = subscriptions;
    },
    /** A roster push: changes only the items it names; `remove` drops one. */
    rosterItemsPushed(state, action: PayloadAction<RosterItem[]>) {
      const subscriptions = { ...state.subscriptions };
      for (const item of action.payload) {
        if (item.subscription === 'remove') delete subscriptions[item.jid];
        else subscriptions[item.jid] = item.subscription;
      }
      state.subscriptions = subscriptions;
    },
  },
  extraReducers: (builder) => {
    // Another account may sign in next: never show photos by the last one's roster.
    builder.addCase(signedOut, (state) => {
      state.subscriptions = {};
    });
  },
});

/** Whether this person lets us see their presence (our roster item for them is `to` or `both`). */
export function sharesPresenceWithUs(
  roster: { subscriptions?: Record<string, RosterSubscription> },
  jid: string,
): boolean {
  const subscription = roster.subscriptions?.[jid];
  return subscription === 'to' || subscription === 'both';
}

export const {
  backfillMarkedComplete,
  rosterChangeQueued,
  rosterChangeSent,
  rosterFetched,
  rosterItemsPushed,
} = rosterSlice.actions;
export default rosterSlice.reducer;
