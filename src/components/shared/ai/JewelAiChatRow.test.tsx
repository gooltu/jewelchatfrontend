import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import { JewelAiChatRow, resetJewelAiChatRowForTests } from './JewelAiChatRow';

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

const mockAi = { enabled: false };
jest.mock('@hooks/useJewelAi', () => ({
  useJewelAi: () => mockAi,
  useAiThreads: () => ({ threads: [], loading: false }),
}));
jest.mock('@services/aiService', () => ({ JEWEL_AI_NAME: 'Jewel AI', refreshAiCatalog: jest.fn(async () => undefined) }));
jest.mock('@services/chatService', () => ({ whenChatSynced: jest.fn(async () => undefined) }));

const aiService = jest.requireMock('@services/aiService');

beforeEach(() => {
  jest.clearAllMocks();
  resetJewelAiChatRowForTests();
});

function renderRow(query = '', onPress = jest.fn()) {
  return render(
    <ThemeProvider>
      <JewelAiChatRow query={query} onPress={onPress} />
    </ThemeProvider>,
  );
}

describe('JewelAiChatRow', () => {
  it('is hidden while Jewel AI is off, and reads the catalog after the chat sync', async () => {
    mockAi.enabled = false;
    await renderRow();
    expect(screen.queryByTestId('chat-list.row.jewel-ai')).toBeNull();
    await waitFor(() => expect(aiService.refreshAiCatalog).toHaveBeenCalledTimes(1));
  });

  it('opens the AI chats when on', async () => {
    mockAi.enabled = true;
    const onPress = jest.fn();
    await renderRow('', onPress);
    await userEvent.setup().press(screen.getByTestId('chat-list.row.jewel-ai'));
    expect(onPress).toHaveBeenCalled();
  });

  it('follows the chat search', async () => {
    mockAi.enabled = true;
    await renderRow('asha');
    expect(screen.queryByTestId('chat-list.row.jewel-ai')).toBeNull();
  });
});
