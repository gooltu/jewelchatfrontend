import * as stropheClient from '../chatserver/stropheClient';
import { buildReactionStanza } from '../chatserver/reactions';
import { replaceReactorReactions } from '../database/reactionRepository';
import { store } from '../store';
import type { ChatMessage } from '../types/chat';
import { flushPendingReactions, setMessageReaction } from './chatService';

// Same module stubs as chatService.rosterChanges.test.ts: chatService pulls in
// the whole app, and the real Strophe package can't load under jest.
jest.mock('react-native-strophe', () => ({ Strophe: {}, $msg: jest.fn(), $pres: jest.fn() }));
jest.mock('../config/env', () => ({ env: {} }));
jest.mock('@config/env', () => ({ env: {} }));
jest.mock('../chatserver/stropheClient', () => ({
  getConnection: jest.fn(),
  isConnected: jest.fn(),
}));
jest.mock('../chatserver/stropheEvents', () => ({}));
jest.mock('../chatserver/receiptStanzas', () => ({}));
jest.mock('../chatserver/roster', () => ({}));
jest.mock('../chatserver/messageArchive', () => ({}));
jest.mock('../chatserver/muclight', () => ({}));
jest.mock('../chatserver/reactions', () => ({
  buildReactionStanza: jest.fn((args: unknown) => ({ tree: () => args })),
  newReactionStanzaId: () => 'reaction-test',
  resolveReactionTargetCreator: jest.fn(),
}));
jest.mock('../database/reactionRepository', () => ({ replaceReactorReactions: jest.fn() }));
jest.mock('../database/messageRepository', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('../database/contactRepository', () => ({}));
jest.mock('../gameserver/contactLookupApi', () => ({}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('./syncService', () => ({ setSubmittedListener: jest.fn() }));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
// The real reactions reducer behind a minimal store, so the outbox persists between calls.
jest.mock('../store', () => {
  const reactionsReducer = jest.requireActual('../store/slices/reactionsSlice').default;
  let reactionsState = reactionsReducer(undefined, { type: 'init' });
  return {
    store: {
      getState: () => ({ reactions: reactionsState, auth: { jid: '2@jc' }, chat: {} }),
      dispatch: jest.fn((action: { type: string }) => {
        reactionsState = reactionsReducer(reactionsState, action);
      }),
    },
  };
});

const send = jest.fn();
const isConnected = stropheClient.isConnected as jest.Mock;
(stropheClient.getConnection as jest.Mock).mockReturnValue({ send });

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    _ID: 40,
    CHAT_ROOM_JID: '11@jc',
    CREATOR_JID: '11@jc',
    SENDER_MSG_ID: '12',
    IS_GROUP_MSG: 0,
    ...overrides,
  } as ChatMessage;
}

describe('reacting to a message', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stores our reaction at once and sends it on the next connect when offline', async () => {
    isConnected.mockReturnValue(false);
    await setMessageReaction(message(), '👍');

    expect(replaceReactorReactions).toHaveBeenCalledWith(
      expect.objectContaining({
        chatRoomJid: '11@jc',
        senderMsgId: '12',
        targetCreatorJid: '11@jc',
        reactorJid: '2@jc',
        emojis: ['👍'],
      }),
    );
    expect(send).not.toHaveBeenCalled();
    expect(Object.keys(store.getState().reactions.pending)).toHaveLength(1);

    isConnected.mockReturnValue(true);
    flushPendingReactions();

    expect(buildReactionStanza).toHaveBeenCalledWith({
      to: '11@jc',
      isGroupMsg: false,
      stanzaId: 'reaction-test',
      targetId: '12',
      creator: '11@jc',
      emojis: ['👍'],
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.getState().reactions.pending).toEqual({});
  });

  it('sends only the latest change made offline for one message', async () => {
    isConnected.mockReturnValue(false);
    await setMessageReaction(message(), '👍');
    await setMessageReaction(message(), '❤️');
    await setMessageReaction(message(), null);
    // The same id on our own message is a different message.
    await setMessageReaction(message({ CREATOR_JID: '2@jc' }), '😂');

    isConnected.mockReturnValue(true);
    flushPendingReactions();

    expect(send).toHaveBeenCalledTimes(2);
    expect(buildReactionStanza).toHaveBeenCalledWith(
      expect.objectContaining({ creator: '11@jc', emojis: [] }),
    );
    expect(buildReactionStanza).toHaveBeenCalledWith(
      expect.objectContaining({ creator: '2@jc', emojis: ['😂'] }),
    );
  });

  it('keeps a reaction queued when the send throws on a closing socket', async () => {
    isConnected.mockReturnValue(true);
    send.mockImplementationOnce(() => {
      throw new Error('socket closed');
    });
    await setMessageReaction(message({ CHAT_ROOM_JID: 'g1@muclight.jc', IS_GROUP_MSG: 1 }), '🙏');
    expect(Object.values(store.getState().reactions.pending)).toEqual([
      expect.objectContaining({ isGroupMsg: true, emojis: ['🙏'] }),
    ]);

    flushPendingReactions();
    expect(store.getState().reactions.pending).toEqual({});
  });

  it('keeps a newer change that was queued while the older one was sending', () => {
    const reducer = jest.requireActual('../store/slices/reactionsSlice');
    const base = { chatRoomJid: 'r', isGroupMsg: false, targetId: '1', creator: 'c' };
    let state = reducer.default(undefined, reducer.reactionQueued({ ...base, emojis: ['👍'] }));
    state = reducer.default(state, reducer.reactionQueued({ ...base, emojis: ['❤️'] }));
    state = reducer.default(state, reducer.reactionSent({ ...base, emojis: ['👍'] }));
    expect(Object.values(state.pending)).toEqual([{ ...base, emojis: ['❤️'] }]);
  });
});
