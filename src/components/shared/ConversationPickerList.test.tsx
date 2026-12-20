// The Forward / Share-to-chat target list never offers the Team Jewel Chat
// welcome conversation.
import 'react-native-gesture-handler/jestSetup';
import { render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import type { Conversation } from '@app-types/chat';
import { WELCOME_CONTACT_JID } from '../../utils/contactDisplay';
import { ConversationPickerList } from './ConversationPickerList';

// Jest mock factories can't use `import`.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
// The avatar resolves profile pictures over the network; not under test here.
jest.mock('@components/shared/ContactAvatar', () => ({ ContactAvatar: () => null }));

const PREFIX = 'forward-message';

function conversation(id: number, jid: string, name: string): Conversation {
  return { _ID: id, JID: jid, CONTACT_NAME: name, IS_GROUP: 0 } as Conversation;
}

async function renderList(conversations: Conversation[]) {
  await render(
    <ThemeProvider>
      <ConversationPickerList
        testIDPrefix={PREFIX}
        conversations={conversations}
        loading={false}
        selected={new Set()}
        onToggle={jest.fn()}
        emptyTitle="No chats yet"
        emptyDescription="Start a conversation first."
      />
    </ThemeProvider>,
  );
}

describe('ConversationPickerList', () => {
  it('leaves Team Jewel Chat out of the targets', async () => {
    await renderList([
      conversation(1, WELCOME_CONTACT_JID, 'Team Jewel Chat'),
      conversation(2, '42@jewelchat.net', 'Asha'),
    ]);

    expect(screen.getByTestId(`${PREFIX}.row.42`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`${PREFIX}.row.1`)).toBeNull();
    expect(screen.queryByText('Team Jewel Chat')).toBeNull();
  });

  it('shows the empty state when Team Jewel Chat is the only conversation', async () => {
    await renderList([conversation(1, WELCOME_CONTACT_JID, 'Team Jewel Chat')]);

    expect(screen.getByTestId(`${PREFIX}.empty`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`${PREFIX}.list`)).toBeNull();
  });
});
