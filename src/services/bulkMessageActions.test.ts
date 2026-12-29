import * as messageRepository from '../database/messageRepository';
import * as contactRepository from '../database/contactRepository';
import * as syncService from './syncService';
import {
  deleteMessagesForMe,
  forwardMessage,
  forwardMessages,
  forwardTexts,
  setMessagesStarred,
  subscribeToRoom,
} from './chatService';
import { MSG_TYPE, type ChatMessage } from '../types/chat';

// Multi-select's bulk Forward / Delete / Star in chatService, with every
// module it talks to mocked. jest.mock calls are hoisted above the imports.
jest.mock('react-native-strophe', () => ({
  $msg: jest.fn(),
  $pres: jest.fn(),
  Strophe: { getNodeFromJid: (jid: string) => jid.split('@')[0] },
}));
jest.mock('../chatserver/stropheClient', () => ({
  connect: jest.fn(),
  disconnect: jest.fn(),
  getConnection: jest.fn(),
  isConnected: jest.fn(() => true),
  onConnectionStatusChange: jest.fn(),
}));
jest.mock('../chatserver/stropheEvents', () => ({ registerStanzaHandlers: jest.fn() }));
jest.mock('../chatserver/receiptStanzas', () => ({}));
jest.mock('../chatserver/roster', () => ({}));
jest.mock('../chatserver/messageArchive', () => ({}));
jest.mock('../chatserver/muclight', () => ({}));
jest.mock('../database/messageRepository', () => {
  let nextId = 1000;
  return {
    insertOutgoingMessage: jest.fn(async (row: object) => ({ ...row, _ID: nextId++ })),
    setStarredMany: jest.fn(async () => undefined),
    deleteMessages: jest.fn(async () => undefined),
    recomputeLastMessagePreview: jest.fn(async () => undefined),
  };
});
jest.mock('../database/contactRepository', () => ({
  getContactByJid: jest.fn(async (jid: string) => ({
    JID: jid,
    IS_GROUP: jid.includes('muclight') ? 1 : 0,
  })),
  updateLastMessagePreview: jest.fn(async () => undefined),
}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('../gameserver/contactLookupApi', () => ({}));
jest.mock('./syncService', () => ({
  enqueueOutgoingMessage: jest.fn(),
  flushPendingMessages: jest.fn(),
  setSubmittedListener: jest.fn(),
}));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
jest.mock('../store', () => ({
  store: { getState: () => ({ auth: { jid: 'me@jewelchat.net' } }), dispatch: jest.fn() },
}));
jest.mock('../store/slices/chatSlice', () => ({}));
jest.mock('../store/slices/gameSlice', () => ({}));
jest.mock('../store/slices/rosterSlice', () => ({}));

const ROOM = '42@jewelchat.net';
const OTHER = '43@jewelchat.net';
const GROUP = 'team@muclight.jewelchat.net';

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    _ID: 1,
    SEQUENCE: 1,
    CREATED_TIME: 1_000,
    CHAT_ROOM_JID: ROOM,
    CREATOR_JID: ROOM,
    MSG_TYPE: MSG_TYPE.TEXT,
    MSG_TEXT: 'hi',
    IS_STARRED: 0,
    IS_REPLY: 0,
    REPLY_PARENT: null,
    IS_FORWARD: 0,
    MEDIA_UPLOADED: 0,
    MEDIA_CLOUD: null,
    MEDIA_CLOUD_THUMBNAIL: null,
    MEDIA_WIDTH: null,
    MEDIA_HEIGHT: null,
    MEDIA_DURATION_MS: null,
    MEDIA_SIZE_BYTES: null,
    MEDIA_MIME: null,
    ...overrides,
  } as ChatMessage;
}

const insertOutgoingMessage = messageRepository.insertOutgoingMessage as jest.Mock;
const enqueueOutgoingMessage = syncService.enqueueOutgoingMessage as jest.Mock;
const updateLastMessagePreview = contactRepository.updateLastMessagePreview as jest.Mock;
const recomputeLastMessagePreview = messageRepository.recomputeLastMessagePreview as jest.Mock;

describe('bulk message actions', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('forwardTexts', () => {
    it('sends each text to each target in order, an answer with its model', async () => {
      await forwardTexts(
        [
          { text: 'Show a table', aiModel: null },
          { text: '| a | b |', aiModel: 'deepseek' },
        ],
        [OTHER, GROUP],
      );

      const rows = insertOutgoingMessage.mock.calls.map(([row]) => row);
      expect(rows.map((r) => [r.CHAT_ROOM_JID, r.MSG_TEXT, r.IS_FORWARD, r.IS_GROUP_MSG, r.AI_MODEL])).toEqual([
        [OTHER, 'Show a table', 1, 0, null],
        [OTHER, '| a | b |', 1, 0, 'deepseek'],
        [GROUP, 'Show a table', 1, 1, null],
        [GROUP, '| a | b |', 1, 1, 'deepseek'],
      ]);
      expect(enqueueOutgoingMessage).toHaveBeenCalledTimes(4);
    });

    it('skips empty texts', async () => {
      await forwardTexts([{ text: '  ', aiModel: null }], [OTHER]);
      expect(insertOutgoingMessage).not.toHaveBeenCalled();
    });
  });

  describe('forwardMessages', () => {
    // Selected in tap order: third, first, second.
    const third = msg({ _ID: 3, SEQUENCE: 30, CREATED_TIME: 3_000, MSG_TEXT: 'three' });
    const first = msg({
      _ID: 1,
      SEQUENCE: 10,
      CREATED_TIME: 1_000,
      MSG_TEXT: 'one',
      CREATOR_JID: 'me@jewelchat.net',
    });
    const second = msg({
      _ID: 2,
      SEQUENCE: 20,
      CREATED_TIME: 2_000,
      MSG_TYPE: MSG_TYPE.IMAGE,
      MSG_TEXT: null,
      MEDIA_CLOUD: 'chat/abc.jpg',
      MEDIA_UPLOADED: 1,
      MEDIA_WIDTH: 640,
      MEDIA_HEIGHT: 480,
      IS_REPLY: 1,
      REPLY_PARENT: 1,
    });

    it('keeps a Jewel AI answer\'s model, so it still draws rich', async () => {
      await forwardMessages([msg({ _ID: 5, MSG_TEXT: '| a |', AI_MODEL: 'llama' })], [OTHER]);
      expect(insertOutgoingMessage.mock.calls[0][0]).toMatchObject({ AI_MODEL: 'llama', IS_FORWARD: 1 });
    });

    it('sends to each target in chat order, not tap order', async () => {
      await forwardMessages([third, first, second], [OTHER, GROUP]);

      const inserted = insertOutgoingMessage.mock.calls.map(([row]) => [
        row.CHAT_ROOM_JID,
        row.MSG_TEXT ?? row.MEDIA_CLOUD,
      ]);
      expect(inserted).toEqual([
        [OTHER, 'one'],
        [OTHER, 'chat/abc.jpg'],
        [OTHER, 'three'],
        [GROUP, 'one'],
        [GROUP, 'chat/abc.jpg'],
        [GROUP, 'three'],
      ]);
      // Each row goes onto syncService's serial queue in that same order.
      expect(
        enqueueOutgoingMessage.mock.calls.map(([row]) => row.MSG_TEXT ?? row.MEDIA_CLOUD),
      ).toEqual(['one', 'chat/abc.jpg', 'three', 'one', 'chat/abc.jpg', 'three']);
    });

    it('awaits each insert before starting the next', async () => {
      const events: string[] = [];
      insertOutgoingMessage.mockImplementation(async (row: ChatMessage) => {
        events.push(`insert-start ${row.MSG_TEXT}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        events.push(`insert-end ${row.MSG_TEXT}`);
        return { ...row, _ID: 99 };
      });
      await forwardMessages([second, first], [OTHER]);
      expect(events).toEqual([
        'insert-start one',
        'insert-end one',
        'insert-start null',
        'insert-end null',
      ]);
      insertOutgoingMessage.mockImplementation(async (row: object) => ({ ...row, _ID: 99 }));
    });

    it('marks copies forwarded, from me, with no reply context, keeping media metadata', async () => {
      await forwardMessages([second], [GROUP]);
      const [row] = insertOutgoingMessage.mock.calls[0];
      expect(row).toMatchObject({
        CHAT_ROOM_JID: GROUP,
        IS_GROUP_MSG: 1,
        CREATOR_JID: 'me@jewelchat.net',
        IS_FORWARD: 1,
        IS_REPLY: 0,
        REPLY_PARENT: null,
        MSG_TYPE: MSG_TYPE.IMAGE,
        MEDIA_CLOUD: 'chat/abc.jpg',
        MEDIA_UPLOADED: 1,
        MEDIA_WIDTH: 640,
        MEDIA_HEIGHT: 480,
        JEWEL_TYPE: null,
      });
    });

    it('writes each target preview once, from the last message', async () => {
      await forwardMessages([third, first, second], [OTHER]);
      expect(updateLastMessagePreview).toHaveBeenCalledTimes(1);
      expect(updateLastMessagePreview).toHaveBeenCalledWith(
        OTHER,
        expect.objectContaining({ msgText: 'three', msgType: MSG_TYPE.TEXT }),
      );
    });

    it('skips system rows and does nothing for an empty selection', async () => {
      await forwardMessages(
        [msg({ MSG_TYPE: MSG_TYPE.SYSTEM, MSG_TEXT: 'Alice joined' })],
        [OTHER],
      );
      await forwardMessages([], [OTHER]);
      expect(insertOutgoingMessage).not.toHaveBeenCalled();
      expect(updateLastMessagePreview).not.toHaveBeenCalled();
    });

    it('forwardMessage is the one-message case', async () => {
      await forwardMessage(first, [OTHER]);
      expect(insertOutgoingMessage).toHaveBeenCalledTimes(1);
      expect(enqueueOutgoingMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteMessagesForMe', () => {
    it("deletes own and others' messages in one call, recomputing the preview once", async () => {
      const listener = jest.fn();
      const unsubscribe = subscribeToRoom(ROOM, listener);
      const mine = msg({ _ID: 5, CREATOR_JID: 'me@jewelchat.net' });
      const theirs = msg({ _ID: 6, CREATOR_JID: ROOM });

      await deleteMessagesForMe([mine, theirs]);

      expect(messageRepository.deleteMessages).toHaveBeenCalledTimes(1);
      expect(messageRepository.deleteMessages).toHaveBeenCalledWith([5, 6]);
      expect(recomputeLastMessagePreview).toHaveBeenCalledTimes(1);
      expect(recomputeLastMessagePreview).toHaveBeenCalledWith(ROOM);
      expect(listener).toHaveBeenCalledTimes(1);
      unsubscribe();
    });

    it('does nothing for an empty selection', async () => {
      await deleteMessagesForMe([]);
      expect(messageRepository.deleteMessages).not.toHaveBeenCalled();
      expect(recomputeLastMessagePreview).not.toHaveBeenCalled();
    });
  });

  describe('setMessagesStarred', () => {
    it('stars or unstars the whole selection in one call and refreshes the room once', async () => {
      const listener = jest.fn();
      const unsubscribe = subscribeToRoom(ROOM, listener);
      await setMessagesStarred([msg({ _ID: 7 }), msg({ _ID: 8, IS_STARRED: 1 })], true);
      expect(messageRepository.setStarredMany).toHaveBeenCalledWith([7, 8], true);
      expect(listener).toHaveBeenCalledTimes(1);

      await setMessagesStarred([msg({ _ID: 7, IS_STARRED: 1 })], false);
      expect(messageRepository.setStarredMany).toHaveBeenLastCalledWith([7], false);
      unsubscribe();
    });
  });
});
