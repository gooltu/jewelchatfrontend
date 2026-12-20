import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Play } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  type ThemeColors,
  ButtonGhost,
  radius,
  spacing,
  subTestID,
  typography,
} from '@components/design-system';
import { ConversationPickerList, toggleInSet } from '@components/shared/ConversationPickerList';
import { useConversations } from '@hooks/useConversations';
import { useAppSelector } from '@store/hooks';
import * as incomingShareService from '@services/incomingShareService';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';
import { conversationDisplayName } from '../../../utils/contactDisplay';

const THUMB_SIZE = 64;

function shareSummary(items: incomingShareService.SharedMediaItem[]): string {
  const photos = items.filter((item) => item.kind === 'image').length;
  const videos = items.length - photos;
  const parts: string[] = [];
  if (photos) parts.push(`${photos} photo${photos === 1 ? '' : 's'}`);
  if (videos) parts.push(`${videos} video${videos === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/**
 * Opened by useIncomingShareRouting when another app shares photos/videos
 * into JewelChat. Pick one or more chats; the files are sent there through
 * the normal photo/video pipeline. One chat opens it afterwards; several
 * return to where the user was.
 */
export function ShareToChatScreen({ navigation, route }: RootScreenProps<'ShareToChat'>) {
  const { items } = route.params;
  const styles = useStyles(makeStyles);
  const myJid = useAppSelector((state) => state.auth.jid);
  const { conversations, loading } = useConversations();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  // Staged copies belong to this screen until they're handed to sendSharedMedia.
  const handedOffRef = useRef(false);

  useEffect(
    () => () => {
      if (!handedOffRef.current) incomingShareService.discardIncomingShare(items);
    },
    [items],
  );

  const toggle = (jid: string) => setSelected((prev) => toggleInSet(prev, jid));

  const handleSend = async () => {
    if (!myJid || selected.size === 0 || submitting) return;
    const targets = conversations.filter((conversation) => conversation.JID && selected.has(conversation.JID));
    setSubmitting(true);
    handedOffRef.current = true;
    try {
      const result = await incomingShareService.sendSharedMedia(
        items,
        targets.map((conversation) => ({ jid: conversation.JID!, isGroup: conversation.IS_GROUP === 1 })),
        myJid,
      );
      if (result.errors.length > 0) {
        Alert.alert(result.sentCount > 0 ? 'Some files were not sent' : 'Nothing was sent', result.errors.join('\n'));
      }
      const only = targets.length === 1 ? targets[0] : null;
      if (only?.JID && result.sentCount > 0) {
        navigation.replace('ChatDetail', {
          chatRoomJid: only.JID,
          title: conversationDisplayName(only),
          isGroup: only.IS_GROUP === 1,
        });
      } else {
        navigation.goBack();
      }
    } finally {
      setSubmitting(false);
    }
  };

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: `Send to${selected.size > 0 ? ` (${selected.size})` : '…'}`,
      headerProps: {
        rightSlot: (
          <ButtonGhost
            testID={subTestID('share-to-chat.header', 'action', 'send')}
            label={submitting ? 'Sending…' : 'Send'}
            disabled={selected.size === 0 || submitting}
            onPress={() => void handleSend()}
          />
        ),
      },
    };
    navigation.setOptions(options);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, selected, submitting, conversations]);

  const preview = (
    <View testID="share-to-chat.preview" style={styles.preview}>
      <Text style={[typography.labelSm, styles.summary]}>{shareSummary(items)}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
        {items.map((item) => (
          <View key={item.uri} style={styles.thumb}>
            <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
            {item.kind === 'video' ? (
              <View style={styles.playBadge}>
                <Play size={16} color="#FFFFFF" fill="#FFFFFF" />
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ConversationPickerList
        testIDPrefix="share-to-chat"
        conversations={conversations}
        loading={loading}
        selected={selected}
        onToggle={toggle}
        emptyTitle="No conversations"
        emptyDescription="Start a conversation first to share into it."
        ListHeaderComponent={preview}
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    preview: {
      paddingHorizontal: spacing.marginMobile,
      paddingVertical: spacing.sm,
      gap: spacing.sm,
    },
    summary: { color: colors.onSurfaceVariant },
    thumbs: { gap: spacing.sm },
    thumb: {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: radius.DEFAULT,
      overflow: 'hidden',
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: 'center',
      justifyContent: 'center',
    },
    playBadge: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
