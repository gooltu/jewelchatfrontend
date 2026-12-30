import reducer, {
  rosterChangeQueued,
  rosterChangeSent,
  rosterFetched,
  rosterItemsPushed,
  sharesPresenceWithUs,
} from './rosterSlice';
import { signedOut } from './authSlice';

describe('rosterSlice pendingChanges', () => {
  it('keeps only the latest change per JID, and clears it once that change is sent', () => {
    let state = reducer(undefined, rosterChangeQueued({ jid: 'a@jc', change: { op: 'remove' } }));
    state = reducer(state, rosterChangeQueued({ jid: 'a@jc', change: { op: 'add', name: 'A' } }));
    expect(state.pendingChanges).toEqual({ 'a@jc': { op: 'add', name: 'A' } });

    // The older removal finishing sending doesn't drop the newer add.
    state = reducer(state, rosterChangeSent({ jid: 'a@jc', change: { op: 'remove' } }));
    expect(state.pendingChanges).toEqual({ 'a@jc': { op: 'add', name: 'A' } });

    state = reducer(state, rosterChangeSent({ jid: 'a@jc', change: { op: 'add', name: 'A' } }));
    expect(state.pendingChanges).toEqual({});
  });

  it('works on state persisted by an older build, which has no pendingChanges', () => {
    const state = reducer({ backfillComplete: true }, rosterChangeQueued({ jid: 'a@jc', change: { op: 'remove' } }));
    expect(state).toEqual({ backfillComplete: true, pendingChanges: { 'a@jc': { op: 'remove' } } });
  });
});

describe('rosterSlice subscriptions', () => {
  it('a fetch replaces everything we knew', () => {
    let state = reducer(undefined, rosterFetched([{ jid: 'old@jc', subscription: 'both' }]));
    state = reducer(
      state,
      rosterFetched([
        { jid: 'a@jc', subscription: 'both' },
        { jid: 'b@jc', subscription: 'from' },
      ]),
    );
    expect(state.subscriptions).toEqual({ 'a@jc': 'both', 'b@jc': 'from' });
  });

  it('a push changes only the items it names, and "remove" drops one', () => {
    let state = reducer(
      undefined,
      rosterFetched([
        { jid: 'a@jc', subscription: 'none' },
        { jid: 'b@jc', subscription: 'both' },
      ]),
    );
    state = reducer(
      state,
      rosterItemsPushed([
        { jid: 'a@jc', subscription: 'to' },
        { jid: 'b@jc', subscription: 'remove' },
      ]),
    );
    expect(state.subscriptions).toEqual({ 'a@jc': 'to' });
  });

  it('works on state persisted by an older build, which has no subscriptions', () => {
    const state = reducer({ backfillComplete: true }, rosterItemsPushed([{ jid: 'a@jc', subscription: 'both' }]));
    expect(state.subscriptions).toEqual({ 'a@jc': 'both' });
  });

  it('forgets every subscription on sign-out', () => {
    const state = reducer(reducer(undefined, rosterFetched([{ jid: 'a@jc', subscription: 'both' }])), signedOut());
    expect(state.subscriptions).toEqual({});
  });

  it('shares presence with us only for "to" and "both"', () => {
    const roster = { subscriptions: { t: 'to', b: 'both', f: 'from', n: 'none' } as const };
    expect(['t', 'b', 'f', 'n', 'missing'].filter((jid) => sharesPresenceWithUs(roster, jid))).toEqual(['t', 'b']);
  });

  it('queueing a removal (block, or gone from the phonebook) drops the subscription at once', () => {
    let state = reducer(undefined, rosterFetched([{ jid: 'a@jc', subscription: 'both' }]));
    state = reducer(state, rosterChangeQueued({ jid: 'a@jc', change: { op: 'remove' } }));
    expect(sharesPresenceWithUs(state, 'a@jc')).toBe(false);
  });
});
