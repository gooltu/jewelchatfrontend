import type { ReactElement } from 'react';
import { Circle, CircleDot } from 'lucide-react-native';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  type ThemeColors,
  spacing,
  typography,
  states,
  IconButton,
  EmptyState,
  SkeletonRow,
  subTestID,
} from '@components/design-system';
import { ContactAvatar } from '@components/shared/ContactAvatar';
import { conversationRowTestID } from '@components/shared/testIDs';
import type { Conversation } from '@app-types/chat';
import { conversationDisplayName, isWelcomeContact } from '../../utils/contactDisplay';

interface ConversationPickerListProps {
  /** Screen prefix for testIDs: `<prefix>.list`, `<prefix>.empty`, `<prefix>.row.<jid-node>` (+ `.selected`/`.unselected`). */
  testIDPrefix: string;
  conversations: Conversation[];
  loading: boolean;
  selected: Set<string>;
  onToggle: (jid: string) => void;
  emptyTitle: string;
  emptyDescription: string;
  ListHeaderComponent?: ReactElement;
}

/**
 * Multi-select list of conversations (groups included) with a round radio
 * per row. Shared by ForwardMessageScreen and ShareToChatScreen. The Team
 * Jewel Chat welcome conversation is never offered as a target.
 */
export function ConversationPickerList({
  testIDPrefix,
  conversations,
  loading,
  selected,
  onToggle,
  emptyTitle,
  emptyDescription,
  ListHeaderComponent,
}: ConversationPickerListProps) {
  const styles = useStyles(makeStyles);
  // Never the welcome contact, and never a group we're no longer in (nothing
  // can be sent there).
  const targets = conversations.filter(
    (conversation) => !isWelcomeContact(conversation) && conversation.IS_GROUP_LEFT !== 1,
  );

  if (loading) {
    return (
      <View style={styles.list}>
        {ListHeaderComponent}
        {Array.from({ length: 6 }).map((_, index) => (
          <SkeletonRow key={index} />
        ))}
      </View>
    );
  }

  if (targets.length === 0) {
    return (
      <View style={styles.list}>
        {ListHeaderComponent}
        <EmptyState testID={`${testIDPrefix}.empty`} title={emptyTitle} description={emptyDescription} />
      </View>
    );
  }

  return (
    <FlatList
      testID={`${testIDPrefix}.list`}
      data={targets}
      keyExtractor={(item) => String(item._ID)}
      contentContainerStyle={styles.listContent}
      ListHeaderComponent={ListHeaderComponent}
      renderItem={({ item }) => {
        if (!item.JID) return null;
        const jid = item.JID;
        const isSelected = selected.has(jid);
        const name = conversationDisplayName(item);
        const rowTestID = conversationRowTestID(testIDPrefix, item);
        return (
          <Pressable
            testID={rowTestID}
            onPress={() => onToggle(jid)}
            style={({ pressed }) => [styles.row, pressed && { opacity: states.pressedOpacity }]}
          >
            <ContactAvatar jid={jid} name={name} />
            <View style={styles.rowBody}>
              <Text style={[typography.headlineMd, styles.name]} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <IconButton
              testID={subTestID(rowTestID, isSelected ? 'selected' : 'unselected')}
              icon={isSelected ? CircleDot : Circle}
              active={isSelected}
              label={isSelected ? `Deselect ${name}` : `Select ${name}`}
              onPress={() => onToggle(jid)}
            />
          </Pressable>
        );
      }}
    />
  );
}

/** Set-toggle helper for the `selected` state both pickers keep. */
export function toggleInSet(prev: Set<string>, jid: string): Set<string> {
  const next = new Set(prev);
  if (next.has(jid)) next.delete(jid);
  else next.add(jid);
  return next;
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    list: { flex: 1 },
    listContent: { paddingBottom: spacing.lg },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.marginMobile,
      paddingVertical: spacing.sm,
      gap: spacing.sm + 2,
      minHeight: 44,
    },
    rowBody: { flex: 1, justifyContent: 'center' },
    name: { color: colors.onSurface },
  });
