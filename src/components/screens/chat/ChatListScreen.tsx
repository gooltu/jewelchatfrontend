import { useLayoutEffect, useMemo, useState } from 'react';
import { Edit3, MoreVertical, Search } from 'lucide-react-native';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  useStyles,
  type ThemeColors,
  type PresenceState,
  spacing,
  radius,
  states,
  typography,
  ChatListItem,
  EmptyState,
  FloatingButton,
  InputField,
  SkeletonRow,
  SystemLabel,
  subTestID,
} from '@components/design-system';
import { JewelStoreSheet } from '@components/shared/JewelStoreSheet';
import { conversationRowTestID } from '@components/shared/testIDs';
import { ConversationActionSheet } from '@components/shared/ConversationActionSheet';
import { JewelAiChatRow } from '@components/shared/ai/JewelAiChatRow';
import { useAvatarSource } from '@hooks/useAvatarSource';
import { useConversations } from '@hooks/useConversations';
import { useArchivedConversations } from '@hooks/useArchivedConversations';
import { useGamebarStats } from '@hooks/useGamebarStats';
import { useWalletCounts } from '@hooks/useWalletCounts';
import { useAppSelector } from '@store/hooks';
import { presenceSelectors } from '@store/slices/chatSlice';
import * as chatService from '@services/chatService';
import type { ChatScreenProps, AppStackOptions, RootStackParamList } from '@navigation/types';
import type { Conversation } from '@app-types/chat';
import { conversationDisplayName } from '../../../utils/contactDisplay';


type ListRow = { kind: 'divider'; label: string } | { kind: 'conversation'; conversation: Conversation };

const crateIcon = require('../../../../assets/jewelbox.png');
const gemIcon = require('../../../../assets/factory.png');

export function ChatListScreen({ navigation }: ChatScreenProps<'ChatList'>) {
  const styles = useStyles(makeStyles);
  const { conversations, loading } = useConversations();
  const { conversations: archivedConversations } = useArchivedConversations();
  const [query, setQuery] = useState('');
  const [jewelStoreVisible, setJewelStoreVisible] = useState(false);
  const [optionsSheetVisible, setOptionsSheetVisible] = useState(false);
  const [actionSheetConversation, setActionSheetConversation] = useState<Conversation | null>(null);
  const gamebar = useGamebarStats();
  const wallet = useWalletCounts();

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: 'Chats',
      headerProps: {
        actions: [
          { key: 'crates', label: `${wallet.diamonds} crates`, image: crateIcon, onPress: () => setJewelStoreVisible(true) },
          { key: 'gems', label: `${wallet.coins} gems`, image: gemIcon, onPress: () => navigation.navigate('Factory') },
          { key: 'more', label: 'Chats options', icon: MoreVertical, onPress: () => setOptionsSheetVisible(true) },
        ],
        gamebar,
      },
    };
    navigation.setOptions(options);
  }, [navigation, wallet, gamebar]);

  const filtered = conversations.filter((c) =>
    (c.CONTACT_NAME ?? c.PHONEBOOK_CONTACT_NAME ?? c.JID ?? '')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );

  // Pinned chats float to a "Pinned" section at the top, most-recently-pinned
  // first; everything else keeps the query's existing most-recent-message
  // order. One combined list (not two separate FlatLists) so there's a
  // single scroll surface, same divider pattern ChatDetailScreen's day
  // dividers already established.
  const pinned = useMemo(
    () => [...filtered.filter((c) => c.IS_PINNED)].sort((a, b) => (b.PINNED_TIME ?? 0) - (a.PINNED_TIME ?? 0)),
    [filtered],
  );
  const rest = useMemo(() => filtered.filter((c) => !c.IS_PINNED), [filtered]);
  const listRows = useMemo<ListRow[]>(() => {
    const rows: ListRow[] = [];
    if (pinned.length > 0) {
      rows.push({ kind: 'divider', label: 'Pinned' });
      pinned.forEach((conversation) => rows.push({ kind: 'conversation', conversation }));
    }
    rest.forEach((conversation) => rows.push({ kind: 'conversation', conversation }));
    return rows;
  }, [pinned, rest]);

  const openConversation = (conversation: Conversation) => {
    if (!conversation.JID) return;
    // A bare row (message arrived from a JID we have nothing else on —
    // stropheEvents.ts upserts this the moment such a message is stored)
    // gets resolved lazily on open, mirroring resolveContactOnTap's own
    // "lazy, per-contact, never bulk" discovery timing. Fire-and-forget —
    // the screen transition doesn't wait on the round trip.
    if (!conversation.CONTACT_NAME && !conversation.PHONEBOOK_CONTACT_NAME && !conversation.JEWELCHAT_ID) {
      void chatService.resolveUnknownSender(conversation.JID);
    }
    navigation.navigate('ChatDetail', {
      chatRoomJid: conversation.JID,
      title: conversationDisplayName(conversation),
      isGroup: conversation.IS_GROUP === 1,
      unreadCount: conversation.UNREAD_COUNT,
    });
  };

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <View style={styles.searchWrap}>
        <InputField
          testID="chat-list.search"
          icon={Search}
          placeholder="Search messages"
          value={query}
          onChangeText={setQuery}
        />
      </View>

      <JewelAiChatRow query={query} onPress={() => navigation.navigate('AiThreads')} />

      {!loading && archivedConversations.length > 0 ? (
        <Pressable
          testID="chat-list.archived"
          style={({ pressed }) => [styles.archivedRow, pressed && { opacity: states.pressedOpacity }]}
          onPress={() => navigation.navigate('ArchivedChats')}
        >
          <Text style={[typography.bodyMd, styles.archivedRowText]}>
            {`Archived (${archivedConversations.length})`}
          </Text>
        </Pressable>
      ) : null}

      {loading ? (
        <View style={styles.list}>
          {Array.from({ length: 6 }).map((_, index) => (
            <SkeletonRow key={index} />
          ))}
        </View>
      ) : filtered.length === 0 ? (
        <EmptyState
          testID="chat-list.empty"
          title={query ? 'No results' : 'No conversations yet'}
          description={
            query
              ? `Nothing matches "${query}". Try a different name.`
              : 'Start a conversation and it will show up here.'
          }
        />
      ) : (
        <FlatList
          testID="chat-list.list"
          data={listRows}
          keyExtractor={(item) => (item.kind === 'divider' ? item.label : String(item.conversation._ID))}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) =>
            item.kind === 'divider' ? (
              <View style={styles.dividerRow}>
                <SystemLabel testID={`chat-list.divider.${item.label.toLowerCase()}`} text={item.label} />
              </View>
            ) : (
              <ChatListRow
                testID={conversationRowTestID('chat-list', item.conversation)}
                conversation={item.conversation}
                onPress={() => openConversation(item.conversation)}
                onLongPress={() => setActionSheetConversation(item.conversation)}
              />
            )
          }
        />
      )}

      <FloatingButton
        testID="chat-list.new-message"
        icon={Edit3}
        label="New message"
        onPress={() => navigation.navigate('SelectContact')}
        style={styles.fab}
      />

      <JewelStoreSheet visible={jewelStoreVisible} onClose={() => setJewelStoreVisible(false)} />
      <ConversationActionSheet
        testID="conversation-actions"
        visible={!!actionSheetConversation}
        conversation={actionSheetConversation}
        onClose={() => setActionSheetConversation(null)}
      />
      <ChatsOptionsSheet
        visible={optionsSheetVisible}
        onClose={() => setOptionsSheetVisible(false)}
        onOpenStarred={() => {
          setOptionsSheetVisible(false);
          navigation.navigate('StarredMessages');
        }}
        onOpenArchived={() => {
          setOptionsSheetVisible(false);
          navigation.navigate('ArchivedChats');
        }}
      />
    </SafeAreaView>
  );
}

/** Header "more" action's menu — just two navigational entries, kept inline rather than a shared component since nothing else uses it. */
function ChatsOptionsSheet({
  visible,
  onClose,
  onOpenStarred,
  onOpenArchived,
}: {
  visible: boolean;
  onClose: () => void;
  onOpenStarred: () => void;
  onOpenArchived: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID="chat-list.options.backdrop" style={styles.backdrop} onPress={onClose} />
      <View testID="chat-list.options" style={styles.optionsSheet}>
        <View style={styles.handle} />
        <Pressable
          testID="chat-list.options.starred"
          style={({ pressed }) => [styles.optionsRow, pressed && { opacity: states.pressedOpacity }]}
          onPress={onOpenStarred}
        >
          <Text style={[typography.bodyMd, styles.optionsRowText]}>Starred Messages</Text>
        </Pressable>
        <Pressable
          testID="chat-list.options.archived"
          style={({ pressed }) => [styles.optionsRow, pressed && { opacity: states.pressedOpacity }]}
          onPress={onOpenArchived}
        >
          <Text style={[typography.bodyMd, styles.optionsRowText]}>Archived Chats</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/**
 * Extracted per-row component (mirrors ChatDetailScreen's MessageBubbleRow
 * pattern) — useAvatarSource needs real hooks, which a FlatList renderItem
 * callback can't own directly.
 */
export function ChatListRow({
  conversation,
  onPress,
  onLongPress,
  testID,
}: {
  conversation: Conversation;
  onPress: () => void;
  onLongPress?: () => void;
  testID?: string;
}) {
  const avatarSource = useAvatarSource(conversation.JID);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const displayName = conversationDisplayName(conversation);
  const viewableAvatarJid = avatarSource ? conversation.JID : null;
  // Group presence isn't a single-person concept (same scope ChatDetailScreen
  // draws) — only look it up for 1:1 rows.
  const presenceEntry = useAppSelector((state) =>
    conversation.IS_GROUP === 1 || !conversation.JID
      ? undefined
      : presenceSelectors.selectById(state, conversation.JID),
  );
  const presence: PresenceState = !presenceEntry ? 'none' : presenceEntry.isOnline ? 'online' : 'offline';
  // This Pressable owns both tap and long-press. ChatListItem's own inner
  // Pressable must not get the touch: it would become the responder, and with
  // no onLongPress of its own it turns a long-press into a tap, so the row
  // opened the chat and the conversation actions were unreachable (e2e D20).
  return (
    <Pressable
      testID={subTestID(testID, 'pressable')}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => pressed && { opacity: states.pressedOpacity }}
    >
      <View pointerEvents="none">
        <ChatListItem
          testID={testID}
          name={displayName}
          snippet={conversation.MSG_TEXT ?? ''}
          timestamp={formatTimestamp(conversation.LAST_MSG_CREATED_TIME)}
          avatarSource={avatarSource}
          avatarInitials={initialsFor(conversation.CONTACT_NAME ?? conversation.PHONEBOOK_CONTACT_NAME)}
          presence={presence}
          unreadCount={conversation.UNREAD_COUNT}
        />
      </View>
      {/* ChatListItem's avatar has no tap handler or testID of its own, so
          this transparent box over it does both. With a picture on disk
          (profilePicService downloads it before handing a source over) it is
          `.avatar.image` and a tap opens the picture full size; a long-press
          still opens the conversation actions. Without one it is the
          inert `.avatar.initials` marker and the tap opens the chat. */}
      {viewableAvatarJid ? (
        <Pressable
          testID={subTestID(testID, 'avatar.image')}
          accessibilityRole="imagebutton"
          accessibilityLabel={`Profile picture of ${displayName}`}
          onPress={() =>
            navigation.navigate('MediaViewer', { kind: 'avatar', jid: viewableAvatarJid, title: displayName })
          }
          onLongPress={onLongPress}
          delayLongPress={350}
          style={rowStyles.avatarMarker}
        />
      ) : testID ? (
        <View
          testID={subTestID(testID, 'avatar.initials')}
          collapsable={false}
          pointerEvents="none"
          style={rowStyles.avatarMarker}
        />
      ) : null}
    </Pressable>
  );
}

const rowStyles = StyleSheet.create({
  avatarMarker: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 72 },
});

function formatTimestamp(epochMs: number | null): string {
  if (!epochMs) return '';
  const date = new Date(epochMs);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function initialsFor(name: string | null | undefined): string {
  if (!name) return '?';
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    searchWrap: { paddingHorizontal: spacing.marginMobile, paddingVertical: spacing.sm },
    list: { flex: 1 },
    listContent: { paddingBottom: spacing.lg },
    fab: {
      position: 'absolute',
      right: spacing.md,
      bottom: spacing.lg,
    },
    dividerRow: { paddingVertical: spacing.sm },
    archivedRow: {
      paddingHorizontal: spacing.marginMobile,
      paddingVertical: spacing.sm,
    },
    archivedRowText: { color: colors.onSurfaceVariant },
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    optionsSheet: {
      backgroundColor: colors.surfaceContainerHigh,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingTop: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.lg,
    },
    handle: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.outline,
      marginVertical: spacing.sm,
    },
    optionsRow: { paddingVertical: spacing.md },
    optionsRowText: { color: colors.onSurface },
  });
