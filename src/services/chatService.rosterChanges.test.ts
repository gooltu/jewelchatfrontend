import * as roster from '../chatserver/roster';
import * as stropheClient from '../chatserver/stropheClient';
import { store } from '../store';
import { flushRosterChanges, queueRosterChanges } from './chatService';

// Same module stubs as chatService.resolveSender.test.ts: chatService pulls in
// the whole app, and the real Strophe package can't load under jest.
jest.mock('./profilePicService', () => ({ knownPersonChanged: jest.fn() }));
jest.mock('react-native-strophe', () => ({ Strophe: {}, $msg: jest.fn(), $pres: jest.fn() }));
jest.mock('../config/env', () => ({ env: {} }));
jest.mock('@config/env', () => ({ env: {} }));
jest.mock('../chatserver/stropheClient', () => ({ getConnection: jest.fn(), isConnected: jest.fn() }));
jest.mock('../chatserver/stropheEvents', () => ({}));
jest.mock('../chatserver/receiptStanzas', () => ({}));
jest.mock('../chatserver/roster', () => ({
  sendRosterRemove: jest.fn(),
  sendRosterAdd: jest.fn(),
  sendPresenceSubscribe: jest.fn(),
}));
jest.mock('../chatserver/messageArchive', () => ({}));
jest.mock('../chatserver/muclight', () => ({}));
jest.mock('../database/messageRepository', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('../database/contactRepository', () => ({}));
jest.mock('../gameserver/contactLookupApi', () => ({}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('./syncService', () => ({ setSubmittedListener: jest.fn() }));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
// The real roster reducer behind a minimal store, so queued changes persist between calls.
jest.mock('../store', () => {
  const rosterReducer = jest.requireActual('../store/slices/rosterSlice').default;
  let rosterState = rosterReducer(undefined, { type: 'init' });
  return {
    store: {
      getState: () => ({ roster: rosterState, chat: {} }),
      dispatch: jest.fn((action: { type: string }) => {
        rosterState = rosterReducer(rosterState, action);
      }),
    },
  };
});

const connection = {};
const isConnected = stropheClient.isConnected as jest.Mock;
(stropheClient.getConnection as jest.Mock).mockReturnValue(connection);

describe('roster changes from the phonebook sync', () => {
  beforeEach(() => jest.clearAllMocks());

  it('holds changes while offline and sends them on the next connect', () => {
    isConnected.mockReturnValue(false);
    queueRosterChanges([
      { jid: 'gone@jc', change: { op: 'remove' } },
      { jid: 'back@jc', change: { op: 'add', name: 'Back' } },
    ]);
    expect(roster.sendRosterRemove).not.toHaveBeenCalled();
    expect(Object.keys(store.getState().roster.pendingChanges ?? {})).toHaveLength(2);

    isConnected.mockReturnValue(true);
    flushRosterChanges();

    expect(roster.sendRosterRemove).toHaveBeenCalledWith(connection, 'gone@jc');
    expect(store.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat/presenceCleared', payload: 'gone@jc' }));
    expect(roster.sendRosterAdd).toHaveBeenCalledWith(connection, 'back@jc', 'Back');
    expect(roster.sendPresenceSubscribe).toHaveBeenCalledWith(connection, 'back@jc');
    expect(store.getState().roster.pendingChanges).toEqual({});
  });

  it('keeps a change queued when the send throws on a closing socket', () => {
    isConnected.mockReturnValue(true);
    (roster.sendRosterRemove as jest.Mock).mockImplementationOnce(() => {
      throw new Error('socket closed');
    });
    queueRosterChanges([{ jid: 'gone@jc', change: { op: 'remove' } }]);
    expect(store.getState().roster.pendingChanges).toEqual({ 'gone@jc': { op: 'remove' } });

    flushRosterChanges();
    expect(store.getState().roster.pendingChanges).toEqual({});
  });
});
