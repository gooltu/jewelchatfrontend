import { useLayoutEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useStyles, type ThemeColors, ButtonGhost, subTestID } from '@components/design-system';
import { ConversationPickerList, toggleInSet } from '@components/shared/ConversationPickerList';
import { useConversations } from '@hooks/useConversations';
import * as chatService from '@services/chatService';
import type { RootScreenProps, AppStackOptions, RootStackParamList } from '@navigation/types';

/** Pushed from ChatDetailScreen's selection bar (one message or several), or with `texts` from a Jewel AI chat's selection (AiChatScreen). Multi-select target picker — reuses the same conversation list ChatListScreen renders, so groups are selectable too. */
export function ForwardMessageScreen({ navigation, route }: RootScreenProps<'ForwardMessage'>) {
  const params = route.params;
  const styles = useStyles(makeStyles);
  const { conversations, loading } = useConversations();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  const toggle = (jid: string) => setSelected((prev) => toggleInSet(prev, jid));

  const handleForward = async () => {
    if (selected.size === 0 || submitting) return;
    setSubmitting(true);
    try {
      const targets = Array.from(selected);
      if ('texts' in params) await chatService.forwardTexts(params.texts, targets);
      else await chatService.forwardMessages(params.messages, targets);
      // Back to the chat this was opened from, telling it how many chats the
      // messages went to so it can show the "Forwarded to N chats" toast.
      const { routes } = navigation.getState();
      const source = routes[routes.length - 2];
      const forwarded = { forwardedCount: selected.size, forwardedAt: Date.now() };
      if (source?.name === 'AiChat') {
        navigation.popTo(
          'AiChat',
          { ...(source.params as RootStackParamList['AiChat']), ...forwarded },
          { merge: true },
        );
      } else if (source?.name === 'ChatDetail') {
        navigation.popTo(
          'ChatDetail',
          {
            ...(source.params as RootStackParamList['ChatDetail']),
            ...forwarded,
          },
          { merge: true },
        );
      } else {
        navigation.goBack();
      }
    } finally {
      setSubmitting(false);
    }
  };

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: `Forward${selected.size > 0 ? ` (${selected.size})` : ''}`,
      headerProps: {
        // Labelled text action (not an icon) so the commit step reads as a
        // button; keeps the old `.header.action.forward` id for E2E.
        rightSlot: (
          <ButtonGhost
            testID={subTestID('forward-message.header', 'action', 'forward')}
            label="Forward"
            disabled={selected.size === 0 || submitting}
            onPress={() => void handleForward()}
          />
        ),
      },
    };
    navigation.setOptions(options);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, selected, submitting]);

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ConversationPickerList
        testIDPrefix="forward-message"
        conversations={conversations}
        loading={loading}
        selected={selected}
        onToggle={toggle}
        emptyTitle="No conversations"
        emptyDescription="Start a conversation first to forward to it."
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
  });
