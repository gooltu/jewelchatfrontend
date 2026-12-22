import reducer, { rosterChangeQueued, rosterChangeSent } from './rosterSlice';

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
