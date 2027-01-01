import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Circle, CircleCheck, Download, Forward, MoreVertical, Phone } from 'lucide-react-native';
import {
  ActivityIndicator,
  Alert,
  type FlatList,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import {
  useAudioRecorder,
  useAudioPlayer,
  useAudioPlayerStatus,
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
} from 'expo-audio';
import {
  useStyles,
  type ThemeColors,
  type PickerMediaItem,
  type SVGIconName,
  MessageBubble,
  ReactionPill,
  SVGImageIcon,
  SystemLabel,
  Toast,
  TypingIndicator,
  ChatInputBar,
  spacing,
  subTestID,
  typography,
} from '@components/design-system';
import { useMessages } from '@hooks/useMessages';
import { useMessageReactions } from '@hooks/useMessageReactions';
import { useMediaPicker } from '@hooks/useMediaPicker';
import { useAvatarSource, useRefreshProfilePicOnOpen } from '@hooks/useAvatarSource';
import { useContact } from '@hooks/useContact';
import { useDisplayName } from '@hooks/useDisplayName';
import { setTransientBackgroundExpected } from '@hooks/useAppState';
import { useCanPickJewel } from '@hooks/useCanPickJewel';
import { useResolvedMedia, useResolvedMediaUri } from '@hooks/useResolvedMediaUri';
import { useCachedMediaUri } from '@hooks/useCachedMediaUri';
import { useVoicePlayback } from '@hooks/useVoicePlayback';
import { useAppSelector } from '@store/hooks';
import { typingSelectors, presenceSelectors } from '@store/slices/chatSlice';
import * as authService from '@services/authService';
import * as chatService from '@services/chatService';
import * as unknownSenderService from '@services/unknownSenderService';
import {
  checkVoiceCaps,
  prepareVoiceForUpload,
  msToClockString,
  clockStringToMs,
} from '@media/mediaUploadService';
import { deriveMessageStatus, getMessageById } from '@database/messageRepository';
import { toQuotedContent } from '../../../utils/quotedContent';
import { useMessageLinks } from './useMessageLinks';
import { isSingleEmoji } from '../../../utils/singleEmoji';
import { albumCaption, groupAlbumRuns } from '../../../utils/mediaAlbum';
import { useAlbumReactions, useAlbumTiles } from '@hooks/useAlbum';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootScreenProps, AppStackOptions, RootStackParamList } from '@navigation/types';
import { MSG_TYPE, type ChatMessage } from '@app-types/chat';
import { initialsFor } from './ChatListScreen';
import { messageTestID } from '@components/shared/testIDs';
import { MessageSelectionBar } from '@components/shared/MessageSelectionBar';
import { QuickReactionBar } from '@components/shared/QuickReactionBar';
import { EmojiStickerBubble } from '@components/shared/EmojiStickerBubble';
import { acceptPickedMedia, MAX_MEDIA_PER_SEND } from '@media/pickedMedia';
import { ConversationActionSheet } from '@components/shared/ConversationActionSheet';
import {
  BlockedBanner,
  LeftGroupBanner,
  UnknownSenderPrompt,
} from '@components/shared/UnknownSenderPrompt';
import {
  UNKNOWN_SENDER_LABEL,
  conversationDisplayName,
  isUnknownSender,
  needsUnknownSenderPrompt,
} from '../../../utils/contactDisplay';
import {
  allStarred,
  canCopySelection,
  forwardedToastTitle,
  selectionCopyText,
  sortInChatOrder,
} from '../../../utils/messageSelection';

/**
 * A day-divider is a pure render-time derivation over already-loaded
 * messages — never persisted, unlike system-event rows (MSG_TYPE.SYSTEM),
 * which come from the DB like any other message. Both render via the same
 * `SystemLabel`, so they're unified into one unioned list item here.
 */
type ListItem =
  | { kind: 'divider'; key: string; label: string }
  | {
      kind: 'message';
      /** For an album: its first item (album order), which carries the caption. */
      message: ChatMessage;
      /** Two or more photos/videos of one album, in album order, drawn as one bubble. */
      album?: ChatMessage[];
    };

/** Every message a list row shows: an album's items, or the one message. */
function rowMessages(item: Extract<ListItem, { kind: 'message' }>): ChatMessage[] {
  return item.album ?? [item.message];
}

const JEWEL_ICON_BY_TYPE: Partial<Record<number, SVGIconName>> = {
  3: 'j3',
  6: 'j6',
  9: 'j9',
  12: 'j12',
  15: 'j15',
};

/**
 * image/gif/video bubble content kinds all require a non-optional
 * source/thumbnail (no loading-scrim prop exists on them, confirmed in the
 * chat-media plan) — before useResolvedMediaUri resolves (or for a
 * never-populated MEDIA_CLOUD), `source.uri` must still be *some* valid
 * URI. `{ uri: '' }` isn't one — RN warns "source.uri should not be an
 * empty string" — so this 1x1 transparent PNG data URI stands in instead:
 * a real, loadable, invisible placeholder.
 */
const TRANSPARENT_PIXEL_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * Voice notes: AAC in .m4a, mono, 22.05 kHz, 32 kbps (~0.24 MB a minute).
 * expo-audio's HIGH_QUALITY preset (stereo, 44.1 kHz, 128 kbps) is 4x larger
 * for no audible gain on speech, and every voice note is stored in S3 and
 * auto-downloaded by every recipient. Same container and codec as before, so
 * playback of older notes and on other devices is unchanged.
 */
const VOICE_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 22050,
  numberOfChannels: 1,
  bitRate: 32000,
  web: { ...RecordingPresets.HIGH_QUALITY.web, bitsPerSecond: 32000 },
};

/** Vertical gap between consecutive list items — bubbles, dividers, all of it. */
function ItemSeparator() {
  return <View style={{ height: spacing.xs }} />;
}

function dayLabel(epochMs: number): string {
  const startOfDay = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diffDays = Math.round((startOfDay(Date.now()) - startOfDay(epochMs)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return new Date(epochMs).toLocaleDateString();
}

/**
 * `messages` is newest-first (matches the inverted FlatList). A divider for
 * day D belongs right after the oldest message of day D in this array —
 * visually that's directly above D's messages and below the next (older)
 * day's, which is exactly where a chat app's date divider goes.
 */
function buildListItems(messages: ChatMessage[]): ListItem[] {
  const items: ListItem[] = [];
  // Consecutive items of one album become one row (utils/mediaAlbum).
  const runs = groupAlbumRuns(messages);
  runs.forEach((run, index) => {
    if (run.kind === 'album') {
      items.push({ kind: 'message', message: run.items[0]!, album: run.items });
    } else {
      items.push({ kind: 'message', message: run.message });
    }
    const current = run.kind === 'album' ? run.items[0]! : run.message;
    const nextRun = runs[index + 1];
    const next = nextRun
      ? nextRun.kind === 'album'
        ? nextRun.items[0]!
        : nextRun.message
      : undefined;
    const currentTime = current.CREATED_TIME ?? Date.now();
    const sameDay =
      next &&
      new Date(currentTime).toDateString() ===
        new Date(next.CREATED_TIME ?? currentTime).toDateString();
    if (!sameDay) {
      items.push({
        kind: 'divider',
        key: `divider-${currentTime}-${index}`,
        label: dayLabel(currentTime),
      });
    }
  });
  return items;
}

export function ChatDetailScreen({ route, navigation }: RootScreenProps<'ChatDetail'>) {
  const { chatRoomJid, isGroup } = route.params;
  const styles = useStyles(makeStyles);
  const myJid = useAppSelector((state) => state.auth.jid);
  const { messages, loading, hasMore, loadMore, loadThrough } = useMessages(chatRoomJid);
  const listItems = useMemo(() => buildListItems(messages), [messages]);

  // Tapping a reply's quote jumps to the original: load older pages until
  // it's in the list, scroll it to the middle, and tint it briefly.
  const listRef = useRef<FlatList<ListItem>>(null);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [replyParentMissing, setReplyParentMissing] = useState(false);
  const dismissReplyParentMissing = useCallback(() => setReplyParentMissing(false), []);
  // Set while the original is being paged in; the effect below scrolls once
  // the rows that hold it have rendered.
  const pendingJumpRef = useRef<number | null>(null);
  const scrollRetriesRef = useRef(0);
  const scrollToMessage = useCallback((items: ListItem[], messageId: number) => {
    const index = items.findIndex(
      (i) => i.kind === 'message' && rowMessages(i).some((m) => m._ID === messageId),
    );
    if (index < 0) return false;
    scrollRetriesRef.current = 0;
    listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    return true;
  }, []);
  const jumpToMessage = useCallback(
    async (messageId: number) => {
      setReplyParentMissing(false);
      if (scrollToMessage(listItems, messageId)) {
        setHighlightedId(messageId);
        return;
      }
      pendingJumpRef.current = messageId;
      const found = await loadThrough(messageId);
      if (found) {
        setHighlightedId(messageId);
      } else {
        pendingJumpRef.current = null;
        setReplyParentMissing(true);
      }
    },
    [listItems, loadThrough, scrollToMessage],
  );
  useEffect(() => {
    const messageId = pendingJumpRef.current;
    if (messageId !== null && scrollToMessage(listItems, messageId)) {
      pendingJumpRef.current = null;
    }
  }, [listItems, scrollToMessage]);
  useEffect(() => {
    if (highlightedId === null) return undefined;
    const timer = setTimeout(() => setHighlightedId(null), 1500);
    return () => clearTimeout(timer);
  }, [highlightedId]);
  // Rows far above the rendered window have no measured offset yet: scroll
  // by the average row height to get them rendered, then aim again.
  const handleScrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      if (scrollRetriesRef.current >= 5) return;
      scrollRetriesRef.current += 1;
      setTimeout(() => {
        listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      }, 100);
    },
    [],
  );
  const isPeerTyping = useAppSelector(
    (state) => typingSelectors.selectById(state, chatRoomJid)?.isTyping ?? false,
  );
  // Group presence isn't a single-person concept — 1:1 only, same scope the
  // existing onIdentityPress group-vs-1:1 branch already draws.
  const presence = useAppSelector((state) =>
    isGroup ? undefined : presenceSelectors.selectById(state, chatRoomJid),
  );
  const stickers = useMediaPicker('stickers');
  const gifs = useMediaPicker('gifs');
  // ChatInputBar writes its actual keyboard lift here (keyboard height minus
  // the bottom inset it already sits above), so the list shrinks by exactly
  // the amount the composer rises — no gap above or below it.
  const keyboardOffset = useSharedValue(0);
  const listAnimatedStyle = useAnimatedStyle(() => ({ marginBottom: keyboardOffset.value }));
  // Long texts the reader expanded with "Show more". The list unmounts rows
  // that scroll far off-screen, and a remounted bubble starts collapsed
  // unless told otherwise, so this outlives the rows. A ref, not state:
  // the bubble re-renders itself on expand, so the list doesn't have to.
  const expandedMessageIds = useRef(new Set<number>()).current;
  const [jewelboxFullVisible, setJewelboxFullVisible] = useState(false);
  const handleJewelboxFull = useCallback(() => setJewelboxFullVisible(true), []);
  const dismissJewelboxFull = useCallback(() => setJewelboxFullVisible(false), []);

  // "Forwarded to N chats", set when ForwardMessageScreen returns here.
  const { forwardedCount, forwardedAt } = route.params;
  const [forwardedToast, setForwardedToast] = useState<string | null>(null);
  const [shownForwardAt, setShownForwardAt] = useState(forwardedAt);
  if (forwardedAt !== shownForwardAt) {
    // A new forward came back: show its toast (state set during render, so no extra effect pass).
    setShownForwardAt(forwardedAt);
    if (forwardedAt && forwardedCount) setForwardedToast(forwardedToastTitle(forwardedCount));
  }
  const dismissForwardedToast = useCallback(() => setForwardedToast(null), []);

  const {
    linkProps,
    copied: linkCopied,
    dismissCopied: dismissLinkCopied,
  } = useMessageLinks(navigation, chatRoomJid);

  const [mediaError, setMediaError] = useState<string | null>(null);
  const dismissMediaError = useCallback(() => setMediaError(null), []);
  // The message currently being composed as a reply (swipe-to-reply or the
  // long-press menu's "Reply" action) — cleared once sent or cancelled.
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  // Reply from MediaViewerScreen: it returns here with the message to quote.
  const { replyToMessageId, replyRequestedAt } = route.params;
  useEffect(() => {
    if (!replyToMessageId || !replyRequestedAt) return undefined;
    let cancelled = false;
    void getMessageById(replyToMessageId).then((message) => {
      if (!cancelled && message) setReplyingTo(message);
    });
    return () => {
      cancelled = true;
    };
  }, [replyToMessageId, replyRequestedAt]);
  // Backs ConversationActionSheet (Pin/Archive/Delete) via the header's
  // "more" action — needs IS_PINNED/IS_ARCHIVED, not just the route's
  // chatRoomJid/title/isGroup params.
  const [conversationSheetVisible, setConversationSheetVisible] = useState(false);
  // Multi-select mode: local `_ID`s of the selected messages. Screen-local on
  // purpose (not Redux, not SQLite): it means nothing once you leave the
  // chat. Selecting is simply "this set is non-empty", so deselecting the
  // last message leaves the mode on its own.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(() => new Set());
  // Derived from the loaded rows, so a selected message that disappears
  // (deleted, or the list reloaded) simply drops out of the selection, and
  // the mode ends if none are left.
  const selectedMessages = useMemo(
    () => (selectedIds.size > 0 ? messages.filter((m) => selectedIds.has(m._ID)) : []),
    [messages, selectedIds],
  );
  const selecting = selectedMessages.length > 0;
  // Close the keyboard on entering selection mode: while it's open the first
  // tap on a message only dismisses it instead of selecting (e2e D26).
  useEffect(() => {
    if (selecting) Keyboard.dismiss();
  }, [selecting]);
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const toggleSelected = useCallback((message: ChatMessage) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(message._ID)) next.delete(message._ID);
      else next.add(message._ID);
      return next;
    });
  }, []);
  // An album row selects or deselects all its items together.
  const toggleSelectedAll = useCallback((rowItems: ChatMessage[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = rowItems.every((m) => next.has(m._ID));
      for (const m of rowItems) {
        if (allSelected) next.delete(m._ID);
        else next.add(m._ID);
      }
      return next;
    });
  }, []);
  const contact = useContact(chatRoomJid);
  // The route's title is a snapshot from when the chat was opened; an
  // unknown sender's number (or a name saved via "Add to contacts") arrives
  // later, so prefer the live Contact row once it has anything better.
  const title =
    contact && !isGroup && conversationDisplayName(contact) !== UNKNOWN_SENDER_LABEL
      ? conversationDisplayName(contact)
      : route.params.title;
  // Rows read the selection and the chat title (a 1:1 incoming bubble's
  // sender name) through props, which FlatList only re-renders for when
  // something it watches changes.
  const listExtraData = useMemo(
    () => ({ selectedIds, title, highlightedId }),
    [selectedIds, title, highlightedId],
  );
  const showUnknownSenderPrompt = !isGroup && !!contact && needsUnknownSenderPrompt(contact);
  const isBlocked = !isGroup && contact?.IS_BLOCKED === 1;
  const hasLeftGroup = isGroup && contact?.IS_GROUP_LEFT === 1;
  // Reacting is offered with exactly one message selected, and only where we
  // could also send a message (not while blocked, left, or before answering
  // the unknown-sender prompt).
  const reactionTarget =
    selectedMessages.length === 1 &&
    selectedMessages[0].SENDER_MSG_ID &&
    !hasLeftGroup &&
    !isBlocked &&
    !showUnknownSenderPrompt
      ? selectedMessages[0]
      : null;
  const reactionTargetReactions = useMessageReactions(
    chatRoomJid,
    reactionTarget?.SENDER_MSG_ID ?? null,
    reactionTarget?.CREATOR_JID ?? null,
  );
  const ownReactionEmoji =
    (myJid && reactionTargetReactions.find((r) => r.reactorJids.includes(myJid))?.emoji) || null;
  const handlePickReaction = useCallback(
    (emoji: string) => {
      if (!reactionTarget) return;
      void chatService.setMessageReaction(
        reactionTarget,
        emoji === ownReactionEmoji ? null : emoji,
      );
      clearSelection();
    },
    [reactionTarget, ownReactionEmoji, clearSelection],
  );
  const canReact = !hasLeftGroup && !isBlocked && !showUnknownSenderPrompt;
  const [unknownSenderBusy, setUnknownSenderBusy] = useState(false);
  const resolveRequestedRef = useRef(false);
  // Composer's reply-bar quote preview only — IMAGE/VIDEO need a real
  // resolved URI (MEDIA_CLOUD/_THUMBNAIL is an S3 key, not a loadable uri);
  // sticker/gif/voice/text don't need one, see toQuotedContent's fallback.
  // A photo is shown only if already downloaded (never fetched just for a
  // quote); a video's small poster frame still resolves normally.
  const replyingToImageUri = useCachedMediaUri(
    replyingTo?.MSG_TYPE === MSG_TYPE.IMAGE ? replyingTo.MEDIA_CLOUD : null,
  );
  const replyingToThumbUri = useResolvedMediaUri(
    replyingTo?.MSG_TYPE === MSG_TYPE.VIDEO ? replyingTo.MEDIA_CLOUD_THUMBNAIL : null,
  );
  const replyingToMediaUri = replyingToImageUri ?? replyingToThumbUri;
  const replyingToSenderName = useDisplayName(
    isGroup && replyingTo && replyingTo.CREATOR_JID !== myJid ? replyingTo.CREATOR_JID : null,
  );
  const voiceRecorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  // Hands the finalized recording off from onRecordingStop to
  // onSendVoiceNote — ChatInputBar's mock only carries duration/waveform
  // through that callback, not the real file, so this is the one place the
  // actual recorded file lives in between.
  const pendingVoiceUriRef = useRef<string | null>(null);
  // Backs ChatInputBar's review-step preview (previewPlaying/
  // onTogglePreviewPlayback) with real playback of the just-finalized
  // recording — set once in onRecordingStop, cleared on discard/send.
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const previewPlayer = useAudioPlayer(previewUri);
  const previewStatus = useAudioPlayerStatus(previewPlayer);
  // 1:1 only — a group header represents the whole room, not one person;
  // group photo is out of scope here (see profile-picture-upload-and-display plan).
  const headerAvatarSource = useAvatarSource(isGroup ? null : chatRoomJid);
  useRefreshProfilePicOnOpen(isGroup ? null : chatRoomJid);

  useEffect(() => {
    chatService.setActiveConversation(chatRoomJid);
    return () => chatService.setActiveConversation(null);
  }, [chatRoomJid]);

  // Downloads an unknown sender's profile (phone number) for the prompt.
  // ChatListScreen also does this on open, but a push deep link opens this
  // screen directly, so check here too. Once per mount.
  useEffect(() => {
    if (isGroup || !contact || resolveRequestedRef.current) return;
    if (!isUnknownSender(contact) || contact.CONTACT_NUMBER != null) return;
    resolveRequestedRef.current = true;
    void chatService.resolveUnknownSender(chatRoomJid);
  }, [isGroup, contact, chatRoomJid]);

  const runUnknownSenderAction = useCallback(async (action: () => Promise<unknown>) => {
    setUnknownSenderBusy(true);
    try {
      await action();
    } catch (error) {
      if (__DEV__) console.log('[ChatDetailScreen] unknown-sender action failed:', error);
    } finally {
      setUnknownSenderBusy(false);
    }
  }, []);

  // Flushes any jewels picked in this conversation to the backend as soon
  // as the user navigates away — see authService.flushPickedJewels (also
  // triggered on app background/foreground, for the case this never fires
  // because the app was killed instead). Uses 'beforeRemove', not 'blur':
  // confirmed via live testing that popping this screen (back button) fires
  // 'beforeRemove' and unmounts reliably, but never dispatches 'blur' before
  // this effect's own cleanup (which unsubscribes) already runs — 'blur'
  // arrives too late (if at all) for a pop specifically, so it silently
  // never fires.
  useEffect(() => {
    return navigation.addListener('beforeRemove', (event) => {
      // Back (hardware button or iOS swipe) while selecting only leaves
      // selection mode, it doesn't leave the chat.
      if (selecting) {
        event.preventDefault();
        setSelectedIds(new Set());
        return;
      }
      if (__DEV__) console.log('[ChatDetailScreen] beforeRemove fired, flushing picked jewels');
      void authService.flushPickedJewels();
    });
  }, [navigation, selecting]);

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      // MessageSelectionBar replaces the header while selecting.
      headerShown: !selecting,
      title,
      headerProps: {
        avatar: { source: headerAvatarSource, initials: initialsFor(title) },
        subtitle: isPeerTyping
          ? 'typing…'
          : presence?.isOnline
            ? 'Online'
            : presence?.lastSeenMs
              ? `Last seen ${formatTime(presence.lastSeenMs)}`
              : undefined,
        // Tints the subtitle text + the header avatar's presence dot (see
        // @nocturnalflow/design-system's Header/Avatar) — 'none' renders no
        // dot at all, distinct from 'offline', for a peer we've never
        // actually heard a presence stanza from yet.
        presence: !presence ? 'none' : presence.isOnline ? 'online' : 'offline',
        onIdentityPress: isGroup
          ? () => navigation.navigate('GroupInfo', { chatRoomJid, title })
          : () => navigation.navigate('ProfileDetail', { chatRoomJid, title }),
        actions: [
          { key: 'call', label: `Call ${title}`, icon: Phone, disabled: true },
          {
            key: 'more',
            label: 'Conversation options',
            icon: MoreVertical,
            onPress: () => setConversationSheetVisible(true),
          },
        ],
      },
    };
    navigation.setOptions(options);
  }, [
    navigation,
    title,
    isPeerTyping,
    presence,
    isGroup,
    chatRoomJid,
    headerAvatarSource,
    selecting,
  ]);

  const handleForwardSelected = () => {
    if (selectedMessages.length === 0) return;
    navigation.navigate('ForwardMessage', { messages: sortInChatOrder(selectedMessages) });
    clearSelection();
  };

  const handleToggleStarSelected = async () => {
    await chatService.setMessagesStarred(selectedMessages, !allStarred(selectedMessages));
    clearSelection();
  };

  const handleCopySelected = async () => {
    await Clipboard.setStringAsync(selectionCopyText(selectedMessages));
    clearSelection();
  };

  const handleDeleteSelected = () => {
    const toDelete = selectedMessages;
    const count = toDelete.length;
    if (count === 0) return;
    Alert.alert(
      count === 1 ? 'Delete message?' : `Delete ${count} messages?`,
      count === 1
        ? 'This only deletes it from this device.'
        : 'This only deletes them from this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            clearSelection();
            void chatService.deleteMessagesForMe(toDelete);
          },
        },
      ],
    );
  };

  // NOTE: chatService.sendTypingIndicator exists and is fully wired on the
  // receive side (stropheEvents -> chatSlice's typing entity adapter), but
  // ChatInputBar's documented props don't expose an onChangeText/keystroke
  // seam to drive it from here — see this package's CLAUDE.md component
  // index. Wiring outgoing typing indicators needs that prop added
  // upstream in @nocturnalflow/design-system, the same way onSendVoiceNote
  // etc. are seams into ChatInputBar's internal state.

  const handleSend = async (text: string) => {
    if (!myJid || !text.trim()) return;
    await chatService.sendTextMessage({
      chatRoomJid,
      isGroupMsg: isGroup,
      text: text.trim(),
      senderJid: myJid,
      senderName: null,
      replyParent: replyingTo?._ID ?? null,
    });
    setReplyingTo(null);
  };

  const handleSendSticker = async (item: PickerMediaItem) => {
    if (!myJid) return;
    await chatService.sendStickerMessage({
      chatRoomJid,
      isGroupMsg: isGroup,
      senderJid: myJid,
      senderName: null,
      item,
    });
  };

  const handleSendGif = async (item: PickerMediaItem) => {
    if (!myJid) return;
    await chatService.sendGifMessage({
      chatRoomJid,
      isGroupMsg: isGroup,
      senderJid: myJid,
      senderName: null,
      item,
    });
  };

  /**
   * Mic permission + real capture, wired into ChatInputBar's otherwise
   * UI-only mock recorder (see onSendVoiceNote below). Unlike handleAttach's
   * gallery picker, requesting mic permission and recording are in-process
   * expo-audio calls, not a separate Activity — no
   * setTransientBackgroundExpected wrapping needed here.
   */
  const handleRecordingStart = async () => {
    const { granted } = await AudioModule.requestRecordingPermissionsAsync();
    if (!granted) {
      setMediaError('Microphone access is needed to record a voice message.');
      return;
    }
    // iOS puts the session in the .record/.playAndRecord category while
    // allowsRecording is true, which must be switched back off in
    // handleRecordingStop/handleDiscardRecording below — otherwise a
    // just-recorded file's preview playback comes out silent/routed to the
    // earpiece instead of the speaker (confirmed against the design
    // system's own useVoiceRecorder demo hook, which hit the same thing).
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await voiceRecorder.prepareToRecordAsync();
    voiceRecorder.record();
  };

  const handleRecordingStop = async () => {
    // Not recording means handleRecordingStart's permission request was
    // denied — ChatInputBar's mock UI doesn't know that and still calls
    // onRecordingStop when the user taps its stop button regardless.
    if (!voiceRecorder.isRecording) {
      return;
    }
    await voiceRecorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    pendingVoiceUriRef.current = voiceRecorder.uri ?? null;
    setPreviewUri(voiceRecorder.uri ?? null);
  };

  const handleTogglePreviewPlayback = () => {
    if (previewStatus.playing) {
      previewPlayer.pause();
      return;
    }
    // Resume from pause, but restart from 0 once playback has run out —
    // otherwise a finished preview's play button would look inert.
    const finished =
      previewStatus.duration > 0 && previewStatus.currentTime >= previewStatus.duration;
    if (finished) previewPlayer.seekTo(0);
    previewPlayer.play();
  };

  const handleDiscardRecording = async () => {
    // Discard can fire mid-recording (trash tapped before stop), so it
    // still needs to stop the recorder and release allowsRecording itself —
    // otherwise the session is left stuck in recording mode for every
    // bubble's playback afterward.
    if (voiceRecorder.isRecording) {
      await voiceRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    }
    if (previewStatus.playing) previewPlayer.pause();
    pendingVoiceUriRef.current = null;
    setPreviewUri(null);
  };

  const handleSendVoiceNote = async ({ duration }: { duration: string; waveform: number[] }) => {
    const recordedUri = pendingVoiceUriRef.current;
    pendingVoiceUriRef.current = null;
    if (previewStatus.playing) previewPlayer.pause();
    setPreviewUri(null);
    if (!myJid || !recordedUri) {
      setMediaError("Couldn't record that — try again.");
      return;
    }

    const durationMs = clockStringToMs(duration);
    const capCheck = checkVoiceCaps(durationMs);
    if (!capCheck.ok) {
      setMediaError(capCheck.reason ?? "That recording can't be sent.");
      return;
    }

    try {
      const prepared = await prepareVoiceForUpload(recordedUri, durationMs);
      await chatService.sendVoiceMessage({
        chatRoomJid,
        isGroupMsg: isGroup,
        senderJid: myJid,
        senderName: null,
        prepared,
      });
    } catch (error) {
      if (__DEV__) console.log('[ChatDetailScreen] handleSendVoiceNote failed:', error);
      setMediaError("Couldn't prepare that recording — try again.");
    }
  };

  /**
   * Gallery only (no camera). Picks up to MAX_MEDIA_PER_SEND photos/videos in
   * the order tapped, drops any over the caps with one message (no DB or
   * network side effects), then opens MediaComposeScreen for the caption,
   * removing or adding items, and Send. Preparing (downscale, video
   * compression) and sending happen there.
   */
  const handleAttach = async () => {
    if (!myJid) return;
    // The picker launches a separate Activity on Android, genuinely
    // pausing this one — see useAppState.ts's setTransientBackgroundExpected
    // doc comment for why that must not trigger a chat-session reset.
    setTransientBackgroundExpected(true);
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 1,
        allowsMultipleSelection: true,
        selectionLimit: MAX_MEDIA_PER_SEND,
        orderedSelection: true,
      });
    } finally {
      setTransientBackgroundExpected(false);
    }
    if (result.canceled) return;

    const { accepted, problem } = acceptPickedMedia(result.assets);
    if (problem) setMediaError(problem);
    if (accepted.length === 0) return;

    navigation.navigate('MediaCompose', {
      chatRoomJid,
      isGroup,
      title,
      assets: accepted,
    });
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      {selecting ? (
        <MessageSelectionBar
          testID="chat-detail.selection"
          count={selectedMessages.length}
          allStarred={allStarred(selectedMessages)}
          canCopy={canCopySelection(selectedMessages)}
          onCancel={clearSelection}
          onForward={handleForwardSelected}
          onToggleStar={() => void handleToggleStarSelected()}
          onCopy={() => void handleCopySelected()}
          onDelete={handleDeleteSelected}
          onReply={
            selectedMessages.length === 1
              ? () => {
                  setReplyingTo(selectedMessages[0]);
                  clearSelection();
                }
              : undefined
          }
          onInfo={
            selectedMessages.length === 1 &&
            selectedMessages[0].CREATOR_JID === myJid &&
            selectedMessages[0].MSG_TYPE !== MSG_TYPE.SYSTEM
              ? () => {
                  const message = selectedMessages[0];
                  clearSelection();
                  navigation.navigate('MessageInfo', {
                    messageId: message._ID,
                    chatRoomJid,
                    isGroup,
                    chatTitle: title,
                  });
                }
              : undefined
          }
        />
      ) : null}
      {reactionTarget ? (
        <QuickReactionBar
          testID="chat-detail.reaction-picker"
          selectedEmoji={ownReactionEmoji}
          onPick={handlePickReaction}
        />
      ) : null}
      <Animated.FlatList
        ref={listRef}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        testID="chat-detail.messages"
        style={[styles.list, listAnimatedStyle]}
        contentContainerStyle={styles.listContent}
        data={listItems}
        extraData={listExtraData}
        // Stickers and GIFs are animated .gifs, and Android keeps animating
        // (and redrawing) every one that is still attached, on screen or
        // not: an idle chat with a few of them kept the emulator at 24 fps
        // and ~600% host CPU. Detaching off-screen rows stops theirs, and a
        // smaller window (default 21 screens) mounts fewer of them at all.
        removeClippedSubviews={Platform.OS === 'android'}
        windowSize={7}
        inverted
        keyExtractor={(item) => (item.kind === 'divider' ? item.key : String(item.message._ID))}
        ItemSeparatorComponent={ItemSeparator}
        onEndReached={() => {
          if (hasMore) void loadMore();
        }}
        onEndReachedThreshold={0.4}
        // Inverted + newest-first data: ListHeaderComponent renders at the
        // visual bottom (right above the composer), which is where a
        // "peer is typing" indicator belongs.
        ListHeaderComponent={isPeerTyping ? <TypingIndicator testID="chat-detail.typing" /> : null}
        renderItem={({ item }) => {
          if (item.kind === 'divider') {
            return (
              <View style={styles.dividerRow}>
                <SystemLabel testID={`chat-detail.divider.${item.key}`} text={item.label} />
              </View>
            );
          }
          if (item.message.MSG_TYPE === MSG_TYPE.SYSTEM) {
            return (
              <View style={styles.dividerRow}>
                <SystemLabel
                  testID={messageTestID(item.message)}
                  text={item.message.MSG_TEXT ?? ''}
                />
              </View>
            );
          }
          return (
            <MessageBubbleRow
              message={item.message}
              album={item.album}
              chatRoomJid={chatRoomJid}
              myJid={myJid}
              isGroup={isGroup}
              peerName={title}
              onJewelCapped={handleJewelboxFull}
              navigation={navigation}
              onReply={setReplyingTo}
              expandedMessageIds={expandedMessageIds}
              linkProps={linkProps}
              selectionMode={selecting}
              selected={rowMessages(item).every((m) => selectedIds.has(m._ID))}
              onToggleSelected={
                item.album ? () => toggleSelectedAll(rowMessages(item)) : toggleSelected
              }
              highlighted={
                highlightedId !== null && rowMessages(item).some((m) => m._ID === highlightedId)
              }
              onJumpToMessage={jumpToMessage}
              canReact={canReact}
            />
          );
        }}
        ListEmptyComponent={
          !loading ? (
            <View testID="chat-detail.empty" style={styles.empty}>
              <Text style={styles.emptyText}>Say hello 👋</Text>
            </View>
          ) : null
        }
      />

      {jewelboxFullVisible ? (
        <View style={styles.toastWrap}>
          <Toast
            testID="chat-detail.toast.jewelbox-full"
            variant="warning"
            title="Jewelbox full"
            description="You can't pick any more jewels right now."
            onDismiss={dismissJewelboxFull}
          />
        </View>
      ) : null}

      {forwardedToast ? (
        <View style={styles.toastWrap}>
          <Toast
            testID="chat-detail.toast.forwarded"
            variant="success"
            title={forwardedToast}
            onDismiss={dismissForwardedToast}
          />
        </View>
      ) : null}

      {linkCopied ? (
        <View style={styles.toastWrap}>
          <Toast
            testID="chat-detail.toast.copied"
            variant="success"
            title={linkCopied}
            onDismiss={dismissLinkCopied}
          />
        </View>
      ) : null}

      {replyParentMissing ? (
        <View style={styles.toastWrap}>
          <Toast
            testID="chat-detail.toast.reply-missing"
            variant="warning"
            title="Original message not found"
            description="It was deleted from this chat."
            onDismiss={dismissReplyParentMissing}
          />
        </View>
      ) : null}

      {mediaError ? (
        <View style={styles.toastWrap}>
          <Toast
            testID="chat-detail.toast.media-error"
            variant="warning"
            title="Can't send that"
            description={mediaError}
            onDismiss={dismissMediaError}
          />
        </View>
      ) : null}

      {showUnknownSenderPrompt && contact ? (
        <UnknownSenderPrompt
          testID="unknown-sender"
          contact={contact}
          busy={unknownSenderBusy}
          onContinue={() =>
            void runUnknownSenderAction(() => unknownSenderService.acceptUnknownSender(chatRoomJid))
          }
          onBlock={() =>
            void runUnknownSenderAction(() => unknownSenderService.blockContact(chatRoomJid))
          }
          onAdd={() =>
            void runUnknownSenderAction(async () => {
              // The Contacts app's create form is a separate Activity, like the
              // image picker (see handleAttach): without this the app treats it
              // as a real background, drops the XMPP session, and the roster
              // subscribe sent right after saving is silently skipped.
              setTransientBackgroundExpected(true);
              try {
                await unknownSenderService.addUnknownSenderToContacts(chatRoomJid);
              } finally {
                setTransientBackgroundExpected(false);
              }
            })
          }
        />
      ) : hasLeftGroup ? (
        <LeftGroupBanner testID="left-group-banner" />
      ) : isBlocked ? (
        <BlockedBanner
          testID="blocked-banner"
          busy={unknownSenderBusy}
          onUnblock={() =>
            void runUnknownSenderAction(() => unknownSenderService.unblockContact(chatRoomJid))
          }
        />
      ) : (
        <ChatInputBar
          testID="chat-detail.composer"
          keyboardOffset={keyboardOffset}
          onSend={handleSend}
          onAttach={handleAttach}
          stickers={stickers}
          gifs={gifs}
          onSendSticker={handleSendSticker}
          onSendGif={handleSendGif}
          onSendVoiceNote={handleSendVoiceNote}
          onRecordingStart={handleRecordingStart}
          onRecordingStop={handleRecordingStop}
          onDiscardRecording={handleDiscardRecording}
          {...(previewUri
            ? {
                previewPlaying: previewStatus.playing,
                onTogglePreviewPlayback: handleTogglePreviewPlayback,
              }
            : {})}
          {...(replyingTo
            ? {
                replyTo: {
                  senderName:
                    replyingTo.CREATOR_JID === myJid
                      ? 'You'
                      : ((isGroup ? (replyingToSenderName ?? replyingTo.SENDER_NAME) : title) ??
                        'Unknown'),
                  content: toQuotedContent(replyingTo, replyingToMediaUri),
                },
                onCancelReply: () => setReplyingTo(null),
              }
            : {})}
        />
      )}

      <ConversationActionSheet
        testID="conversation-actions"
        visible={conversationSheetVisible}
        conversation={contact}
        onClose={() => setConversationSheetVisible(false)}
      />
    </SafeAreaView>
  );
}

const NO_ALBUM: ChatMessage[] = [];

/** One status for an album bubble: failed or pending if any item is, else the least advanced. */
function albumStatus(items: ChatMessage[]): ReturnType<typeof deriveMessageStatus> {
  const statuses = items.map(deriveMessageStatus);
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('pending')) return 'pending';
  if (statuses.includes('sent')) return 'sent';
  if (statuses.includes('delivered')) return 'delivered';
  return 'read';
}

export function MessageBubbleRow({
  message,
  album,
  chatRoomJid,
  myJid,
  isGroup,
  peerName,
  onJewelCapped,
  navigation,
  onReply,
  expandedMessageIds,
  linkProps,
  selectionMode,
  selected,
  onToggleSelected,
  highlighted,
  onJumpToMessage,
  canReact,
  preview = false,
}: {
  /** For an album: its first item, which carries the caption. */
  message: ChatMessage;
  /** Two or more photos/videos of one album, in album order: drawn as one
   * imageGroup bubble. Reply and reactions pills follow `message`/all items. */
  album?: ChatMessage[];
  navigation: NativeStackNavigationProp<RootStackParamList>;
  chatRoomJid: string;
  myJid: string | null;
  isGroup: boolean;
  /** The 1:1 chat's display name (the header title); unused in groups. */
  peerName: string;
  onJewelCapped: () => void;
  onReply: (message: ChatMessage) => void;
  expandedMessageIds: Set<number>;
  /** Tappable links and phone numbers for a text or caption (useMessageLinks). */
  linkProps: ReturnType<typeof useMessageLinks>['linkProps'];
  /** Multi-select is on: a tap (or long-press) anywhere on the row toggles
   * it, and swipe-to-reply / opening media are off. */
  selectionMode: boolean;
  selected: boolean;
  onToggleSelected: (message: ChatMessage) => void;
  /** Briefly tinted after a jump from a reply's quote. */
  highlighted: boolean;
  /** Scrolls to a message by local `_ID` (the quote's REPLY_PARENT). */
  onJumpToMessage: (messageId: number) => void;
  /** Tapping a reaction pill toggles ours (off while blocked or left). */
  canReact: boolean;
  /** Read-only copy of the bubble (MessageInfoScreen): no swipe-to-reply,
   * long-press, quote jump or forward button. Media still opens. */
  preview?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const direction = message.CREATOR_JID === myJid ? 'outgoing' : 'incoming';
  const albumItems = album && album.length > 1 ? album : NO_ALBUM;
  const isAlbum = albumItems.length > 1;
  const status = isAlbum ? albumStatus(albumItems) : deriveMessageStatus(message);
  // The newest item's time: an album is "sent" when its last item is.
  const timeMs = isAlbum
    ? Math.max(...albumItems.map((m) => m.CREATED_TIME ?? 0))
    : message.CREATED_TIME;
  const albumTiles = useAlbumTiles(albumItems);
  const albumReactions = useAlbumReactions(chatRoomJid, albumItems);
  // Group sender names resolve via the game server, never a raw JID (see
  // useDisplayName/identityService.ts), falling back to the stored
  // SENDER_NAME while the resolved name is in flight, rather than a blank
  // flash on first appearance. 1:1 never uses SENDER_NAME: there it is the
  // peer's XMPP resource (a session id like "1797-657658-…", see
  // stropheEvents), which a sticker's accessibility label read out as
  // "Sticker from 1797-…". Incoming 1:1 messages are from the chat's peer,
  // so they take its display name; our own pass none.
  const resolvedSenderName = useDisplayName(isGroup ? message.CREATOR_JID : null);
  const bubbleSenderName = isGroup
    ? (resolvedSenderName ?? message.SENDER_NAME ?? undefined)
    : direction === 'incoming'
      ? peerName
      : undefined;
  const singleReactions = useMessageReactions(
    chatRoomJid,
    isAlbum ? null : message.SENDER_MSG_ID,
    isAlbum ? null : message.CREATOR_JID,
  );
  const reactions = isAlbum ? albumReactions : singleReactions;
  const ownReaction = myJid ? reactions.find((r) => r.reactorJids.includes(myJid)) : undefined;
  // MessageBubble's status prop models pending/sent/delivered/seen
  // (outgoing-only) — 'pending' (not yet submitted to the server) draws a
  // clock glyph in place of the ticks. 'failed' isn't a DeliveryState at
  // all; it additionally renders the caption below instead.
  const bubbleStatus =
    status === 'read'
      ? 'seen'
      : status === 'delivered'
        ? 'delivered'
        : status === 'pending'
          ? 'pending'
          : 'sent';
  // An album shows one jewel at a time: the first item's still unpicked at mount.
  const [jewelMessage] = useState(() =>
    isAlbum ? (albumItems.find((m) => m.JEWEL_TYPE && !m.IS_JEWEL_PICKED) ?? message) : message,
  );
  const jewelIconType = jewelMessage.JEWEL_TYPE
    ? JEWEL_ICON_BY_TYPE[jewelMessage.JEWEL_TYPE]
    : undefined;
  const canPickJewel = useCanPickJewel();
  // Seeded once at mount, not re-derived from `message` on every render:
  // once the jewel is tapped, chatService.pickJewel flips IS_JEWEL_PICKED in
  // SQLite, which would otherwise yank this row's icon away mid-animation.
  // Pinning it here means only this component's own animation-end callback
  // (below) decides when the slot actually goes away.
  const [jewelVisible, setJewelVisible] = useState(
    direction === 'incoming' && !!jewelIconType && !jewelMessage.IS_JEWEL_PICKED,
  );
  // Null args for every other MSG_TYPE are harmless no-ops, kept
  // unconditional so hook order never changes across renders. Photos are
  // cache-only: a received photo downloads only when the user opens it in
  // MediaViewerScreen (services/mediaVisibilityService.ts). Video poster
  // frames and voice notes still resolve (download) automatically.
  const resolvedImageUri = useCachedMediaUri(
    !isAlbum && message.MSG_TYPE === MSG_TYPE.IMAGE ? message.MEDIA_CLOUD : null,
  );
  const resolvedThumb = useResolvedMedia(
    !isAlbum && message.MSG_TYPE === MSG_TYPE.VIDEO ? message.MEDIA_CLOUD_THUMBNAIL : null,
  );
  const resolvedThumbUri = resolvedThumb.uri;
  const resolvedVoice = useResolvedMedia(
    message.MSG_TYPE === MSG_TYPE.VOICE ? message.MEDIA_CLOUD : null,
  );
  const resolvedVoiceUri = resolvedVoice.uri;
  const voicePlayback = useVoicePlayback(message._ID, resolvedVoiceUri);
  // Gone from the server (expired) and never downloaded here: nothing to
  // play, so say why instead of doing nothing.
  const toggleVoice = resolvedVoice.expired
    ? () =>
        Alert.alert(
          'Voice message expired',
          'It is no longer available. Ask the sender to send it again.',
        )
    : voicePlayback.toggle;
  // In-bubble reply quote — looked up by local _ID (REPLY_PARENT always
  // points at this device's own copy, see stropheEvents.ts's resolution on
  // receipt), not a hook, so it's a small local fetch-on-change effect
  // rather than a repository hook of its own.
  const [replyParentMessage, setReplyParentMessage] = useState<ChatMessage | null>(null);
  useEffect(() => {
    if (!message.REPLY_PARENT) {
      // Resets on a REPLY_PARENT change (not an external-system fetch
      // itself), but still intentional here — same accepted pattern as
      // useConversations.ts's initial-read effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReplyParentMessage(null);
      return;
    }
    let cancelled = false;
    void getMessageById(message.REPLY_PARENT).then((parent) => {
      if (!cancelled) setReplyParentMessage(parent);
    });
    return () => {
      cancelled = true;
    };
  }, [message.REPLY_PARENT]);
  const replyParentImageUri = useCachedMediaUri(
    replyParentMessage?.MSG_TYPE === MSG_TYPE.IMAGE ? replyParentMessage.MEDIA_CLOUD : null,
  );
  const replyParentThumbUri = useResolvedMediaUri(
    replyParentMessage?.MSG_TYPE === MSG_TYPE.VIDEO
      ? replyParentMessage.MEDIA_CLOUD_THUMBNAIL
      : null,
  );
  const replyParentMediaUri = replyParentImageUri ?? replyParentThumbUri;
  const replyParentSenderName = useDisplayName(
    isGroup && replyParentMessage && replyParentMessage.CREATOR_JID !== myJid
      ? replyParentMessage.CREATOR_JID
      : null,
  );
  const mediaAspectRatio =
    message.MEDIA_WIDTH && message.MEDIA_HEIGHT
      ? message.MEDIA_WIDTH / message.MEDIA_HEIGHT
      : undefined;
  // No loading-scrim prop exists on the image/video content kinds (confirmed
  // in the chat-media plan), so the spinner is an app-level overlay rather
  // than something passed through `content`.
  //
  // MEDIA_UPLOADED is only ever a meaningful signal for our *own* outgoing
  // row — insertIncomingMessage (stropheEvents.ts) hardcodes it to 0 for
  // every received message (it's never "uploaded" from this device's
  // perspective) and never flips it, so without the `direction === 'outgoing'`
  // guard this was permanently true for every incoming image/video — the
  // spinner never stopped rotating even once the file had fully downloaded.
  const isUploadingMedia =
    direction === 'outgoing' &&
    (isAlbum ? albumItems : [message]).some(
      (m) =>
        (m.MSG_TYPE === MSG_TYPE.IMAGE ||
          m.MSG_TYPE === MSG_TYPE.VIDEO ||
          m.MSG_TYPE === MSG_TYPE.VOICE) &&
        m.MEDIA_UPLOADED === 0 &&
        !m.IS_ERROR,
    );
  // Incoming media has no upload phase — its "still working" state is
  // simply "resolveMediaUri hasn't finished fetching/caching it yet",
  // which resolvedImageUri/resolvedThumbUri/resolvedVoiceUri already track.
  const isDownloadingMedia =
    !isAlbum &&
    direction === 'incoming' &&
    ((message.MSG_TYPE === MSG_TYPE.VIDEO && resolvedThumbUri === null && !resolvedThumb.expired) ||
      (message.MSG_TYPE === MSG_TYPE.VOICE && resolvedVoiceUri === null && !resolvedVoice.expired));
  const showMediaSpinner = isUploadingMedia || isDownloadingMedia;
  // A received photo that hasn't been opened yet: a download badge instead
  // of a spinner, since nothing is downloading until the user taps it.
  const showMediaDownload =
    !isUploadingMedia &&
    (isAlbum
      ? albumTiles.some((tile) => tile.kind === 'image' && tile.uri === null)
      : message.MSG_TYPE === MSG_TYPE.IMAGE && resolvedImageUri === null);
  // WhatsApp-style shortcut beside a photo/video bubble. Not while selecting,
  // and not before our own upload is done (there's nothing to forward yet).
  const showForwardButton =
    !selectionMode &&
    !preview &&
    (isAlbum || message.MSG_TYPE === MSG_TYPE.IMAGE || message.MSG_TYPE === MSG_TYPE.VIDEO) &&
    !(
      direction === 'outgoing' &&
      (isAlbum ? albumItems : [message]).some((m) => m.MEDIA_UPLOADED === 0)
    );
  const caption = isAlbum
    ? albumCaption(albumItems)
    : message.MEDIA_CAPTION?.trim()
      ? message.MEDIA_CAPTION
      : null;
  const testID = messageTestID(message);
  // A text message that is just one emoji draws large with no bubble, like a
  // sticker. A reply keeps the normal bubble, which carries the quote.
  const isEmojiSticker =
    message.MSG_TYPE === MSG_TYPE.TEXT && !message.IS_REPLY && isSingleEmoji(message.MSG_TEXT);
  // A photo/video opens the message viewer (reply, react, forward, edit);
  // an album opens its list screen first.
  // A long caption, like long text, stays expanded once "Show more" was
  // tapped, even after the row scrolls away and back.
  const captionExpansion = {
    defaultExpanded: expandedMessageIds.has(message._ID),
    onExpand: () => expandedMessageIds.add(message._ID),
    ...linkProps(caption),
  };

  const openMedia =
    selectionMode || (message.MSG_TYPE !== MSG_TYPE.IMAGE && message.MSG_TYPE !== MSG_TYPE.VIDEO)
      ? undefined
      : isAlbum
        ? () =>
            navigation.navigate('MediaAlbum', {
              chatRoomJid,
              isGroup,
              chatTitle: peerName,
              messageIds: albumItems.map((m) => m._ID),
            })
        : () =>
            navigation.navigate('MediaViewer', {
              kind: 'messages',
              chatRoomJid,
              isGroup,
              chatTitle: peerName,
              messageIds: [message._ID],
              index: 0,
            });

  return (
    <View
      testID={subTestID(testID, 'row')}
      style={[
        // A sticker has no bubble fill, so its timestamp would otherwise sit
        // 4px (ItemSeparator) from the next bubble and read as that one's.
        message.MSG_TYPE === MSG_TYPE.STICKER || isEmojiSticker ? styles.stickerRow : undefined,
        selectionMode ? styles.selectableRow : undefined,
        selected || highlighted ? styles.selectedRow : undefined,
      ]}
    >
      {/* MessageBubble has no selected state of its own, so the selected
          look (row tint + check) lives on this app-side row instead. */}
      {selectionMode ? (
        // The testID sits on this View, not the icon: lucide's SVG never shows
        // up in the UI tree that Maestro/UiAutomator/XCUITest read.
        <View
          testID={subTestID(testID, selected ? 'selected' : 'unselected')}
          collapsable={false}
          style={styles.selectionIndicator}
          pointerEvents="none"
        >
          {selected ? (
            <CircleCheck
              size={20}
              color={styles.selectionCheck.color}
              fill={styles.selectionCheck.backgroundColor}
            />
          ) : (
            <Circle size={20} color={styles.selectionCircle.color} />
          )}
        </View>
      ) : null}
      <View style={jewelVisible ? styles.jewelRow : undefined}>
        {jewelVisible && jewelIconType ? (
          <JewelPickIcon
            testID={subTestID(testID, 'jewel')}
            icon={jewelIconType}
            canPick={canPickJewel}
            onPick={() => void chatService.pickJewel(jewelMessage)}
            onCapped={onJewelCapped}
            onAnimationEnd={() => setJewelVisible(false)}
          />
        ) : null}
        {/* `alignSelf: 'stretch'` (not flex-end/flex-start) — MessageBubble's
            text-bubble width cap needs a definite width to flex-shrink
            against, which it gets by stretching into its immediate parent.
            A shrink-wrapped parent here would give it nothing to stretch
            into, so the cap silently stops working. Alignment of this row's
            own content (the "Forwarded" label) moves to `alignItems`
            instead, which still works correctly against the stretched
            width. Next to a jewel icon the parent is a row, where `stretch`
            only works vertically, so `flex: 1` gives the column the width
            left after the icon; otherwise it sizes to the bubble and the
            row runs off the screen. */}
        <View
          style={[
            {
              alignSelf: 'stretch',
              alignItems: direction === 'outgoing' ? 'flex-end' : 'flex-start',
            },
            jewelVisible ? styles.jewelColumn : undefined,
          ]}
        >
          {message.IS_FORWARD ? (
            <Text testID={subTestID(testID, 'forwarded')} style={styles.forwardedLabel}>
              {/* The trailing no-break space keeps Android from dropping the
                  "d": it measures italic, letter-spaced text too narrow. */}
              {'Forwarded\u00A0'}
            </Text>
          ) : null}
          {isEmojiSticker ? (
            <EmojiStickerBubble
              testID={testID}
              emoji={message.MSG_TEXT!.trim()}
              direction={direction}
              senderName={isGroup && direction === 'incoming' ? bubbleSenderName : undefined}
              timestamp={formatTime(message.CREATED_TIME)}
              status={direction === 'outgoing' ? bubbleStatus : undefined}
              onLongPress={preview ? undefined : () => onToggleSelected(message)}
              onSwipeReply={selectionMode || preview ? undefined : () => onReply(message)}
            />
          ) : (
            <View
              style={
                showForwardButton
                  ? [
                      styles.mediaWithForward,
                      direction === 'outgoing' ? styles.mediaWithForwardOutgoing : undefined,
                    ]
                  : styles.bubbleSlot
              }
            >
              <MessageBubble
                testID={testID}
                direction={direction}
                context={isGroup ? 'group' : 'direct'}
                senderName={bubbleSenderName}
                // Long-press selects the message (radio on the left, actions in
                // the selection bar), for one message as for several.
                onLongPress={preview ? undefined : () => onToggleSelected(message)}
                // Photos/videos open from the bubble's own press, not the
                // content's `onPress`/`onPlay`: those make the media an inner
                // Pressable that takes the touch, so the bubble's long-press
                // (selection) never fired on media messages.
                onPress={openMedia}
                onSwipeReply={selectionMode || preview ? undefined : () => onReply(message)}
                replyTo={
                  message.IS_REPLY && message.REPLY_PARENT
                    ? {
                        senderName:
                          replyParentMessage?.CREATOR_JID === myJid
                            ? 'You'
                            : // 1:1: anything not ours is the peer's. Its SENDER_NAME
                              // is the sender's XMPP resource (e.g.
                              // "1797-807439-606468-17d5…"), never a name.
                              ((isGroup
                                ? (replyParentSenderName ?? replyParentMessage?.SENDER_NAME)
                                : peerName) ?? 'Unknown'),
                        content: toQuotedContent(replyParentMessage, replyParentMediaUri),
                        onPress:
                          selectionMode || preview
                          ? undefined
                          : () => onJumpToMessage(message.REPLY_PARENT!),
                      }
                    : undefined
                }
                content={
                  isAlbum
                    ? {
                        kind: 'imageGroup',
                        tiles: albumTiles.map((tile) => ({
                          source: { uri: tile.uri ?? TRANSPARENT_PIXEL_URI },
                          kind: tile.kind,
                          duration:
                            tile.kind === 'video'
                              ? msToClockString(tile.durationMs ?? 0)
                              : undefined,
                        })),
                        caption: caption ?? undefined,
                        ...captionExpansion,
                      }
                    : message.MSG_TYPE === MSG_TYPE.IMAGE && caption
                      ? {
                          kind: 'textImage',
                          source: { uri: resolvedImageUri ?? TRANSPARENT_PIXEL_URI },
                          caption,
                          aspectRatio: mediaAspectRatio,
                          ...captionExpansion,
                        }
                      : message.MSG_TYPE === MSG_TYPE.STICKER
                        ? {
                            kind: 'sticker',
                            source: { uri: message.MEDIA_CLOUD ?? TRANSPARENT_PIXEL_URI },
                          }
                        : message.MSG_TYPE === MSG_TYPE.GIF
                          ? {
                              kind: 'gif',
                              source: { uri: message.MEDIA_CLOUD ?? TRANSPARENT_PIXEL_URI },
                            }
                          : message.MSG_TYPE === MSG_TYPE.IMAGE
                            ? {
                                kind: 'image',
                                source: { uri: resolvedImageUri ?? TRANSPARENT_PIXEL_URI },
                                aspectRatio: mediaAspectRatio,
                              }
                            : message.MSG_TYPE === MSG_TYPE.VIDEO
                              ? {
                                  kind: 'video',
                                  thumbnail: { uri: resolvedThumbUri ?? TRANSPARENT_PIXEL_URI },
                                  duration: msToClockString(message.MEDIA_DURATION_MS ?? 0),
                                  aspectRatio: mediaAspectRatio,
                                  caption: caption ?? undefined,
                                  ...captionExpansion,
                                }
                              : message.MSG_TYPE === MSG_TYPE.VOICE
                                ? {
                                    kind: 'voice',
                                    duration: msToClockString(message.MEDIA_DURATION_MS ?? 0),
                                    playing: voicePlayback.playing,
                                    progress: voicePlayback.progress,
                                    onTogglePlay: toggleVoice,
                                  }
                                : {
                                    kind: 'text',
                                    text: message.MSG_TEXT ?? '',
                                    defaultExpanded: expandedMessageIds.has(message._ID),
                                    onExpand: () => expandedMessageIds.add(message._ID),
                                    ...linkProps(message.MSG_TEXT),
                                  }
                }
                timestamp={formatTime(timeMs)}
                status={direction === 'outgoing' ? bubbleStatus : undefined}
              />
              {showForwardButton ? (
                <Pressable
                  testID={subTestID(testID, 'forward')}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isAlbum
                      ? 'Forward these'
                      : `Forward this ${message.MSG_TYPE === MSG_TYPE.VIDEO ? 'video' : 'photo'}`
                  }
                  hitSlop={8}
                  onPress={() =>
                    navigation.navigate('ForwardMessage', {
                      messages: isAlbum ? albumItems : [message],
                    })
                  }
                  style={({ pressed }) => [
                    styles.forwardButton,
                    pressed && styles.forwardButtonPressed,
                  ]}
                >
                  <Forward size={18} color={styles.forwardIcon.color} />
                </Pressable>
              ) : null}
            </View>
          )}
          {showMediaSpinner ? (
            <View
              testID={subTestID(testID, 'media-spinner')}
              style={styles.uploadSpinnerWrap}
              pointerEvents="none"
            >
              <View style={styles.uploadSpinnerBadge}>
                <ActivityIndicator color="#FFFFFF" />
              </View>
            </View>
          ) : null}
          {showMediaDownload ? (
            <View
              testID={subTestID(testID, 'media-download')}
              style={styles.uploadSpinnerWrap}
              pointerEvents="none"
            >
              <View style={styles.uploadSpinnerBadge}>
                <Download size={22} color="#FFFFFF" strokeWidth={2} />
              </View>
            </View>
          ) : null}
          {/* Inside the aligned column (not after it) so the pills follow the
              bubble: right edge for outgoing, left edge for incoming, and
              past the jewel icon when one is showing. */}
          {reactions.length > 0 ? (
            <View testID={subTestID(testID, 'reactions')} style={styles.reactionsRow}>
              {reactions.map((r, i) => (
                <ReactionPill
                  key={r.emoji}
                  testID={subTestID(testID, 'reaction', i)}
                  emoji={r.emoji}
                  count={r.count}
                  active={r === ownReaction}
                  // Ours: remove it. Someone else's: react the same (it
                  // replaces ours, one per person).
                  // An album's pills add up all its items: react per item from the viewer.
                  onPress={
                    canReact && !isAlbum
                      ? () =>
                          void chatService.setMessageReaction(
                            message,
                            r === ownReaction ? null : r.emoji,
                          )
                      : undefined
                  }
                />
              ))}
            </View>
          ) : null}
        </View>
      </View>
      {status === 'failed' ? (
        <FailedCaption
          testID={subTestID(testID, 'failed')}
          onRetry={() => {
            for (const m of isAlbum ? albumItems : [message]) {
              if (deriveMessageStatus(m) === 'failed') void chatService.retryFailedMessage(m);
            }
          }}
        />
      ) : null}
      {/* While selecting, one pressable over the whole row takes every
          touch, so a tap toggles the row whatever part of the bubble it
          lands on (voice play button, "Show more", the jewel) and nothing
          underneath reacts. */}
      {selectionMode ? (
        <Pressable
          testID={subTestID(testID, 'select-toggle')}
          style={StyleSheet.absoluteFill}
          onPress={() => onToggleSelected(message)}
          onLongPress={() => onToggleSelected(message)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
        />
      ) : null}
    </View>
  );
}

function FailedCaption({ onRetry, testID }: { onRetry: () => void; testID?: string }) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable testID={testID} onPress={onRetry} hitSlop={8}>
      <Text style={styles.failedCaption}>Failed to send · tap to retry</Text>
    </Pressable>
  );
}

const JEWEL_PICK_ANIMATION_MS = 200;

/**
 * Tapping shrinks + fades the icon out, then tells the parent to stop
 * rendering it — see MessageBubbleRow's jewelVisible state for why the
 * removal is driven by this animation finishing, not by IS_JEWEL_PICKED.
 * A tap while `canPick` is false is a no-op beyond surfacing the
 * jewelbox-full toast: no animation, nothing picked.
 */
function JewelPickIcon({
  icon,
  canPick,
  onPick,
  onCapped,
  onAnimationEnd,
  testID,
}: {
  testID?: string;
  icon: SVGIconName;
  canPick: boolean;
  onPick: () => void;
  onCapped: () => void;
  onAnimationEnd: () => void;
}) {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  const handlePress = () => {
    if (!canPick) {
      onCapped();
      return;
    }
    onPick();
    // Reanimated's documented API: mutating `.value` outside the render
    // body is how a JS-thread event handler drives a shared value — not a
    // real render-purity violation, same pattern ChatInputBar
    // (@nocturnalflow/design-system) uses for its keyboard lift (there the
    // mutation sits inside a Keyboard listener instead of a Pressable
    // handler, which the linter doesn't flag, but it's the identical
    // Reanimated contract).
    // eslint-disable-next-line react-hooks/immutability
    scale.value = withTiming(0, { duration: JEWEL_PICK_ANIMATION_MS });
    // eslint-disable-next-line react-hooks/immutability
    opacity.value = withTiming(0, { duration: JEWEL_PICK_ANIMATION_MS }, (finished) => {
      if (finished) runOnJS(onAnimationEnd)();
    });
  };

  return (
    <Pressable testID={testID} onPress={handlePress} hitSlop={8}>
      <Animated.View style={animatedStyle}>
        <SVGImageIcon icon={icon} size={24} />
      </Animated.View>
    </Pressable>
  );
}

function formatTime(epochMs: number | null): string {
  if (!epochMs) return '';
  return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    // Floats over the message list rather than sitting in-flow (was between
    // the list and ChatInputBar) so showing/dismissing it never shifts
    // ChatInputBar or the list's scroll position.
    toastWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 10,
      paddingHorizontal: spacing.gutterChat,
      paddingTop: spacing.sm,
    },
    list: { flex: 1, paddingHorizontal: spacing.gutterChat },
    // Inverted list: paddingTop here renders as the gap at the visual
    // *bottom* (between the newest bubble and ChatInputBar), not the top.
    listContent: { paddingTop: spacing.sm },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
    emptyText: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    dividerRow: { paddingVertical: spacing.sm },
    jewelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    stickerRow: { marginVertical: spacing.sm },
    jewelColumn: { flex: 1 },
    reactionsRow: {
      flexDirection: 'row',
      gap: spacing.xs,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    failedCaption: {
      ...typography.labelSm,
      color: colors.error,
      alignSelf: 'flex-end',
      marginBottom: spacing.sm,
    },
    // Full row width, so MessageBubble's 75% cap is measured against the
    // row. Sized to its content instead, a long text bubble ran the full width.
    bubbleSlot: { alignSelf: 'stretch' },
    mediaWithForward: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    mediaWithForwardOutgoing: { flexDirection: 'row-reverse' },
    forwardButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceContainerHigh,
    },
    forwardButtonPressed: { opacity: 0.6 },
    forwardIcon: { color: colors.onSurfaceVariant },
    forwardedLabel: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      fontStyle: 'italic',
      marginBottom: spacing.xs,
    },
    // Selection: the row spans the list's side gutter so the tint reaches the
    // screen edges, and leaves room on the left for the check indicator.
    selectableRow: {
      marginHorizontal: -spacing.gutterChat,
      paddingRight: spacing.gutterChat,
      paddingLeft: spacing.gutterChat + 28,
    },
    selectedRow: { backgroundColor: colors.surfaceContainerHighest },
    selectionIndicator: {
      position: 'absolute',
      left: spacing.gutterChat,
      top: 0,
      bottom: 0,
      justifyContent: 'center',
    },
    selectionCheck: { color: colors.onPrimary, backgroundColor: colors.primary },
    selectionCircle: { color: colors.outline },
    uploadSpinnerWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    uploadSpinnerBadge: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
  });
