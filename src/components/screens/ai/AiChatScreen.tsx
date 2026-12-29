import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { Alert, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Copy, Forward, MoreVertical, Share2, SlidersHorizontal, Wallet } from 'lucide-react-native';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  ChatInputBar,
  MessageBubble,
  Toast,
  TypingIndicator,
  spacing,
  typography,
} from '@components/design-system';
import { AiActionSheet } from '@components/shared/ai/AiActionSheet';
import { ModelPickerSheet } from '@components/shared/ai/ModelPickerSheet';
import { OutOfAnswersCard } from '@components/shared/ai/OutOfAnswersCard';
import { aiAnswerContent } from '@components/shared/ai/AiAnswer';
import { RenameDialog, ThreadActionsSheet } from './AiThreadsScreen';
import { useAiThread, useJewelAi, useLoadJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import * as gameService from '@services/gameService';
import { tierTag } from '../../../utils/aiFormat';
import { forwardedToastTitle } from '../../../utils/messageSelection';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';
import type { AiMessage, AiModelChoice, AiThread } from '@app-types/ai';

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * A Jewel AI thread (canvas screens 2, 8b, 16). The thread is created by the
 * first question, so "New chat" leaves nothing behind if nothing is asked.
 * The header's model button opens "Answer with"; the pick sticks for this
 * chat. Answers stream in, name their model, and can be stopped.
 */
export function AiChatScreen({ route, navigation }: RootScreenProps<'AiChat'>) {
  const styles = useStyles(makeStyles);
  const [threadId, setThreadId] = useState<number | null>(route.params?.threadId ?? null);
  const { thread, messages } = useAiThread(threadId);
  const { wallet, models, active } = useJewelAi();
  useLoadJewelAi({ withWallet: true });
  // Same keyboard handling as ChatDetailScreen: ChatInputBar writes its
  // keyboard lift here and the list shrinks by exactly that amount.
  const keyboardOffset = useSharedValue(0);
  const listAnimatedStyle = useAnimatedStyle(() => ({ marginBottom: keyboardOffset.value }));
  // The cost line sits on top of the bar, so it rises with it.
  const noteAnimatedStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -keyboardOffset.value }] }));
  const [newChatChoice, setNewChatChoice] = useState<AiModelChoice>('auto');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [renaming, setRenaming] = useState<AiThread | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Long-press on a question or a finished answer: Copy, Forward, Share.
  const [actionsFor, setActionsFor] = useState<AiMessage | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { forwardedCount, forwardedAt } = route.params ?? {};
  const [shownForwardAt, setShownForwardAt] = useState(forwardedAt);
  if (forwardedAt !== shownForwardAt) {
    // Back from ForwardMessageScreen: "Forwarded to N chats" (as ChatDetailScreen).
    setShownForwardAt(forwardedAt);
    if (forwardedAt && forwardedCount) setDone(forwardedToastTitle(forwardedCount));
  }

  const copyMessage = async (m: AiMessage) => {
    setActionsFor(null);
    await Clipboard.setStringAsync(m.TEXT);
    setDone('Copied');
  };
  const forwardMessage = (m: AiMessage) => {
    setActionsFor(null);
    navigation.navigate('ForwardMessage', { text: m.TEXT });
  };
  // The system share sheet: WhatsApp, mail, notes and any other app.
  const shareMessage = (m: AiMessage) => {
    setActionsFor(null);
    void Share.share({ message: m.TEXT });
  };

  const choice: AiModelChoice = thread?.MODEL_CHOICE ?? newChatChoice;
  const nextModel = aiService.modelForChoice(wallet, choice);
  const left = choice === 'auto' ? aiService.autoUnits(wallet, models) : aiService.unitsFor(wallet, choice);
  const answeringHere = active?.target.kind === 'thread' && active.target.threadId === threadId;
  const answeringElsewhere = !!active && !answeringHere;

  const openGameTab = useCallback(() => {
    setPickerOpen(false);
    gameService.showAiGifts();
    navigation.navigate('App', { screen: 'GameTab' });
  }, [navigation]);

  useLayoutEffect(() => {
    const subtitle =
      choice === 'auto'
        ? `Auto${nextModel ? ` · ${aiService.modelName(nextModel, models)}` : ''} · ${left} left`
        : `${aiService.modelName(choice, models)} · ${left} left`;
    const options: AppStackOptions = {
      title: thread?.TITLE ?? 'New chat',
      headerProps: {
        subtitle: wallet ? subtitle : aiService.JEWEL_AI_NAME,
        onIdentityPress: thread ? () => setActionsOpen(true) : undefined,
        actions: [
          { key: 'model', label: `Answer with ${aiService.modelName(choice, models)}`, icon: SlidersHorizontal, onPress: () => setPickerOpen(true) },
          { key: 'wallet', label: 'Wallet', icon: Wallet, onPress: () => navigation.navigate('AiWallet') },
          ...(thread ? [{ key: 'more', label: 'Chat options', icon: MoreVertical, onPress: () => setActionsOpen(true) }] : []),
        ],
      },
    };
    navigation.setOptions(options);
  }, [navigation, thread, choice, nextModel, left, wallet, models]);

  const pick = (next: AiModelChoice) => {
    setPickerOpen(false);
    if (thread) void aiService.setThreadModelChoice(thread._ID, next);
    else setNewChatChoice(next);
  };

  const ensureThread = async (): Promise<number> => {
    if (threadId !== null) return threadId;
    const created = await aiService.createThread(newChatChoice);
    setThreadId(created._ID);
    navigation.setParams({ threadId: created._ID });
    return created._ID;
  };

  const showFailure = (result: aiService.AiAskResult) => {
    const failure = aiService.failureOf(result);
    // A failure stored on the answer row shows inline; only a refusal
    // before the row existed (another answer running) needs a notice.
    if (failure?.kind === 'in_flight') setNotice(aiService.describeAiFailure(failure));
  };

  const send = async (typed: string) => {
    const q = typed.trim();
    if (!q) return;
    const id = await ensureThread();
    showFailure(await aiService.askInThread(id, q));
  };

  const retry = async (message: AiMessage, override?: AiModelChoice) => {
    if (threadId === null) return;
    showFailure(await aiService.retryAnswer(threadId, message._ID, override));
  };

  const rows = useMemo(() => [...messages].reverse(), [messages]);
  // ChatInputBar has a fixed "Message" placeholder, so the cost of the next
  // question is said on the line above it, before anything is spent.
  const composerNote = answeringElsewhere
    ? 'Another answer is being made…'
    : `Each question ${aiService.costLabel(nextModel)}`;

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <Animated.FlatList
        testID="ai-chat.messages"
        style={[styles.list, listAnimatedStyle]}
        contentContainerStyle={styles.listContent}
        data={rows}
        inverted
        keyExtractor={(m) => String(m._ID)}
        ListFooterComponent={
          <Text testID="ai-chat.disclaimer" style={styles.disclaimer}>
            AI answers can be wrong. Check important facts.
          </Text>
        }
        ListEmptyComponent={
          <View testID="ai-chat.empty" style={styles.empty}>
            <Text style={styles.emptyTitle}>What can I help with?</Text>
            <Text style={styles.emptyText}>Write a wish, translate a message, explain a bill or plan a trip.</Text>
          </View>
        }
        renderItem={({ item }) => (
          <AiMessageRow
            message={item}
            liveText={answeringHere && active?.target.kind === 'thread' && active.target.messageId === item._ID ? active.text : null}
            liveModel={answeringHere ? (active?.model ?? null) : null}
            onRetry={(override) => void retry(item, override)}
            onWinMore={openGameTab}
            onLongPress={() => setActionsFor(item)}
            wallet={wallet}
            models={models}
          />
        )}
      />

      {notice ? (
        <View style={styles.toastWrap}>
          <Toast testID="ai-chat.notice" variant="warning" title={notice} onDismiss={() => setNotice(null)} />
        </View>
      ) : null}
      {done ? (
        <View style={styles.toastWrap}>
          <Toast testID="ai-chat.toast.done" variant="success" title={done} onDismiss={() => setDone(null)} />
        </View>
      ) : null}

      <Animated.View style={[styles.composerNote, noteAnimatedStyle]}>
        <Text testID="ai-chat.cost" style={styles.noteText}>
          {answeringHere ? 'Jewel AI is answering…' : composerNote}
        </Text>
        {answeringHere ? (
          <ButtonGhost testID="ai-chat.stop" label="Stop" onPress={aiService.cancelActiveAnswer} />
        ) : null}
      </Animated.View>
      {/* Text only: an AI chat takes no attachments or voice notes. */}
      <ChatInputBar
        testID="ai-chat.composer"
        keyboardOffset={keyboardOffset}
        showAttach={false}
        showVoiceNote={false}
        onSend={(t) => void send(t)}
      />

      <ModelPickerSheet
        visible={pickerOpen}
        choice={choice}
        models={models}
        wallet={wallet}
        onPick={pick}
        onClose={() => setPickerOpen(false)}
        onOpenWallet={() => {
          setPickerOpen(false);
          navigation.navigate('AiWallet');
        }}
        onWinMore={openGameTab}
      />
      <ThreadActionsSheet
        thread={actionsOpen ? thread : null}
        onClose={() => setActionsOpen(false)}
        onRename={(t) => {
          setActionsOpen(false);
          setRenaming(t);
        }}
        onTogglePin={(t) => {
          setActionsOpen(false);
          void aiService.setThreadPinned(t._ID, t.IS_PINNED !== 1);
        }}
        onDelete={(t) => {
          setActionsOpen(false);
          Alert.alert('Delete this chat?', 'It is removed from this phone. This cannot be undone.', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => {
                void aiService.deleteThread(t._ID);
                navigation.goBack();
              },
            },
          ]);
        }}
      />
      <RenameDialog thread={renaming} onClose={() => setRenaming(null)} />
      <AiActionSheet
        visible={!!actionsFor}
        testID="ai-message-actions"
        title={actionsFor?.ROLE === 'user' ? 'Your question' : 'Jewel AI answer'}
        onClose={() => setActionsFor(null)}
        items={
          actionsFor
            ? [
                { key: 'copy', label: 'Copy', Icon: Copy, onPress: () => void copyMessage(actionsFor) },
                { key: 'forward', label: 'Forward to a chat', Icon: Forward, onPress: () => forwardMessage(actionsFor) },
                { key: 'share', label: 'Share to another app', Icon: Share2, onPress: () => shareMessage(actionsFor) },
              ]
            : []
        }
      />
    </SafeAreaView>
  );
}

function AiMessageRow({
  message,
  liveText,
  liveModel,
  onRetry,
  onWinMore,
  onLongPress,
  wallet,
  models,
}: {
  message: AiMessage;
  /** The streamed text while this row is the answer being made. */
  liveText: string | null;
  liveModel: string | null;
  onRetry: (override?: AiModelChoice) => void;
  onWinMore: () => void;
  /** Opens Copy/Forward/Share; only a question or a finished answer has it. */
  onLongPress: () => void;
  wallet: ReturnType<typeof useJewelAi>['wallet'];
  models: ReturnType<typeof useJewelAi>['models'];
}) {
  const styles = useStyles(makeStyles);
  const testID = `ai-chat.message.${message._ID}`;
  const time = formatTime(message.CREATED_TIME);

  if (message.ROLE === 'user') {
    return (
      <View style={styles.row}>
        <MessageBubble
          testID={testID}
          direction="outgoing"
          content={{ kind: 'text', text: message.TEXT }}
          timestamp={time}
          onLongPress={onLongPress}
        />
      </View>
    );
  }

  const streaming = message.STATUS === 'streaming';
  if (streaming) {
    const text = liveText ?? message.TEXT;
    return (
      <View style={styles.row}>
        {text ? (
          <MessageBubble testID={testID} direction="incoming" content={aiAnswerContent(text)} timestamp={time} />
        ) : (
          <TypingIndicator testID={subTestID(testID, 'typing')} />
        )}
        <Text style={styles.caption}>{liveModel ? `${aiService.modelName(liveModel, models)} is answering…` : 'Answering…'}</Text>
      </View>
    );
  }

  if (message.STATUS === 'failed') {
    if (message.ERROR_CODE === 'no_balance') {
      return (
        <View style={styles.row}>
          <OutOfAnswersCard
            testID={subTestID(testID, 'out-of-answers')}
            failedChoice={message.MODEL_CHOICE ?? 'auto'}
            wallet={wallet}
            models={models}
            variant="thread"
            onAnswerWith={(c) => onRetry(c)}
            onWinMore={onWinMore}
          />
        </View>
      );
    }
    return (
      <View testID={subTestID(testID, 'failed')} style={styles.row}>
        <Text style={styles.failedText}>
          {aiService.describeAiFailure(aiService.failureFromCode(message.ERROR_CODE ?? 'error'))}
        </Text>
        <ButtonGhost testID={subTestID(testID, 'retry')} label="Try again" onPress={() => onRetry()} />
      </View>
    );
  }

  const model = models.find((m) => m.key === message.MODEL);
  const caption =
    message.STATUS === 'cancelled'
      ? 'Stopped'
      : `${aiService.modelName(message.MODEL, models)} · ${message.MODEL_CHOICE === 'auto' ? 'Auto' : tierTag(model)}`;
  return (
    <View style={styles.row}>
      {message.TEXT ? (
        <MessageBubble
          testID={testID}
          direction="incoming"
          // Not selectable: on Android selectable text takes the long-press,
          // which here opens Copy/Forward/Share (Copy takes the whole answer).
          content={aiAnswerContent(message.TEXT)}
          timestamp={time}
          onLongPress={onLongPress}
        />
      ) : null}
      <Text testID={subTestID(testID, 'model')} style={styles.caption}>
        {caption}
      </Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    list: { flex: 1 },
    listContent: { paddingHorizontal: spacing.gutterChat, paddingVertical: spacing.sm, flexGrow: 1 },
    row: { marginVertical: spacing.xs, alignSelf: 'stretch' },
    caption: { ...typography.labelSm, color: colors.onSurfaceVariant, marginTop: spacing.xs, marginLeft: spacing.sm },
    failedText: { ...typography.bodyMd, color: colors.error, marginBottom: spacing.xs },
    disclaimer: { ...typography.labelSm, color: colors.onSurfaceVariant, textAlign: 'center', marginVertical: spacing.md },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
    emptyTitle: { ...typography.headlineMd, color: colors.onSurface, textAlign: 'center' },
    emptyText: { ...typography.bodyMd, color: colors.onSurfaceVariant, textAlign: 'center', marginTop: spacing.sm },
    composerNote: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      minHeight: 44,
      paddingHorizontal: spacing.md,
    },
    noteText: { ...typography.labelSm, color: colors.onSurfaceVariant, flexShrink: 1 },
    toastWrap: { position: 'absolute', left: spacing.md, right: spacing.md, top: spacing.md },
  });
