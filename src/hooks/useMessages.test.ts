// useMessages.loadThrough: what a tap on a reply's quote relies on to bring
// an original message that's further back than the loaded pages into the list.
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ChatMessage } from '@app-types/chat';
import { useMessages } from './useMessages';

const ROOM = '42@jewelchat.net';
const OTHER_ROOM = '43@jewelchat.net';

// 100 messages in ROOM: _ID === SEQUENCE, 1 (oldest) .. 100 (newest), plus
// one in another room.
const history: ChatMessage[] = Array.from({ length: 100 }, (_, i) => ({
  _ID: i + 1,
  SEQUENCE: i + 1,
  CHAT_ROOM_JID: ROOM,
  CREATED_TIME: i + 1,
})) as ChatMessage[];
const elsewhere = { _ID: 500, SEQUENCE: 1, CHAT_ROOM_JID: OTHER_ROOM } as ChatMessage;

const mockGetMessagesPage = jest.fn(
  async (room: string, options: { beforeSequence?: number; limit?: number }) => {
    const limit = options.limit ?? 30;
    const rows = history
      .filter((m) => m.CHAT_ROOM_JID === room)
      .filter((m) => options.beforeSequence === undefined || m.SEQUENCE < options.beforeSequence)
      .sort((a, b) => b.SEQUENCE - a.SEQUENCE)
      .slice(0, limit);
    return {
      messages: rows,
      nextCursor: rows.length === limit ? rows[rows.length - 1].SEQUENCE : null,
    };
  },
);
const mockGetMessageById = jest.fn(
  async (id: number) => [...history, elsewhere].find((m) => m._ID === id) ?? null,
);
jest.mock('@database/messageRepository', () => ({
  getMessagesPage: (room: string, options: { beforeSequence?: number; limit?: number }) =>
    mockGetMessagesPage(room, options),
  getMessageById: (id: number) => mockGetMessageById(id),
}));
jest.mock('@services/chatService', () => ({ subscribeToRoom: () => () => {} }));

async function renderLoaded() {
  const hook = await renderHook(() => useMessages(ROOM, 10));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.messages).toHaveLength(10);
  mockGetMessagesPage.mockClear();
  mockGetMessageById.mockClear();
  return hook;
}

const ids = (messages: ChatMessage[]) => messages.map((m) => m._ID);

describe('useMessages.loadThrough', () => {
  it('resolves true at once for a message that is already loaded', async () => {
    const { result } = await renderLoaded();

    let found = false;
    await act(async () => {
      found = await result.current.loadThrough(95);
    });

    expect(found).toBe(true);
    expect(mockGetMessagesPage).not.toHaveBeenCalled();
  });

  it('pages back until an older message is loaded, keeping newest-first order', async () => {
    const { result } = await renderLoaded();

    let found = false;
    await act(async () => {
      found = await result.current.loadThrough(55);
    });

    expect(found).toBe(true);
    // Newest page was 100..91; three more pages reach 61..51.
    expect(mockGetMessagesPage).toHaveBeenCalledTimes(4);
    expect(ids(result.current.messages)).toEqual(
      Array.from({ length: 50 }, (_, i) => 100 - i),
    );
    expect(result.current.hasMore).toBe(true);
  });

  it('leaves loadMore carrying on from where it stopped', async () => {
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.loadThrough(55);
    });
    await act(async () => {
      await result.current.loadMore();
    });

    expect(ids(result.current.messages).slice(-10)).toEqual([50, 49, 48, 47, 46, 45, 44, 43, 42, 41]);
    expect(new Set(ids(result.current.messages)).size).toBe(result.current.messages.length);
  });

  it('resolves false without paging for a message that no longer exists', async () => {
    const { result } = await renderLoaded();

    let found = true;
    await act(async () => {
      found = await result.current.loadThrough(9999);
    });

    expect(found).toBe(false);
    expect(mockGetMessagesPage).not.toHaveBeenCalled();
    expect(result.current.messages).toHaveLength(10);
  });

  it('resolves false without paging for a message in another chat', async () => {
    const { result } = await renderLoaded();

    let found = true;
    await act(async () => {
      found = await result.current.loadThrough(500);
    });

    expect(found).toBe(false);
    expect(mockGetMessagesPage).not.toHaveBeenCalled();
  });
});
