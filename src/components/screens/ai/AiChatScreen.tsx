import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Alert, Keyboard, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Circle, CircleCheck, MoreVertical, SlidersHorizontal, Wallet } from 'lucide-react-native';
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
import { MessageSelectionBar } from '@components/shared/MessageSelectionBar';
import { ModelPickerSheet } from '@components/shared/ai/ModelPickerSheet';
import { OutOfAnswersCard } from '@components/shared/ai/OutOfAnswersCard';
import { aiAnswerContent, aiAnswerPlainText } from '@components/shared/ai/AiAnswer';
import { aiDocumentContent } from '@components/shared/ai/AiDocumentContent';
import * as aiDocumentService from '@services/aiDocumentService';
import { documentMessageText, parseDocument, serializeDocument, sharedDocument } from '../../../utils/aiDocument';
import { RenameDialog, ThreadActionsSheet } from './AiThreadsScreen';
import { useAiThread, useJewelAi, useLoadJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import * as gameService from '@services/gameService';
import { tierTag } from '../../../utils/aiFormat';
import { forwardedToastTitle } from '../../../utils/messageSelection';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';
import type { AiDocument, AiMessage, AiModelChoice, AiThread } from '@app-types/ai';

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
  const [done, setDone] = useState<string | null>(null);
  const { forwardedCount, forwardedAt } = route.params ?? {};
  const [shownForwardAt, setShownForwardAt] = useState(forwardedAt);
  if (forwardedAt !== shownForwardAt) {
    // Back from ForwardMessageScreen: "Forwarded to N chats" (as ChatDetailScreen).
    setShownForwardAt(forwardedAt);
    if (forwardedAt && forwardedCount) setDone(forwardedToastTitle(forwardedCount));
  }

  // Selection mode, as in ChatDetailScreen: a long-press on a question or a
  // finished answer selects it, taps add or remove more, and
  // MessageSelectionBar stands in for the header with Copy, Forward, Share.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(() => new Set());
  // In chat order (oldest first), from the loaded rows, so a message that
  // goes away drops out and the mode ends when none are left.
  const selectedMessages = useMemo(
    () => (selectedIds.size > 0 ? messages.filter((m) => selectedIds.has(m._ID) && isSelectable(m)) : []),
    [messages, selectedIds],
  );
  const selecting = selectedMessages.length > 0;
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const toggleSelected = useCallback((m: AiMessage) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(m._ID)) next.delete(m._ID);
      else next.add(m._ID);
      return next;
    });
  }, []);
  useEffect(() => {
    if (selecting) Keyboard.dismiss();
  }, [selecting]);
  // Back while selecting only leaves selection mode.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (!selecting) return;
        event.preventDefault();
        setSelectedIds(new Set());
      }),
    [navigation, selecting],
  );

  const copySelected = async () => {
    await Clipboard.setStringAsync(selectionText(selectedMessages));
    clearSelection();
  };
  const forwardSelected = () => {
    navigation.navigate('ForwardMessage', {
      texts: selectedMessages.map((m) => ({
        text: m.TEXT,
        // An answer keeps its model, so it draws rich where it lands.
        aiModel: m.ROLE === 'assistant' ? (m.MODEL ?? 'auto') : null,
      })),
    });
    clearSelection();
  };
  // The system share sheet: WhatsApp, mail, notes and any other app.
  const shareSelected = () => {
    void Share.share({ message: selectionText(selectedMessages) });
    clearSelection();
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
      // MessageSelectionBar replaces the header while selecting.
      headerShown: !selecting,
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
  }, [navigation, thread, choice, nextModel, left, wallet, models, selecting]);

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

  const documentActions = useMemo(
    () => ({
      open: (doc: AiDocument) => navigation.navigate('AiDocument', { document: serializeDocument(doc) }),
      send: (doc: AiDocument, model: string | null) =>
        navigation.navigate('ForwardMessage', {
          texts: [
            {
              text: documentMessageText(doc),
              aiModel: model ?? 'auto',
              aiDocument: serializeDocument(sharedDocument(doc)),
            },
          ],
        }),
      download: (doc: AiDocument) => {
        aiDocumentService.printDocument(doc).catch((err: unknown) => setNotice(documentErrorText(err)));
      },
      copy: (doc: AiDocument) => {
        aiDocumentService
          .copyDocumentText(doc)
          .then(() => setDone('Document copied'))
          .catch((err: unknown) => setNotice(documentErrorText(err)));
      },
    }),
    [navigation],
  );

  const rows = useMemo(() => [...messages].reverse(), [messages]);
  // ChatInputBar has a fixed "Message" placeholder, so the cost of the next
  // question is said on the line above it, before anything is spent.
  const composerNote = answeringElsewhere
    ? 'Another answer is being made…'
    : `Each question ${aiService.costLabel(nextModel)}`;

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      {selecting ? (
        <MessageSelectionBar
          testID="ai-chat.selection"
          count={selectedMessages.length}
          canCopy
          onCancel={clearSelection}
          onCopy={() => void copySelected()}
          onForward={forwardSelected}
          onShare={shareSelected}
        />
      ) : null}
      <Animated.FlatList
        testID="ai-chat.messages"
        style={[styles.list, listAnimatedStyle]}
        contentContainerStyle={styles.listContent}
        data={rows}
        inverted
        keyExtractor={(m) => String(m._ID)}
        extraData={selectedIds}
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
            liveDocument={
              answeringHere && active?.target.kind === 'thread' && active.target.messageId === item._ID ? active.document : null
            }
            documentActions={documentActions}
            onRetry={(override) => void retry(item, override)}
            onWinMore={openGameTab}
            selectionMode={selecting}
            selected={selectedIds.has(item._ID)}
            onToggleSelected={isSelectable(item) ? () => toggleSelected(item) : undefined}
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
    </SafeAreaView>
  );
}

function AiMessageRow({
  message,
  liveText,
  liveModel,
  liveDocument,
  documentActions,
  onRetry,
  onWinMore,
  selectionMode,
  selected,
  onToggleSelected,
  wallet,
  models,
}: {
  message: AiMessage;
  /** The streamed text while this row is the answer being made. */
  liveText: string | null;
  liveModel: string | null;
  /** The document this answer is becoming, while it streams. */
  liveDocument: AiDocument | null;
  documentActions: {
    open: (doc: AiDocument) => void;
    send: (doc: AiDocument, model: string | null) => void;
    download: (doc: AiDocument) => void;
    copy: (doc: AiDocument) => void;
  };
  onRetry: (override?: AiModelChoice) => void;
  onWinMore: () => void;
  selectionMode: boolean;
  selected: boolean;
  /** Set for a question or a finished answer (isSelectable): its long-press
   * selects it, and while selecting a tap anywhere on the row toggles it. */
  onToggleSelected?: () => void;
  wallet: ReturnType<typeof useJewelAi>['wallet'];
  models: ReturnType<typeof useJewelAi>['models'];
}) {
  const styles = useStyles(makeStyles);
  const testID = `ai-chat.message.${message._ID}`;
  const time = formatTime(message.CREATED_TIME);

  if (message.ROLE === 'user') {
    return (
      <SelectableRow testID={testID} selectionMode={selectionMode} selected={selected} onToggle={onToggleSelected}>
        <MessageBubble
          testID={testID}
          direction="outgoing"
          content={{ kind: 'text', text: message.TEXT }}
          timestamp={time}
          onLongPress={onToggleSelected}
        />
      </SelectableRow>
    );
  }

  const streaming = message.STATUS === 'streaming';
  if (streaming) {
    const text = liveText ?? message.TEXT;
    const writing = liveDocument?.status === 'writing';
    return (
      <View style={styles.row}>
        {liveDocument ? (
          <MessageBubble
            testID={testID}
            direction="incoming"
            content={aiDocumentContent(text, liveDocument, { showCost: true })}
            timestamp={time}
          />
        ) : text ? (
          <MessageBubble testID={testID} direction="incoming" content={aiAnswerContent(text)} timestamp={time} />
        ) : (
          <TypingIndicator testID={subTestID(testID, 'typing')} />
        )}
        <Text style={styles.caption}>
          {liveModel
            ? `${aiService.modelName(liveModel, models)} is ${writing ? 'writing a document' : 'answering'}…`
            : 'Answering…'}
        </Text>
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

  const document = parseDocument(message.DOCUMENT);
  const model = models.find((m) => m.key === message.MODEL);
  const caption =
    message.STATUS === 'cancelled'
      ? 'Stopped'
      : `${aiService.modelName(message.MODEL, models)} · ${message.MODEL_CHOICE === 'auto' ? 'Auto' : tierTag(model)}`;
  return (
    <SelectableRow testID={testID} selectionMode={selectionMode} selected={selected} onToggle={onToggleSelected}>
      {document ? (
        <MessageBubble
          testID={testID}
          direction="incoming"
          content={aiDocumentContent(message.TEXT, document, {
            showCost: true,
            expired: aiDocumentService.isDocumentExpired(document),
            onOpen: () => documentActions.open(document),
            onSendToChat: () => documentActions.send(document, message.MODEL),
            onDownload: () => documentActions.download(document),
            onCopy: () => documentActions.copy(document),
            onRetry: () => onRetry(),
          })}
          timestamp={time}
          onLongPress={onToggleSelected}
        />
      ) : message.TEXT ? (
        <MessageBubble
          testID={testID}
          direction="incoming"
          // Not selectable text: on Android that takes the long-press, which
          // here selects the message (Copy takes the whole answer).
          content={aiAnswerContent(message.TEXT)}
          timestamp={time}
          onLongPress={onToggleSelected}
        />
      ) : null}
      <Text testID={subTestID(testID, 'model')} style={styles.caption}>
        {caption}
      </Text>
    </SelectableRow>
  );
}

/** Words for a document that couldn't be opened, printed or copied. */
function documentErrorText(err: unknown): string {
  return err instanceof aiDocumentService.AiDocumentExpiredError
    ? 'This document is no longer available.'
    : "Couldn't load the document. Check your connection and try again.";
}

/** A question, or an answer that finished or was stopped with some text. */
function isSelectable(m: AiMessage): boolean {
  if (!m.TEXT.trim()) return false;
  return m.ROLE === 'user' || m.STATUS === 'done' || m.STATUS === 'cancelled';
}

/** What Copy and Share take: the selection in chat order, answers as plain
 * text (they're Markdown), a blank line between messages. */
function selectionText(messages: readonly AiMessage[]): string {
  return messages.map((m) => (m.ROLE === 'assistant' ? aiAnswerPlainText(m.TEXT) : m.TEXT)).join('\n\n');
}

/**
 * The row's selected look, as ChatDetailScreen's message row draws it:
 * tinted to the screen edges with a check on the left, and one pressable
 * over the whole row while selecting, so a tap anywhere toggles it.
 */
function SelectableRow({
  testID,
  selectionMode,
  selected,
  onToggle,
  children,
}: {
  testID: string;
  selectionMode: boolean;
  selected: boolean;
  onToggle?: () => void;
  children: React.ReactNode;
}) {
  const styles = useStyles(makeStyles);
  const selectable = selectionMode && !!onToggle;
  return (
    <View
      testID={subTestID(testID, 'row')}
      style={[styles.row, selectable && styles.selectableRow, selectable && selected && styles.selectedRow]}
    >
      {selectable ? (
        <View
          testID={subTestID(testID, selected ? 'selected' : 'unselected')}
          collapsable={false}
          style={styles.selectionIndicator}
          pointerEvents="none"
        >
          {selected ? (
            <CircleCheck size={20} color={styles.selectionCheck.color} fill={styles.selectionCheck.backgroundColor} />
          ) : (
            <Circle size={20} color={styles.selectionCircle.color} />
          )}
        </View>
      ) : null}
      {children}
      {selectable ? (
        <Pressable
          testID={subTestID(testID, 'select-toggle')}
          style={StyleSheet.absoluteFill}
          onPress={onToggle}
          onLongPress={onToggle}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    list: { flex: 1 },
    listContent: { paddingHorizontal: spacing.gutterChat, paddingVertical: spacing.sm, flexGrow: 1 },
    row: { marginVertical: spacing.xs, alignSelf: 'stretch' },
    // Same selected look as ChatDetailScreen's rows.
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
