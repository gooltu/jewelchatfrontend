// The app-wide loading ticker: hidden for quick server replies, shown once a
// flow has been running longer than SHOW_DELAY_MS.
import 'react-native-gesture-handler/jestSetup';
import { act, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import loadingReducer, { loadingFinished, loadingStarted } from '@store/slices/loadingSlice';
import type { RootState } from '@store/index';
import { FloatingLoadingPanel, SHOW_DELAY_MS } from './FloatingLoadingPanel';

// Jest mock factories can't use `import`.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// react-redux ships ESM jest can't parse, so feed the selector from a plain
// reducer-backed state and re-render on each dispatch.
let mockLoadingState = loadingReducer(undefined, { type: '@@init' });
jest.mock('@store/hooks', () => ({
  useAppSelector: (selector: (state: Pick<RootState, 'loading'>) => unknown) =>
    selector({ loading: mockLoadingState }),
}));

async function renderPanel() {
  const tree = () => (
    <ThemeProvider>
      <FloatingLoadingPanel />
    </ThemeProvider>
  );
  const { rerender } = await render(tree());
  return {
    async dispatch(action: Parameters<typeof loadingReducer>[1]) {
      mockLoadingState = loadingReducer(mockLoadingState, action);
      await rerender(tree());
    },
  };
}

beforeEach(() => {
  mockLoadingState = loadingReducer(undefined, { type: '@@init' });
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test('a reply faster than the delay never shows the ticker', async () => {
  const store = await renderPanel();
  await store.dispatch(loadingStarted('Claiming reward…'));
  await act(async () => {
    jest.advanceTimersByTime(SHOW_DELAY_MS - 50);
  });
  expect(screen.queryByText('Claiming reward…')).toBeNull();
  await store.dispatch(loadingFinished());
  await act(async () => {
    jest.advanceTimersByTime(SHOW_DELAY_MS);
  });
  expect(screen.queryByText('Claiming reward…')).toBeNull();
});

test('a slow reply shows the ticker until it finishes', async () => {
  const store = await renderPanel();
  await store.dispatch(loadingStarted('Stopping bomb…'));
  await act(async () => {
    jest.advanceTimersByTime(SHOW_DELAY_MS);
  });
  expect(screen.getByText('Stopping bomb…')).toBeTruthy();
  await store.dispatch(loadingFinished());
  expect(screen.queryByText('Stopping bomb…')).toBeNull();
});
