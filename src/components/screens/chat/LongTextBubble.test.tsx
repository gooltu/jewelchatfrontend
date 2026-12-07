// Long text messages in the chat thread: ChatDetailScreen renders text through
// the design system's MessageBubble, which collapses very long text behind a
// "Show more" link. These tests pin that behaviour, plus the contract the
// screen relies on to keep an expanded message expanded after its row
// scrolls off-screen and remounts (`defaultExpanded` + `onExpand`).
import 'react-native-gesture-handler/jestSetup';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  LONG_TEXT_COLLAPSED_LENGTH,
  LONG_TEXT_COLLAPSED_LINES,
  MessageBubble,
  ThemeProvider,
  type MessageDirection,
  type TextMessageContent,
} from '@nocturnalflow/design-system';

// The design system pulls in Reanimated; its real module needs the native
// runtime, so run against the libraries' own Jest mocks.
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

// Same IDs ChatDetailScreen uses: chat-detail.message.<id>[.text[.more]].
const ID = 'chat-detail.message.42';
const TEXT_ID = `${ID}.text`;
const MORE_ID = `${ID}.text.more`;

const END = 'END-OF-MESSAGE';
/** Well past the collapse threshold, with a marker that only the full text shows. */
const LONG = `${'lorem ipsum dolor sit amet '.repeat(60)}${END}`;

function bubble(content: Partial<TextMessageContent>, direction: MessageDirection = 'incoming') {
  return (
    <ThemeProvider>
      <MessageBubble
        testID={ID}
        direction={direction}
        timestamp="09:41"
        status={direction === 'outgoing' ? 'seen' : undefined}
        content={{ kind: 'text', text: LONG, ...content }}
      />
    </ThemeProvider>
  );
}

const shownText = () => {
  const children = screen.getByTestId(TEXT_ID).props.children;
  return Array.isArray(children) ? children.join('') : String(children);
};

describe('long text message bubble', () => {
  it('shows a short message whole, with no Show more link', async () => {
    await render(bubble({ text: 'See you at nine' }));

    expect(shownText()).toBe('See you at nine');
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
    expect(screen.queryByText('Show more')).toBeNull();
  });

  it('leaves a message just over the preview length alone', async () => {
    // Collapsing only starts 25% past the preview length, so "Show more"
    // never hides just a word or two.
    const text = 'a'.repeat(LONG_TEXT_COLLAPSED_LENGTH + 10);
    await render(bubble({ text }));

    expect(shownText()).toBe(text);
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
  });

  it.each<MessageDirection>(['incoming', 'outgoing'])(
    'collapses a very long %s message to a preview with a Show more link',
    async (direction) => {
      await render(bubble({}, direction));

      const preview = shownText();
      expect(preview.length).toBeLessThanOrEqual(LONG_TEXT_COLLAPSED_LENGTH + 1);
      expect(preview.endsWith('…')).toBe(true);
      expect(preview).not.toContain(END);
      // Cut on a word boundary: the preview minus its ellipsis is a prefix
      // of the message that ends on a whole word.
      const body = preview.slice(0, -1);
      expect(LONG.startsWith(body)).toBe(true);
      expect(LONG[body.length]).toBe(' ');

      expect(screen.getByTestId(MORE_ID)).toHaveTextContent('Show more');
      expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    },
  );

  it('expands to the whole message when Show more is pressed', async () => {
    const onExpand = jest.fn();
    await render(bubble({ onExpand }));

    await fireEvent.press(screen.getByTestId(MORE_ID));

    expect(shownText()).toBe(LONG);
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('keeps the timestamp visible while collapsed and after expanding', async () => {
    await render(bubble({}));
    expect(screen.getByTestId(`${ID}.timestamp`)).toHaveTextContent('09:41');

    await fireEvent.press(screen.getByTestId(MORE_ID));
    expect(screen.getByTestId(`${ID}.timestamp`)).toHaveTextContent('09:41');
  });

  it('collapses a message with many short lines', async () => {
    const lines = Array.from({ length: LONG_TEXT_COLLAPSED_LINES + 8 }, (_, i) => `line ${i + 1}`);
    await render(bubble({ text: lines.join('\n') }));

    const preview = shownText();
    expect(preview.split('\n')).toHaveLength(LONG_TEXT_COLLAPSED_LINES);
    expect(preview).toContain(`line ${LONG_TEXT_COLLAPSED_LINES}…`);
    expect(preview).not.toContain(`line ${LONG_TEXT_COLLAPSED_LINES + 1}`);

    await fireEvent.press(screen.getByTestId(MORE_ID));
    expect(shownText()).toBe(lines.join('\n'));
  });

  it('does not split an emoji at the cut', async () => {
    // A surrogate pair right across the preview-length boundary, and no
    // spaces to fall back to.
    const head = 'x'.repeat(LONG_TEXT_COLLAPSED_LENGTH - 1);
    await render(bubble({ text: `${head}😀${'y'.repeat(LONG_TEXT_COLLAPSED_LENGTH)}` }));

    expect(shownText()).toBe(`${head}…`);
  });

  it('starts expanded with defaultExpanded', async () => {
    await render(bubble({ defaultExpanded: true }));

    expect(shownText()).toBe(LONG);
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
  });

  it('stays expanded when the row remounts, using the ids the screen remembers', async () => {
    // What ChatDetailScreen does: a Set that outlives the list rows.
    const expandedIds = new Set<number>();
    const row = () =>
      bubble({
        defaultExpanded: expandedIds.has(42),
        onExpand: () => expandedIds.add(42),
      });

    const first = await render(row());
    await fireEvent.press(screen.getByTestId(MORE_ID));
    expect(expandedIds.has(42)).toBe(true);

    // The list unmounts the row when it scrolls far away...
    await first.unmount();
    // ...and mounts a fresh one on the way back.
    await render(row());
    expect(shownText()).toBe(LONG);
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
  });

  it('never collapses when collapsedLength and collapsedLines are Infinity', async () => {
    await render(bubble({ collapsedLength: Infinity, collapsedLines: Infinity }));

    expect(shownText()).toBe(LONG);
    expect(screen.queryByTestId(MORE_ID)).toBeNull();
  });
});
