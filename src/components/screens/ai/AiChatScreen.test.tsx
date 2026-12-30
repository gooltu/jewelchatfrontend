// AiChatScreen: sending creates the thread and asks; a streaming answer shows
// its text and Stop; an out-of-answers answer offers another model or the
// game; the header's model button opens "Answer with".
import 'react-native-gesture-handler/jestSetup';
import { Share } from 'react-native';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import type { RootScreenProps } from '@navigation/types';
import type { AiMessage, AiModel, AiThread, AiWallet } from '@app-types/ai';
import { AiChatScreen } from './AiChatScreen';

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const MODELS: AiModel[] = [
  { key: 'llama', name: 'Llama', maker: 'Meta', kind: 'chat', tier: 'fast', unit: 'answer', available: true },
  { key: 'deepseek', name: 'DeepSeek', maker: 'DeepSeek', kind: 'chat', tier: 'fast', unit: 'answer', available: true },
];
const WALLET: AiWallet = {
  autoOrder: ['llama', 'deepseek'],
  models: [
    { key: 'llama', unit: 'answer', units: 0, heldUnits: 0, lots: [] },
    { key: 'deepseek', unit: 'answer', units: 5, heldUnits: 0, lots: [] },
  ],
};
const THREAD: AiThread = {
  _ID: 1,
  OWNER_USER_ID: '7',
  TITLE: 'Diwali wish',
  MODEL_CHOICE: 'auto',
  IS_PINNED: 0,
  CREATED_TIME: 1,
  UPDATED_TIME: 1,
  LAST_PREVIEW: null,
};

const mockState: {
  active: unknown;
  thread: AiThread | null;
  messages: AiMessage[];
} = { active: null, thread: null, messages: [] };

jest.mock('@hooks/useJewelAi', () => ({
  useJewelAi: () => ({ enabled: true, availability: 'enabled', models: MODELS, wallet: WALLET, active: mockState.active }),
  useLoadJewelAi: () => undefined,
  useAiThread: () => ({ thread: mockState.thread, messages: mockState.messages, loading: false }),
}));

// The real helpers (wording, model maths), with the actions faked.
jest.mock('@services/gameService', () => ({ showAiGifts: jest.fn() }));
jest.mock('@services/aiService', () => {
  const helpers = jest.requireActual('@services/aiService');
  return {
    ...helpers,
    modelName: (key: string | null, models = MODELS) => helpers.modelName(key, models),
    costLabel: (key: string | null) => (key ? `uses 1 ${helpers.modelName(key, MODELS)} answer` : 'uses 1 answer'),
    askInThread: jest.fn(async () => ({ ok: true, text: 'x', model: 'llama' })),
    retryAnswer: jest.fn(async () => ({ ok: true, text: 'x', model: 'deepseek' })),
    createThread: jest.fn(async () => ({ ...THREAD, _ID: 42 })),
    setThreadModelChoice: jest.fn(async () => undefined),
    setThreadPinned: jest.fn(),
    renameThread: jest.fn(),
    deleteThread: jest.fn(),
    cancelActiveAnswer: jest.fn(),
  };
});
// aiService's own imports, so the real helpers load without a device.
jest.mock('@store/index', () => ({ store: { getState: () => ({ ai: { models: [] }, auth: {} }), dispatch: jest.fn() } }));
jest.mock('@gameserver/client', () => ({ gameserverClient: {} }));
jest.mock('@gameserver/aiStream', () => ({ streamAiChat: jest.fn() }));
jest.mock('@database/aiThreadRepository', () => ({}));
jest.mock('@database/messageRepository', () => ({}));
jest.mock('@services/identityService', () => ({}));
jest.mock('@services/chatService', () => ({}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@services/aiDocumentService', () => ({
  AiDocumentExpiredError: class extends Error {},
  isDocumentExpired: jest.fn(() => false),
  printDocument: jest.fn(async () => undefined),
  copyDocumentText: jest.fn(async () => undefined),
  prefetchDocument: jest.fn(),
  forgetDocuments: jest.fn(),
}));

const aiService = jest.requireMock('@services/aiService');
const docService = jest.requireMock('@services/aiDocumentService');

const DOC_ID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
const PREFIX = `uploads/aidocs/7/${DOC_ID}/`;
const DOC = {
  kind: 'report',
  title: 'Six largest cities',
  size: 'short',
  status: 'done',
  docId: DOC_ID,
  prefix: PREFIX,
  progress: null,
  outline: ['Delhi', 'Mumbai'],
  sections: 3,
  charts: 1,
  units: 1,
};

const navigation = {
  addListener: jest.fn(() => () => undefined),
  navigate: jest.fn(),
  setOptions: jest.fn(),
  setParams: jest.fn(),
  goBack: jest.fn(),
};

function msg(id: number, role: 'user' | 'assistant', text: string, extra: Partial<AiMessage> = {}): AiMessage {
  return { _ID: id, THREAD_ID: 1, ROLE: role, TEXT: text, MODEL: null, MODEL_CHOICE: 'auto', STATUS: 'done', ERROR_CODE: null, CREATED_TIME: id, ...extra };
}

async function renderScreen(threadId?: number) {
  const user = userEvent.setup();
  await render(
    <ThemeProvider>
      <AiChatScreen
        navigation={navigation as unknown as RootScreenProps<'AiChat'>['navigation']}
        route={{ key: 'AiChat-1', name: 'AiChat', params: threadId ? { threadId } : {} } as unknown as RootScreenProps<'AiChat'>['route']}
      />
    </ThemeProvider>,
  );
  return user;
}

/** The header actions the screen last set. */
function headerAction(key: string): { onPress: () => void; label: string } {
  const calls = navigation.setOptions.mock.calls;
  const options = calls[calls.length - 1][0];
  return options.headerProps.actions.find((a: { key: string }) => a.key === key);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.active = null;
  mockState.thread = null;
  mockState.messages = [];
});

describe('AiChatScreen', () => {
  it('a new chat creates its thread on the first question, then asks', async () => {
    const user = await renderScreen();
    expect(screen.getByTestId('ai-chat.empty')).toBeOnTheScreen();
    expect(screen.getByTestId('ai-chat.disclaimer')).toBeOnTheScreen();

    await user.type(screen.getByTestId('ai-chat.composer.input'), 'Write a Diwali wish');
    await user.press(screen.getByTestId('ai-chat.composer.send'));

    expect(aiService.createThread).toHaveBeenCalledWith('auto');
    expect(aiService.askInThread).toHaveBeenCalledWith(42, 'Write a Diwali wish');
    expect(navigation.setParams).toHaveBeenCalledWith({ threadId: 42 });
  });

  it('the composer is text only: no attach or mic, Send waits for text', async () => {
    await renderScreen();
    expect(screen.queryByTestId('ai-chat.composer.attach')).toBeNull();
    expect(screen.queryByTestId('ai-chat.composer.mic')).toBeNull();
    expect(screen.getByTestId('ai-chat.composer.send')).toBeDisabled();
  });

  it('shows the cost before spending, in answers', async () => {
    await renderScreen();
    expect(screen.getByTestId('ai-chat.cost')).toHaveTextContent('Each question uses 1 DeepSeek answer');
  });

  it('streams the answer in and Stop cancels it', async () => {
    mockState.thread = THREAD;
    mockState.messages = [msg(1, 'user', 'Hi'), msg(2, 'assistant', '', { STATUS: 'streaming' })];
    mockState.active = { requestId: 'r', target: { kind: 'thread', threadId: 1, messageId: 2 }, phase: 'streaming', model: 'llama', text: 'Hello th' };
    const user = await renderScreen(1);

    expect(screen.getByText('Hello th')).toBeOnTheScreen();
    expect(screen.getByText('Llama is answering…')).toBeOnTheScreen();
    await user.press(screen.getByTestId('ai-chat.stop'));
    expect(aiService.cancelActiveAnswer).toHaveBeenCalled();
  });

  it('names the model under a finished answer and marks a stopped one', async () => {
    mockState.thread = THREAD;
    mockState.messages = [
      msg(1, 'user', 'Hi'),
      msg(2, 'assistant', 'Hello!', { MODEL: 'llama' }),
      msg(3, 'user', 'More'),
      msg(4, 'assistant', 'Par', { MODEL: 'llama', STATUS: 'cancelled' }),
    ];
    await renderScreen(1);
    expect(screen.getByTestId('ai-chat.message.2.model')).toHaveTextContent('Llama · Auto');
    expect(screen.getByTestId('ai-chat.message.4.model')).toHaveTextContent('Stopped');
  });

  it('out of answers for a picked model offers Fast or the game', async () => {
    mockState.thread = { ...THREAD, MODEL_CHOICE: 'llama' };
    mockState.messages = [msg(1, 'user', 'Hi'), msg(2, 'assistant', '', { STATUS: 'failed', ERROR_CODE: 'no_balance', MODEL_CHOICE: 'llama' })];
    const user = await renderScreen(1);

    expect(screen.getByText('Llama answers used up')).toBeOnTheScreen();
    await user.press(screen.getByTestId('ai-chat.message.2.out-of-answers.answer-with'));
    expect(aiService.retryAnswer).toHaveBeenCalledWith(1, 2, 'auto');

    await user.press(screen.getByTestId('ai-chat.message.2.out-of-answers.win-more'));
    expect(navigation.navigate).toHaveBeenCalledWith('App', { screen: 'GameTab' });
    expect(jest.requireMock('@services/gameService').showAiGifts).toHaveBeenCalled();
  });

  it('other failures say why and can be retried', async () => {
    mockState.thread = THREAD;
    mockState.messages = [msg(1, 'user', 'Hi'), msg(2, 'assistant', '', { STATUS: 'failed', ERROR_CODE: 'resting' })];
    const user = await renderScreen(1);
    expect(screen.getByText('Jewel AI is resting. Try again soon.')).toBeOnTheScreen();
    await user.press(screen.getByTestId('ai-chat.message.2.retry'));
    expect(aiService.retryAnswer).toHaveBeenCalledWith(1, 2, undefined);
  });

  it('the model button opens Answer with, and a pick sticks to the chat', async () => {
    mockState.thread = THREAD;
    const user = await renderScreen(1);
    await act(() => headerAction('model').onPress());

    expect(screen.getByTestId('ai-model-picker')).toBeOnTheScreen();
    await user.press(screen.getByTestId('ai-model-picker.model.deepseek'));
    expect(aiService.setThreadModelChoice).toHaveBeenCalledWith(1, 'deepseek');
  });

  describe('selecting messages: copy, forward and share', () => {
    beforeEach(() => {
      mockState.thread = THREAD;
      mockState.messages = [
        msg(1, 'user', 'Show a table'),
        msg(2, 'assistant', '### Cities\n\n| City | People |\n| --- | --- |\n| Mumbai | 21 |', { MODEL: 'deepseek' }),
        msg(3, 'user', 'Another'),
        msg(4, 'assistant', 'Par', { STATUS: 'streaming' }),
      ];
    });

    /** The header options the screen last set. */
    function lastOptions() {
      const calls = navigation.setOptions.mock.calls;
      return calls[calls.length - 1][0];
    }

    it('long-press selects, taps add more, and the bar stands in for the header', async () => {
      const user = await renderScreen(1);
      expect(screen.queryByTestId('ai-chat.selection')).toBeNull();

      await user.longPress(screen.getByTestId('ai-chat.message.2'));
      expect(screen.getByTestId('ai-chat.selection.count')).toHaveTextContent('1');
      expect(screen.getByTestId('ai-chat.message.2.selected')).toBeOnTheScreen();
      expect(lastOptions().headerShown).toBe(false);
      // Same bar as a chat, without Star and Delete; Share added.
      expect(screen.queryByTestId('ai-chat.selection.star')).toBeNull();
      expect(screen.queryByTestId('ai-chat.selection.delete')).toBeNull();
      expect(screen.getByTestId('ai-chat.selection.share')).toBeOnTheScreen();

      await user.press(screen.getByTestId('ai-chat.message.1.select-toggle'));
      expect(screen.getByTestId('ai-chat.selection.count')).toHaveTextContent('2');

      await user.press(screen.getByTestId('ai-chat.message.2.select-toggle'));
      await user.press(screen.getByTestId('ai-chat.message.1.select-toggle'));
      expect(screen.queryByTestId('ai-chat.selection')).toBeNull();
    });

    it('Copy takes the selection in chat order, the answer as plain text', async () => {
      const user = await renderScreen(1);
      await user.longPress(screen.getByTestId('ai-chat.message.2'));
      await user.press(screen.getByTestId('ai-chat.message.1.select-toggle'));
      await user.press(screen.getByTestId('ai-chat.selection.copy'));

      const copied: string = jest.requireMock('expo-clipboard').setStringAsync.mock.calls[0][0];
      expect(copied.startsWith('Show a table\n\nCities')).toBe(true);
      expect(copied).not.toContain('###');
      expect(copied).toContain('Mumbai');
      expect(screen.queryByTestId('ai-chat.selection')).toBeNull();
    });

    it('Forward sends the texts in chat order, the answer with its model', async () => {
      const user = await renderScreen(1);
      await user.longPress(screen.getByTestId('ai-chat.message.2'));
      await user.press(screen.getByTestId('ai-chat.message.1.select-toggle'));
      await user.press(screen.getByTestId('ai-chat.selection.forward'));
      expect(navigation.navigate).toHaveBeenCalledWith('ForwardMessage', {
        texts: [
          { text: 'Show a table', aiModel: null },
          { text: mockState.messages[1].TEXT, aiModel: 'deepseek' },
        ],
      });
    });

    it('Share opens the system share sheet with plain text', async () => {
      const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
      const user = await renderScreen(1);
      await user.longPress(screen.getByTestId('ai-chat.message.1'));
      await user.press(screen.getByTestId('ai-chat.selection.share'));
      expect(share).toHaveBeenCalledWith({ message: 'Show a table' });
    });

    it('an answer still coming in cannot be selected', async () => {
      mockState.active = { target: { kind: 'thread', threadId: 1, messageId: 4 }, text: 'Partial', model: 'llama' };
      const user = await renderScreen(1);
      await user.longPress(screen.getByTestId('ai-chat.message.4'));
      expect(screen.queryByTestId('ai-chat.selection')).toBeNull();
    });

    it('says where a forward went when the picker returns', async () => {
      await renderScreen(1);
      expect(screen.queryByTestId('ai-chat.toast.done')).toBeNull();
      // ForwardMessageScreen pops back with these merged into the params.
      await screen.rerender(
        <ThemeProvider>
          <AiChatScreen
            navigation={navigation as unknown as RootScreenProps<'AiChat'>['navigation']}
            route={{ key: 'AiChat-1', name: 'AiChat', params: { threadId: 1, forwardedCount: 2, forwardedAt: 123 } } as unknown as RootScreenProps<'AiChat'>['route']}
          />
        </ThemeProvider>,
      );
      expect(screen.getByTestId('ai-chat.toast.done')).toHaveTextContent(/Forwarded to 2 chats/);
    });
  });

  describe('documents', () => {
    it('shows a document being written with its progress', async () => {
      mockState.thread = THREAD;
      mockState.messages = [msg(1, 'user', 'Report'), msg(2, 'assistant', '', { STATUS: 'streaming' })];
      mockState.active = {
        requestId: 'r',
        target: { kind: 'thread', threadId: 1, messageId: 2 },
        phase: 'streaming',
        model: 'llama',
        text: 'Here is a short report.',
        document: { ...DOC, status: 'writing', progress: { section: 2, of: 3 }, sections: null, charts: null },
      };
      await renderScreen(1);
      expect(screen.getByText('Here is a short report.')).toBeOnTheScreen();
      expect(screen.getByTestId('ai-chat.message.2.aiDocument.meta')).toHaveTextContent('Writing section 2 of 3…');
      expect(screen.getByText('Llama is writing a document…')).toBeOnTheScreen();
      expect(screen.queryByTestId('ai-chat.message.2.aiDocument.open')).toBeNull();
    });

    it('a finished document opens, sends to a chat, downloads and copies', async () => {
      mockState.thread = THREAD;
      mockState.messages = [msg(1, 'user', 'Report'), msg(2, 'assistant', 'Here it is.', { MODEL: 'llama', DOCUMENT: JSON.stringify(DOC) })];
      const user = await renderScreen(1);

      expect(screen.getByTestId('ai-chat.message.2.aiDocument.title')).toHaveTextContent('Six largest cities');
      expect(screen.getByTestId('ai-chat.message.2.aiDocument.meta')).toHaveTextContent('3 sections · 1 chart · Uses 2 answers');

      await user.press(screen.getByTestId('ai-chat.message.2.aiDocument.open'));
      expect(navigation.navigate).toHaveBeenCalledWith('AiDocument', { document: expect.stringContaining(PREFIX) });

      await user.press(screen.getByTestId('ai-chat.message.2.aiDocument.send'));
      const forward = navigation.navigate.mock.calls.find((c) => c[0] === 'ForwardMessage');
      expect(forward?.[1].texts).toEqual([
        { text: '📄 Six largest cities', aiModel: 'llama', aiDocument: expect.stringContaining(PREFIX) },
      ]);
      // What goes to a friend never says what it cost.
      expect(JSON.parse(forward?.[1].texts[0].aiDocument).units).toBeNull();

      await user.press(screen.getByTestId('ai-chat.message.2.aiDocument.download'));
      expect(docService.printDocument).toHaveBeenCalledWith(expect.objectContaining({ docId: DOC_ID }));
      await user.press(screen.getByTestId('ai-chat.message.2.aiDocument.copy'));
      expect(docService.copyDocumentText).toHaveBeenCalled();
      expect(await screen.findByTestId('ai-chat.toast.done')).toHaveTextContent('Document copied');
    });

    it('a failed document says the answers came back and can be asked again', async () => {
      mockState.thread = THREAD;
      mockState.messages = [
        msg(1, 'user', 'Report'),
        msg(2, 'assistant', 'Here it is.', { MODEL: 'llama', DOCUMENT: JSON.stringify({ ...DOC, status: 'failed', prefix: null }) }),
      ];
      const user = await renderScreen(1);
      expect(screen.getByTestId('ai-chat.message.2.aiDocument.meta')).toHaveTextContent(/Answers given back/);
      await user.press(screen.getByTestId('ai-chat.message.2.aiDocument.retry'));
      expect(aiService.retryAnswer).toHaveBeenCalledWith(1, 2, undefined);
    });

    it('an expired document cannot be opened', async () => {
      docService.isDocumentExpired.mockReturnValueOnce(true);
      mockState.thread = THREAD;
      mockState.messages = [msg(1, 'user', 'Report'), msg(2, 'assistant', 'Here it is.', { MODEL: 'llama', DOCUMENT: JSON.stringify(DOC) })];
      await renderScreen(1);
      expect(screen.getByTestId('ai-chat.message.2.aiDocument.meta')).toHaveTextContent('No longer available');
      expect(screen.queryByTestId('ai-chat.message.2.aiDocument.open')).toBeNull();
    });
  });
});
