import { render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import { GiftLevelRow } from './GiftLevelRow';

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

async function renderRow(level: number, userLevel: number) {
  await render(
    <ThemeProvider>
      <GiftLevelRow level={level} userLevel={userLevel} />
    </ThemeProvider>,
  );
}

describe('GiftLevelRow', () => {
  it('ticks the level once the user has reached it', async () => {
    await renderRow(5, 7);
    expect(screen.getByText('Level 5 or above')).toBeTruthy();
    expect(screen.getByText("You're Lv 7")).toBeTruthy();
    expect(screen.getByTestId('gift-detail.level.ok')).toBeTruthy();
  });

  it('crosses it while the user is below', async () => {
    await renderRow(10, 7);
    expect(screen.getByTestId('gift-detail.level.missing')).toBeTruthy();
    expect(screen.queryByTestId('gift-detail.level.ok')).toBeNull();
  });
});
