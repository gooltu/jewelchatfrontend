import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pin, PinOff, Archive, ArchiveRestore, Ban, CircleCheck, Trash2 } from 'lucide-react-native';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  radius,
  spacing,
  typography,
} from '@components/design-system';
import * as chatService from '@services/chatService';
import * as unknownSenderService from '@services/unknownSenderService';
import type { Conversation } from '@app-types/chat';
import { conversationDisplayName, isWelcomeContact } from '../../utils/contactDisplay';

interface ConversationActionSheetProps {
  visible: boolean;
  conversation: Conversation | null;
  onClose: () => void;
  /** Root id for the sheet; rows get `.pin`/`.unpin`, `.archive`/`.unarchive`,
   * `.block`/`.unblock` (1:1 only), `.delete`, and the backdrop `.backdrop`. */
  testID?: string;
}

/**
 * Long-press menu for a single conversation row (ChatListScreen), or the
 * currently-open conversation's header "more" action (ChatDetailScreen) —
 * same Modal pattern as JewelStoreSheet. Pin/Unpin,
 * Archive/Unarchive, Block/Unblock (a 1:1 chat, never Team Jewel Chat),
 * Delete conversation.
 */
export function ConversationActionSheet({
  visible,
  conversation,
  onClose,
  testID,
}: ConversationActionSheetProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  if (!conversation?.JID) return null;
  const jid = conversation.JID;

  const handleTogglePin = async () => {
    await chatService.setConversationPinned(jid, !conversation.IS_PINNED);
    onClose();
  };

  const handleToggleArchive = async () => {
    await chatService.setConversationArchived(jid, !conversation.IS_ARCHIVED);
    onClose();
  };

  const canBlock = conversation.IS_GROUP !== 1 && !isWelcomeContact(conversation);
  const isBlocked = conversation.IS_BLOCKED === 1;

  const handleToggleBlock = () => {
    onClose();
    if (isBlocked) {
      void unknownSenderService.unblockContact(jid);
      return;
    }
    Alert.alert(
      `Block ${conversationDisplayName(conversation)}?`,
      "You won't get their messages, and they won't see your online status or profile photo. They aren't told.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => void unknownSenderService.blockContact(jid) },
      ],
    );
  };

  const handleDelete = () => {
    onClose();
    Alert.alert('Delete conversation?', 'This clears the chat history for you only.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void chatService.deleteConversation(jid),
      },
    ]);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID={subTestID(testID, 'backdrop')} style={styles.backdrop} onPress={onClose} />
      <View testID={testID} style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
        <View style={styles.handle} />
        <ActionRow
          testID={subTestID(testID, conversation.IS_PINNED ? 'unpin' : 'pin')}
          icon={conversation.IS_PINNED ? PinOff : Pin}
          label={conversation.IS_PINNED ? 'Unpin' : 'Pin'}
          onPress={() => void handleTogglePin()}
        />
        <ActionRow
          testID={subTestID(testID, conversation.IS_ARCHIVED ? 'unarchive' : 'archive')}
          icon={conversation.IS_ARCHIVED ? ArchiveRestore : Archive}
          label={conversation.IS_ARCHIVED ? 'Unarchive' : 'Archive'}
          onPress={() => void handleToggleArchive()}
        />
        {canBlock && (
          <ActionRow
            testID={subTestID(testID, isBlocked ? 'unblock' : 'block')}
            icon={isBlocked ? CircleCheck : Ban}
            label={isBlocked ? 'Unblock' : 'Block'}
            destructive={!isBlocked}
            onPress={handleToggleBlock}
          />
        )}
        <ActionRow
          testID={subTestID(testID, 'delete')}
          icon={Trash2}
          label="Delete conversation"
          destructive
          onPress={handleDelete}
        />
      </View>
    </Modal>
  );
}

function ActionRow({
  icon: Icon,
  label,
  destructive,
  onPress,
  testID,
}: {
  icon: typeof Pin;
  label: string;
  destructive?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable testID={testID} style={styles.row} onPress={onPress}>
      <Icon size={20} color={destructive ? styles.destructiveColor.color : styles.rowIcon.color} />
      <Text style={[typography.bodyMd, styles.rowLabel, destructive && styles.destructiveColor]}>
        {label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      backgroundColor: colors.surfaceContainerHigh,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingTop: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    handle: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.outline,
      marginVertical: spacing.sm,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.md,
    },
    rowIcon: { color: colors.onSurface },
    rowLabel: { color: colors.onSurface },
    destructiveColor: { color: colors.error },
  });
