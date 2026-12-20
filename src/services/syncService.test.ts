import { getConnection, isConnected, onConnectionStatusChange } from '../chatserver/stropheClient';
import { withMediaElement, withMetaElement } from '../chatserver/receiptStanzas';
import { getMessageById, markSubmitted } from '../database/messageRepository';
import { MSG_TYPE, type ChatMessage } from '../types/chat';
import { enqueueOutgoingMessage, flushPendingMessages } from './syncService';

// Minimal stanza builder: syncService only chains these and calls .tree().
jest.mock('react-native-strophe', () => {
  const builder: Record<string, unknown> = {};
  for (const name of ['c', 't', 'up', 'attrs']) builder[name] = () => builder;
  builder.tree = () => ({});
  return { $msg: () => builder };
});
jest.mock('../chatserver/receiptStanzas', () => ({
  withMediaElement: jest.fn((s: unknown) => s),
  withMetaElement: jest.fn((s: unknown) => s),
  withReplyElement: (s: unknown) => s,
  withActiveChatState: (s: unknown) => s,
}));
jest.mock('../chatserver/stropheClient', () => ({
  getConnection: jest.fn(),
  isConnected: jest.fn(),
  onConnectionStatusChange: jest.fn(),
}));
jest.mock('../database/messageRepository', () => ({
  getPendingOutgoingMessages: jest.fn(),
  getMessageById: jest.fn(),
  markError: jest.fn(),
  markSubmitted: jest.fn(),
}));

const send = jest.fn();
let online = false;
// The "database": attemptSend re-reads the row, so tests mutate this.
let row: ChatMessage;

function pendingRow(): ChatMessage {
  return {
    _ID: 8,
    CHAT_ROOM_JID: '6@jewelchat.net',
    SENDER_MSG_ID: '8',
    MSG_TYPE: MSG_TYPE.TEXT,
    MSG_TEXT: 'Offline',
    IS_GROUP_MSG: 0,
    IS_FORWARD: 0,
    IS_REPLY: 0,
    REPLY_PARENT: null,
    IS_SUBMITTED: 0,
    IS_ERROR: 0,
  } as unknown as ChatMessage;
}

/** Lets the awaited DB calls inside attemptSend (and the send chain) settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  online = false;
  row = pendingRow();
  (getConnection as jest.Mock).mockImplementation(() => ({ send }));
  (isConnected as jest.Mock).mockImplementation(() => online);
  (onConnectionStatusChange as jest.Mock).mockReturnValue(() => {});
  (getMessageById as jest.Mock).mockImplementation(async () => ({ ...row }));
  (markSubmitted as jest.Mock).mockImplementation(async () => {
    row = { ...row, IS_SUBMITTED: 1 };
  });
  const { getPendingOutgoingMessages } = jest.requireMock('../database/messageRepository');
  (getPendingOutgoingMessages as jest.Mock).mockImplementation(async () =>
    row.IS_SUBMITTED ? [] : [{ ...row }],
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe('syncService send queue', () => {
  it('sends a message queued while offline exactly once after reconnecting', async () => {
    enqueueOutgoingMessage(pendingRow());
    await settle();
    expect(send).not.toHaveBeenCalled();

    // First retry (2 s) also fails offline and schedules another (4 s).
    await jest.advanceTimersByTimeAsync(2_000);
    expect(send).not.toHaveBeenCalled();

    // Network back: the reconnect flush sends it.
    online = true;
    await flushPendingMessages();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);

    // The leftover retry timer must not send it again.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('ignores overlapping flushes for the same message', async () => {
    online = true;
    await Promise.all([flushPendingMessages(), flushPendingMessages()]);
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends queued messages in the order they were written, even when their re-reads finish out of order', async () => {
    online = true;
    const rows = [11, 12, 13].map((id) => ({ ...pendingRow(), _ID: id, SENDER_MSG_ID: String(id) }));
    const sentIds: string[] = [];
    send.mockImplementation(() => sentIds.push(String(sentIds.length)));
    // The first row's re-read is the slowest: without a serial queue it would go out last.
    const delays: Record<number, number> = { 11: 30, 12: 10, 13: 0 };
    (getMessageById as jest.Mock).mockImplementation(
      (id: number) =>
        new Promise((resolve) => setTimeout(() => resolve(rows.find((r) => r._ID === id)), delays[id])),
    );
    const order: number[] = [];
    (markSubmitted as jest.Mock).mockImplementation(async (id: number) => {
      order.push(id);
    });
    for (const r of rows) enqueueOutgoingMessage(r);
    await jest.advanceTimersByTimeAsync(100);
    expect(order).toEqual([11, 12, 13]);
  });

  it('skips a stale copy whose row was already sent', async () => {
    online = true;
    row = { ...row, IS_SUBMITTED: 1 };
    enqueueOutgoingMessage(pendingRow());
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['video', MSG_TYPE.VIDEO, 11206],
    ['voice note', MSG_TYPE.VOICE, 4000],
    ['photo', MSG_TYPE.IMAGE, null],
  ])('puts the %s duration on the <media/> element', async (_kind, msgType, expected) => {
    online = true;
    row = {
      ...pendingRow(),
      MSG_TYPE: msgType,
      MEDIA_CLOUD: 'uploads/5/clip',
      MEDIA_CLOUD_THUMBNAIL: null,
      // A photo never has a duration; the stanza must not invent one.
      MEDIA_DURATION_MS: expected ?? 999,
    } as ChatMessage;
    enqueueOutgoingMessage({ ...row });
    await settle();
    expect(withMediaElement).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ msgType, link: 'uploads/5/clip', duration: expected }),
    );
  });
});

describe('syncService message kind', () => {
  it('puts the kind and forwarded flag in <meta/> too, since the group server drops the attributes', async () => {
    online = true;
    row = {
      ...pendingRow(),
      CHAT_ROOM_JID: 'room@muclight.jewelchat.net',
      IS_GROUP_MSG: 1,
      IS_FORWARD: 1,
      MSG_TYPE: MSG_TYPE.STICKER,
      MSG_TEXT: 'Sticker',
      MEDIA_CLOUD: 'https://x/s.gif',
      MEDIA_CLOUD_THUMBNAIL: null,
      MEDIA_DURATION_MS: null,
    } as ChatMessage;
    enqueueOutgoingMessage({ ...row });
    await settle();
    expect(withMetaElement).toHaveBeenCalledWith(expect.anything(), {
      msgType: MSG_TYPE.STICKER,
      isForwarded: true,
    });
  });

  it('sends a plain text message as kind TEXT, not forwarded', async () => {
    online = true;
    enqueueOutgoingMessage({ ...row });
    await settle();
    expect(withMetaElement).toHaveBeenCalledWith(expect.anything(), {
      msgType: MSG_TYPE.TEXT,
      isForwarded: false,
    });
  });
});
