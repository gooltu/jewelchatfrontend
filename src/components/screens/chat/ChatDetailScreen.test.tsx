// ChatDetailScreen touch behaviour on message bubbles:
// - Long-pressing a photo or video starts selection mode, like any other
//   message; tapping one opens it in MediaViewer.
// - Tapping a reply's quote scrolls to the original message, paging it in
//   first when it's older than what's loaded.
//
// userEvent (not fireEvent) on purpose: it delivers the touch to the
// innermost touchable under the finger, as a device does. That's what broke
// long-press on media: the media was its own Pressable, so it took the touch
// and the bubble's onLongPress never ran.
import 'react-native-gesture-handler/jestSetup';
import { FlatList } from 'react-native';
import { act, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import { MSG_TYPE, type ChatMessage } from '@app-types/chat';
import type { RootScreenProps } from '@navigation/types';
import { ChatDetailScreen } from './ChatDetailScreen';

// Jest mock factories can't use `import`.
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-audio', () => ({
  useAudioRecorder: () => ({ record: jest.fn(), stop: jest.fn(), prepareToRecordAsync: jest.fn() }),
  useAudioPlayer: () => ({ play: jest.fn(), pause: jest.fn(), seekTo: jest.fn() }),
  useAudioPlayerStatus: () => ({ playing: false, currentTime: 0, duration: 0 }),
  AudioModule: { requestRecordingPermissionsAsync: jest.fn() },
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: jest.fn(),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const ME = '1000@jewelchat.net';
const PEER = '42@jewelchat.net';

function msg(fields: Partial<ChatMessage> & Pick<ChatMessage, '_ID'>): ChatMessage {
  return {
    SENDER_MSG_ID: `m${fields._ID}`,
    SEQUENCE: fields._ID,
    CHAT_ROOM_JID: PEER,
    CREATOR_JID: PEER,
    MSG_TYPE: MSG_TYPE.TEXT,
    MSG_TEXT: `message ${fields._ID}`,
    CREATED_TIME: new Date(2026, 11, 20, 10, fields._ID).getTime(),
    IS_REPLY: 0,
    REPLY_PARENT: null,
    IS_FORWARD: 0,
    IS_SUBMITTED: 1,
    IS_DELIVERED: 1,
    IS_READ: 1,
    IS_ERROR: 0,
    MEDIA_UPLOADED: 1,
    ...fields,
  } as ChatMessage;
}

// A 1:1 message's SENDER_NAME is the sender's XMPP resource, never a name.
const older = msg({ _ID: 5, MSG_TEXT: 'from last week', SENDER_NAME: '1797-807439-606468-17d5a4c1028f9c5a' });
const photo = msg({
  _ID: 10,
  MSG_TYPE: MSG_TYPE.IMAGE,
  MSG_TEXT: null,
  MEDIA_CLOUD: 'media/photo.jpg',
  MEDIA_WIDTH: 400,
  MEDIA_HEIGHT: 300,
});
const video = msg({
  _ID: 11,
  MSG_TYPE: MSG_TYPE.VIDEO,
  MSG_TEXT: null,
  MEDIA_CLOUD: 'media/clip.mp4',
  MEDIA_CLOUD_THUMBNAIL: 'media/clip-thumb.jpg',
  MEDIA_DURATION_MS: 5000,
});
const replyToPhoto = msg({ _ID: 12, CREATOR_JID: ME, IS_REPLY: 1, REPLY_PARENT: photo._ID });
const replyToOlder = msg({ _ID: 13, CREATOR_JID: ME, IS_REPLY: 1, REPLY_PARENT: older._ID });
const replyToDeleted = msg({ _ID: 14, CREATOR_JID: ME, IS_REPLY: 1, REPLY_PARENT: 999 });

// Newest first, as useMessages returns them. `older` is only in "SQLite":
// loadThrough pages it in.
// A Jewel AI answer forwarded from an AI chat: Markdown, with its model.
const forwardedAnswer = msg({
  _ID: 15,
  CREATOR_JID: ME,
  IS_FORWARD: 1,
  AI_MODEL: 'deepseek',
  MSG_TEXT: '### Cities\n\n| City | People |\n| --- | --- |\n| Mumbai | 21 |',
});
// A Jewel AI document a friend sent (`<aidoc/>`): their message, drawn as its card.
const DOC_PREFIX = 'uploads/aidocs/8/0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8/';
const receivedDocument = msg({
  _ID: 16,
  AI_MODEL: 'llama',
  MSG_TEXT: '📄 Six largest cities',
  AI_DOCUMENT: JSON.stringify({ kind: 'report', title: 'Six largest cities', size: 'short', status: 'done', prefix: DOC_PREFIX, sections: 3, charts: 1 }),
});
const mockLoaded = [receivedDocument, forwardedAnswer, replyToDeleted, replyToOlder, replyToPhoto, video, photo];
const mockInDb = [...mockLoaded, older];
const mockLoadThrough = jest.fn();

jest.mock('@hooks/useMessages', () => {
  const { useCallback, useState } = require('react');
  return {
    useMessages: () => {
      const [messages, setMessages] = useState(mockLoaded);
      const loadThrough = useCallback(
        async (id: number) => {
          mockLoadThrough(id);
          if (messages.some((m: ChatMessage) => m._ID === id)) return true;
          const row = mockInDb.find((m) => m._ID === id);
          if (!row) return false;
          setMessages((prev: ChatMessage[]) => [...prev, row]);
          return true;
        },
        [messages],
      );
      return { messages, loading: false, hasMore: false, loadMore: jest.fn(), loadThrough };
    },
  };
});
jest.mock('@database/messageRepository', () => ({
  ...jest.requireActual('@database/messageRepository'),
  getMessageById: async (id: number) => mockInDb.find((m) => m._ID === id) ?? null,
}));
jest.mock('@hooks/useMessageReactions', () => ({ useMessageReactions: () => [] }));
jest.mock('@hooks/useMediaPicker', () => ({
  useMediaPicker: () => ({ items: [], loading: false, error: null, query: '', onSearch: jest.fn() }),
}));
jest.mock('@hooks/useAvatarSource', () => ({
  useAvatarSource: () => undefined,
  useRefreshProfilePicOnOpen: () => undefined,
}));
jest.mock('@hooks/useContact', () => ({ useContact: () => null }));
jest.mock('@hooks/useDisplayName', () => ({ useDisplayName: () => null }));
jest.mock('@hooks/useAppState', () => ({ setTransientBackgroundExpected: jest.fn() }));
jest.mock('@hooks/useCanPickJewel', () => ({ useCanPickJewel: () => true }));
jest.mock('@hooks/useResolvedMediaUri', () => ({
  useResolvedMediaUri: () => 'file:///thumb.jpg',
  useResolvedMedia: () => ({ uri: 'file:///thumb.jpg', expired: false }),
}));
jest.mock('@hooks/useCachedMediaUri', () => ({ useCachedMediaUri: () => 'file:///photo.jpg' }));
jest.mock('@hooks/useVoicePlayback', () => ({
  useVoicePlayback: () => ({ playing: false, progress: 0, toggle: jest.fn() }),
}));
jest.mock('@store/hooks', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ auth: { jid: ME } }),
}));
jest.mock('@store/slices/chatSlice', () => ({
  typingSelectors: { selectById: () => undefined },
  presenceSelectors: { selectById: () => undefined },
}));
jest.mock('@services/authService', () => ({ flushPickedJewels: jest.fn() }));
jest.mock('@services/chatService', () => ({
  setActiveConversation: jest.fn(),
  resolveUnknownSender: jest.fn(async () => {}),
}));
jest.mock('@services/unknownSenderService', () => ({}));
// Jewel AI is off here (its own tests cover it); the screen only needs the
// helpers it calls while rendering.
jest.mock('@hooks/useJewelAi', () => ({
  useJewelAi: () => ({ enabled: false, wallet: null, models: [], active: null }),
}));
jest.mock('@services/gameService', () => ({ showAiGifts: jest.fn() }));
jest.mock('@services/aiDocumentService', () => ({ isDocumentExpired: () => false }));
jest.mock('@services/aiService', () => ({
  JEWEL_AI_NAME: 'Jewel AI',
  JEWEL_AI_MENTION: '@Jewel AI',
  CATCH_UP_MIN_UNREAD: 30,
  modelName: (key: string | null) => key ?? 'Auto',
  hasJewelAiMention: () => false,
}));
jest.mock('@media/mediaUploadService', () => ({ msToClockString: () => '0:05' }));
jest.mock('./ChatListScreen', () => ({ initialsFor: () => 'A' }));
/* eslint-enable @typescript-eslint/no-require-imports */

const navigation = {
  navigate: jest.fn(),
  setOptions: jest.fn(),
  addListener: jest.fn(() => () => {}),
};
const route = { key: 'ChatDetail-1', name: 'ChatDetail', params: { chatRoomJid: PEER, title: 'Asha', isGroup: false } };

const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});

const bubbleID = (m: ChatMessage) => `chat-detail.message.${m.SENDER_MSG_ID}`;

async function renderScreen() {
  const user = userEvent.setup();
  await render(
    <ThemeProvider>
      <ChatDetailScreen
        navigation={navigation as unknown as RootScreenProps<'ChatDetail'>['navigation']}
        route={route as unknown as RootScreenProps<'ChatDetail'>['route']}
      />
    </ThemeProvider>,
  );
  return user;
}

/** List index of a message: newest first, with one day divider after the oldest. */
const indexOf = (m: ChatMessage, list: ChatMessage[]) => list.findIndex((x) => x._ID === m._ID);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('ChatDetailScreen media bubbles', () => {
  it.each([
    ['photo', photo],
    ['video', video],
  ])('long-pressing a %s selects it instead of opening it', async (_kind, message) => {
    const user = await renderScreen();

    await user.longPress(screen.getByTestId(`${bubbleID(message)}.media`));

    expect(screen.getByTestId('chat-detail.selection')).toBeOnTheScreen();
    expect(screen.getByTestId(`${bubbleID(message)}.selected`)).toBeOnTheScreen();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('opens a tapped photo in the media viewer', async () => {
    const user = await renderScreen();

    await user.press(screen.getByTestId(`${bubbleID(photo)}.media`));

    expect(navigation.navigate).toHaveBeenCalledWith('MediaViewer', {
      kind: 'image',
      key: 'media/photo.jpg',
    });
  });

  it('opens a tapped video in the media viewer', async () => {
    const user = await renderScreen();

    await user.press(screen.getByTestId(`${bubbleID(video)}.media`));

    expect(navigation.navigate).toHaveBeenCalledWith('MediaViewer', {
      kind: 'video',
      key: 'media/clip.mp4',
      thumbnailKey: 'media/clip-thumb.jpg',
    });
  });

  it('toggles selection, not the viewer, when a photo is tapped while selecting', async () => {
    const user = await renderScreen();

    await user.longPress(screen.getByTestId(`${bubbleID(video)}.media`));
    await user.press(screen.getByTestId(`${bubbleID(photo)}.select-toggle`));

    expect(screen.getByTestId(`${bubbleID(photo)}.selected`)).toBeOnTheScreen();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});

describe('ChatDetailScreen reply quotes', () => {
  it('scrolls to a loaded original and highlights it', async () => {
    const user = await renderScreen();
    const row = () => screen.getByTestId(`${bubbleID(photo)}.row`);
    expect(row()).not.toHaveStyle({ backgroundColor: expect.any(String) });

    await user.press(screen.getByTestId(`${bubbleID(replyToPhoto)}.quote`));

    expect(scrollToIndex).toHaveBeenCalledWith({
      index: indexOf(photo, mockLoaded),
      animated: true,
      viewPosition: 0.5,
    });
    expect(row()).toHaveStyle({ backgroundColor: expect.any(String) });
  });

  it('pages in an older original before scrolling to it', async () => {
    const user = await renderScreen();
    expect(screen.queryByTestId(`${bubbleID(older)}.row`)).toBeNull();

    await user.press(screen.getByTestId(`${bubbleID(replyToOlder)}.quote`));

    expect(mockLoadThrough).toHaveBeenCalledWith(older._ID);
    await waitFor(() =>
      expect(scrollToIndex).toHaveBeenCalledWith({
        index: indexOf(older, mockInDb),
        animated: true,
        viewPosition: 0.5,
      }),
    );
    expect(screen.getByTestId(`${bubbleID(older)}.row`)).toBeOnTheScreen();
  });

  it("names a 1:1 peer's quoted message by the chat's name, not its XMPP resource", async () => {
    await renderScreen();
    const quote = await screen.findByTestId(`${bubbleID(replyToOlder)}.quote`);

    await waitFor(() => expect(within(quote).getByText('Asha')).toBeOnTheScreen());
    expect(within(quote).queryByText(/1797-807439/)).toBeNull();
  });

  it('says so when the original was deleted', async () => {
    const user = await renderScreen();

    await user.press(screen.getByTestId(`${bubbleID(replyToDeleted)}.quote`));

    expect(await screen.findByTestId('chat-detail.toast.reply-missing')).toBeOnTheScreen();
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it('selects the reply instead of jumping while selecting', async () => {
    const user = await renderScreen();

    await user.longPress(screen.getByTestId(`${bubbleID(video)}.media`));
    await user.press(screen.getByTestId(`${bubbleID(replyToPhoto)}.select-toggle`));

    expect(screen.getByTestId(`${bubbleID(replyToPhoto)}.selected`)).toBeOnTheScreen();
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it('stops highlighting the original after a moment', async () => {
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await render(
        <ThemeProvider>
          <ChatDetailScreen
            navigation={navigation as unknown as RootScreenProps<'ChatDetail'>['navigation']}
            route={route as unknown as RootScreenProps<'ChatDetail'>['route']}
          />
        </ThemeProvider>,
      );
      const row = () => screen.getByTestId(`${bubbleID(photo)}.row`);

      await user.press(screen.getByTestId(`${bubbleID(replyToPhoto)}.quote`));
      expect(row()).toHaveStyle({ backgroundColor: expect.any(String) });

      await act(async () => {
        jest.advanceTimersByTime(1600);
      });
      expect(row()).not.toHaveStyle({ backgroundColor: expect.any(String) });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ChatDetailScreen forwarded Jewel AI answer', () => {
  it('draws the Markdown rich, as the forwarder\'s own message', async () => {
    await renderScreen();
    const bubble = screen.getByTestId(bubbleID(forwardedAnswer));
    expect(bubble).toHaveTextContent(/Cities/);
    expect(bubble).toHaveTextContent(/Mumbai/);
    expect(bubble).not.toHaveTextContent(/###|\| Mumbai \|/);
    expect(screen.getByTestId(`${bubbleID(forwardedAnswer)}.ai-model`)).toHaveTextContent('deepseek · AI answers can be wrong');
    // Our own message: no "Jewel AI · asked by" sender line.
    expect(screen.queryByText(/asked by/)).toBeNull();
  });
});

describe('ChatDetailScreen Jewel AI document', () => {
  it('draws the card as the sender\'s message and opens the document', async () => {
    const user = await renderScreen();
    const card = `${bubbleID(receivedDocument)}.aiDocument`;
    expect(screen.getByTestId(`${card}.title`)).toHaveTextContent('Six largest cities');
    expect(screen.getByTestId(`${card}.meta`)).toHaveTextContent('3 sections · 1 chart');
    // Only the asker sees what it cost, and a received card has only Open.
    expect(screen.getByTestId(`${card}.meta`)).not.toHaveTextContent(/answer/);
    expect(screen.queryByTestId(`${card}.send`)).toBeNull();
    expect(screen.getByTestId(`${bubbleID(receivedDocument)}.ai-model`)).toHaveTextContent('Jewel AI document · AI can be wrong');
    expect(screen.queryByText(/asked by/)).toBeNull();

    await user.press(screen.getByTestId(`${card}.open`));
    expect(navigation.navigate).toHaveBeenCalledWith('AiDocument', { document: receivedDocument.AI_DOCUMENT });
  });
});
