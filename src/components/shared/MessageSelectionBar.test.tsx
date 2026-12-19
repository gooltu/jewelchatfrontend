// The bar that replaces ChatDetailScreen's header in multi-select mode: its
// E2E ids (chat-detail.selection.*) and which actions it offers.
import 'react-native-gesture-handler/jestSetup';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import { MessageSelectionBar } from './MessageSelectionBar';

// Jest mock factories can't use `import`.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const ID = 'chat-detail.selection';

async function renderBar(props: Partial<Parameters<typeof MessageSelectionBar>[0]> = {}) {
  const handlers = {
    onCancel: jest.fn(),
    onForward: jest.fn(),
    onToggleStar: jest.fn(),
    onCopy: jest.fn(),
    onDelete: jest.fn(),
  };
  await render(
    <ThemeProvider>
      <MessageSelectionBar
        testID={ID}
        count={3}
        allStarred={false}
        canCopy
        {...handlers}
        {...props}
      />
    </ThemeProvider>,
  );
  return handlers;
}

describe('MessageSelectionBar', () => {
  it('shows the count and wires every action to its id', async () => {
    const handlers = await renderBar();
    expect(screen.getByTestId(`${ID}.count`)).toHaveTextContent('3');
    await fireEvent.press(screen.getByTestId(`${ID}.cancel`));
    await fireEvent.press(screen.getByTestId(`${ID}.forward`));
    await fireEvent.press(screen.getByTestId(`${ID}.star`));
    await fireEvent.press(screen.getByTestId(`${ID}.copy`));
    await fireEvent.press(screen.getByTestId(`${ID}.delete`));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(handlers.onForward).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleStar).toHaveBeenCalledTimes(1);
    expect(handlers.onCopy).toHaveBeenCalledTimes(1);
    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
  });

  it('offers unstar when everything selected is starred', async () => {
    await renderBar({ allStarred: true });
    expect(screen.getByTestId(`${ID}.unstar`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}.star`)).toBeNull();
  });

  it('offers Reply only when given a handler (one message selected)', async () => {
    const onReply = jest.fn();
    await renderBar({ count: 1, onReply });
    await fireEvent.press(screen.getByTestId(`${ID}.reply`));
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it('has no Reply with several messages selected', async () => {
    await renderBar();
    expect(screen.queryByTestId(`${ID}.reply`)).toBeNull();
  });

  it('hides copy when a non-text message is selected', async () => {
    await renderBar({ canCopy: false });
    expect(screen.queryByTestId(`${ID}.copy`)).toBeNull();
  });
});
