import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { Clock, Sparkles } from 'lucide-react-native';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  ButtonPrimary,
  DocumentCard,
  InputField,
  radius,
  spacing,
  typography,
} from '@components/design-system';
import { OutOfAnswersCard } from './OutOfAnswersCard';
import { AiAnswerText, aiAnswerPlainText } from './AiAnswer';
import { useJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import { aiDocumentCardProps } from './AiDocumentContent';
import { isOpenable, serializeDocument } from '../../../utils/aiDocument';
import type { AiContextLine, AiDocument, AiModelChoice } from '@app-types/ai';

/**
 * Jewel AI inside people's chats (canvas screens 9–13): the private ask
 * sheet, the catch-up card, the group ask's "answering on your phone"
 * banner, and the ＠Jewel AI toggle above a group composer. Only the asker
 * sees anything here except the finished group answer.
 */

type SheetState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'done'; text: string; model: string; document?: AiDocument | null }
  | { phase: 'failed'; failure: aiService.AiFailure; choice: AiModelChoice };

/** The streamed text while a sheet's answer is coming in. */
function useSheetText(): string {
  const { active } = useJewelAi();
  return active?.target.kind === 'sheet' ? active.text : '';
}

/** The document a sheet's answer is becoming, while it streams. */
function useSheetDocument(): AiDocument | null {
  const { active } = useJewelAi();
  return active?.target.kind === 'sheet' ? active.document : null;
}

function ResultLines({
  text,
  asChoices,
  onCopied,
  testID,
}: {
  text: string;
  asChoices: boolean;
  onCopied: () => void;
  testID: string;
}) {
  const styles = useStyles(makeStyles);
  if (!asChoices) {
    return <AiAnswerText testID={subTestID(testID, 'text')} text={text} />;
  }
  const lines = aiAnswerPlainText(text)
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5);
  return (
    <View style={styles.choices}>
      <Text style={styles.label}>TAP ONE TO COPY IT</Text>
      {lines.map((line, i) => (
        <ButtonGhost
          key={i}
          testID={subTestID(testID, `choice.${i}`)}
          label={line}
          onPress={() => {
            void Clipboard.setStringAsync(line);
            onCopied();
          }}
        />
      ))}
    </View>
  );
}

/**
 * Ask Jewel AI privately about one message (screen 10): Translate, Explain,
 * Suggest replies, or your own question. Nothing reaches the chat: a result
 * is copied and pasted into a reply by the user. Closing it stops an answer
 * still coming in.
 */
export function PrivateAskSheet({
  quoted,
  context,
  onClose,
  onWinMore,
  onOpenDocument,
  testID = 'ai-private-ask',
}: {
  /** Null hides the sheet. */
  quoted: AiContextLine | null;
  context?: AiContextLine[];
  onClose: () => void;
  onWinMore: () => void;
  /** Opens a document the answer became (AiDocument JSON). */
  onOpenDocument?: (document: string) => void;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { wallet, models, active } = useJewelAi();
  const live = useSheetText();
  const liveDocument = useSheetDocument();
  const [state, setState] = useState<SheetState>({ phase: 'idle' });
  const [preset, setPreset] = useState<aiService.PrivateAskPreset | null>(null);
  const [question, setQuestion] = useState('');
  const [copied, setCopied] = useState(false);
  const [forText, setForText] = useState<string | null>(null);
  if (quoted && quoted.text !== forText) {
    setForText(quoted.text);
    setState({ phase: 'idle' });
    setPreset(null);
    setQuestion('');
    setCopied(false);
  }
  if (!quoted) return null;

  const busyElsewhere = !!active && active.target.kind !== 'sheet';
  const ask = async (p: aiService.PrivateAskPreset | null, choice: AiModelChoice = 'auto') => {
    const q = p ? aiService.presetQuestion(p) : question.trim();
    if (!q) return;
    setPreset(p);
    setCopied(false);
    setState({ phase: 'running' });
    const result = await aiService.askAboutMessage({ quoted, question: q, context, model: choice });
    if (result.ok) setState({ phase: 'done', text: result.text, model: result.model, document: result.document });
    else if (result.cancelled) setState({ phase: 'idle' });
    else setState({ phase: 'failed', failure: result.failure, choice });
  };
  const close = () => {
    if (state.phase === 'running') aiService.cancelActiveAnswer();
    onClose();
  };

  const cost = aiService.costLabel(aiService.modelForChoice(wallet, 'auto'));
  const chips: { key: aiService.PrivateAskPreset; label: string }[] = [
    { key: 'translate', label: 'Translate' },
    { key: 'explain', label: 'Explain' },
    { key: 'reply', label: 'Suggest replies' },
  ];

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <Pressable testID={subTestID(testID, 'backdrop')} style={styles.backdrop} onPress={close} />
      <View testID={testID} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.handle} />
        <View style={styles.titleRow}>
          <Sparkles size={18} color={colors.primary} />
          <Text style={styles.title}>Ask Jewel AI</Text>
          <Text style={styles.onlyYou}>Only you see this</Text>
        </View>
        <View style={styles.quote}>
          <Text style={styles.quoteSender}>{quoted.sender}</Text>
          <Text style={styles.quoteText} numberOfLines={3}>
            {quoted.text}
          </Text>
        </View>
        <View style={styles.chips}>
          {chips.map((c) => {
            const Chip = preset === c.key ? ButtonPrimary : ButtonGhost;
            return (
              <Chip
                key={c.key}
                testID={subTestID(testID, c.key)}
                label={c.label}
                disabled={state.phase === 'running' || busyElsewhere}
                onPress={() => void ask(c.key)}
              />
            );
          })}
        </View>
        <View style={styles.askRow}>
          <View style={styles.inputSlot}>
            <InputField
              testID={subTestID(testID, 'question')}
              value={question}
              onChangeText={setQuestion}
              placeholder="Or ask your own question"
              maxLength={2000}
            />
          </View>
          <ButtonGhost
            testID={subTestID(testID, 'ask')}
            label="Ask"
            disabled={!question.trim() || state.phase === 'running' || busyElsewhere}
            onPress={() => void ask(null)}
          />
        </View>
        <Text style={styles.cost}>{busyElsewhere ? 'Another answer is being made…' : `Each ${cost.replace('uses', 'use')}`}</Text>

        <ScrollView style={styles.result} contentContainerStyle={styles.resultContent}>
          {state.phase === 'running' ? (
            <>
              {live ? (
                <ResultLines text={live} asChoices={false} onCopied={() => setCopied(true)} testID={subTestID(testID, 'result') ?? ''} />
              ) : (
                <ActivityIndicator testID={subTestID(testID, 'running')} color={colors.primary} />
              )}
              {liveDocument ? (
                <DocumentCard testID={subTestID(testID, 'document')} {...aiDocumentCardProps(liveDocument, { showCost: true })} />
              ) : null}
            </>
          ) : state.phase === 'done' && state.document ? (
            <>
              {state.text.trim() ? <AiAnswerText testID={subTestID(testID, 'result')} text={state.text} /> : null}
              <DocumentCard
                testID={subTestID(testID, 'document')}
                {...aiDocumentCardProps(state.document, {
                  showCost: true,
                  onOpen:
                    onOpenDocument && isOpenable(state.document)
                      ? () => {
                          const json = serializeDocument(state.document!);
                          onClose();
                          onOpenDocument(json);
                        }
                      : undefined,
                })}
              />
              {state.document.status !== 'failed' ? (
                <Text style={styles.cost}>Saved in your Jewel AI chats.</Text>
              ) : null}
            </>
          ) : state.phase === 'done' ? (
            <>
              <ResultLines
                text={state.text}
                asChoices={preset === 'reply'}
                onCopied={() => setCopied(true)}
                testID={subTestID(testID, 'result') ?? ''}
              />
              <Text style={styles.model}>{aiService.modelName(state.model, models)}</Text>
              {preset !== 'reply' ? (
                <ButtonGhost
                  testID={subTestID(testID, 'copy')}
                  label={copied ? 'Copied' : 'Copy'}
                  onPress={() => {
                    void Clipboard.setStringAsync(aiAnswerPlainText(state.text));
                    setCopied(true);
                  }}
                />
              ) : copied ? (
                <Text style={styles.cost}>Copied. Paste it in your reply.</Text>
              ) : null}
            </>
          ) : state.phase === 'failed' ? (
            state.failure.kind === 'no_balance' ? (
              <OutOfAnswersCard
                testID={subTestID(testID, 'out-of-answers')}
                failedChoice={state.choice}
                wallet={wallet}
                models={models}
                smartModels={state.failure.smartModels}
                variant="sheet"
                onAnswerWith={(c) => void ask(preset, c)}
                onWinMore={onWinMore}
              />
            ) : (
              <Text testID={subTestID(testID, 'error')} style={styles.error}>
                {aiService.describeAiFailure(state.failure)}
              </Text>
            )
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

/**
 * Catch up on a busy group (screen 11): offered when the group opens with
 * many unread messages. Only the asker sees the summary.
 */
export function CatchUpCard({
  chatRoomJid,
  unreadCount,
  onDismiss,
  onWinMore,
  testID = 'chat-detail.catch-up',
}: {
  chatRoomJid: string;
  unreadCount: number;
  onDismiss: () => void;
  onWinMore: () => void;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const { wallet, models, active } = useJewelAi();
  const live = useSheetText();
  const [state, setState] = useState<SheetState>({ phase: 'idle' });
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const run = async (choice: AiModelChoice = 'auto') => {
    setState({ phase: 'running' });
    const lines = await aiService.catchUpLines(chatRoomJid, unreadCount);
    const result = await aiService.catchUp({ messages: lines, model: choice });
    if (!mounted.current) return;
    if (result.ok) setState({ phase: 'done', text: result.text, model: result.model });
    else if (result.cancelled) setState({ phase: 'idle' });
    else setState({ phase: 'failed', failure: result.failure, choice });
  };
  const dismiss = () => {
    if (state.phase === 'running') aiService.cancelActiveAnswer();
    onDismiss();
  };

  return (
    <View testID={testID} style={styles.card}>
      <View style={styles.titleRow}>
        <Sparkles size={16} color={colors.primary} />
        <Text style={styles.cardTitle}>{`${unreadCount} new messages`}</Text>
        <Text style={styles.onlyYou}>Only you</Text>
      </View>
      {state.phase === 'idle' ? (
        <ButtonPrimary
          testID={subTestID(testID, 'run')}
          label={`Catch me up · ${aiService.costLabel(aiService.modelForChoice(wallet, 'auto'))}`}
          disabled={!!active}
          onPress={() => void run()}
        />
      ) : state.phase === 'running' ? (
        live ? <AiAnswerText text={live} selectable={false} /> : <ActivityIndicator color={colors.primary} />
      ) : state.phase === 'done' ? (
        <>
          <AiAnswerText testID={subTestID(testID, 'summary')} text={state.text} />
          <Text style={styles.model}>{aiService.modelName(state.model, models)}</Text>
        </>
      ) : state.failure.kind === 'no_balance' ? (
        <OutOfAnswersCard
          testID={subTestID(testID, 'out-of-answers')}
          failedChoice={state.choice}
          wallet={wallet}
          models={models}
          smartModels={state.failure.smartModels}
          variant="sheet"
          onAnswerWith={(c) => void run(c)}
          onWinMore={onWinMore}
        />
      ) : (
        <Text testID={subTestID(testID, 'error')} style={styles.error}>
          {aiService.describeAiFailure(state.failure)}
        </Text>
      )}
      <ButtonGhost testID={subTestID(testID, 'dismiss')} label="Dismiss" onPress={dismiss} />
    </View>
  );
}

/**
 * An ＠Jewel AI ask in a 1:1 or group chat while its answer is made on this
 * phone (screen 12): the question isn't sent yet, 1 answer is held, and
 * Cancel sends nothing. `sentTo` is "the group" or the other person's name.
 */
export function ChatAskBanner({
  chatRoomJid,
  sentTo,
  testID = 'chat-detail.ai-ask',
}: {
  chatRoomJid: string;
  sentTo: string;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const { active, models } = useJewelAi();
  if (active?.target.kind !== 'chat' || active.target.roomJid !== chatRoomJid) return null;
  const held = active.phase === 'holding' ? 'Holding 1 answer…' : `1 ${aiService.modelName(active.model, models)} answer held`;
  return (
    <View testID={testID} style={styles.card}>
      <View style={styles.pendingQuestion}>
        <Text style={styles.resultText}>{active.target.question}</Text>
        <View style={styles.titleRow}>
          <Clock size={14} color={colors.onSurfaceVariant} />
          <Text style={styles.cost}>Not sent yet. Waiting for the answer</Text>
        </View>
      </View>
      <Text style={styles.cardTitle}>
        {active.phase === 'sending' ? `Sending to ${sentTo}…` : 'Jewel AI is answering on your phone'}
      </Text>
      <Text style={styles.cost}>
        {`Your question and the answer go to ${sentTo} together when it's done. Keep JewelChat open.`}
      </Text>
      <View style={styles.bannerFoot}>
        <Text testID={subTestID(testID, 'held')} style={styles.held}>
          {held}
        </Text>
        {active.phase !== 'sending' ? (
          <ButtonGhost testID={subTestID(testID, 'cancel')} label="Cancel" onPress={aiService.cancelActiveAnswer} />
        ) : null}
      </View>
    </View>
  );
}

/**
 * "＠ Jewel AI" above a 1:1 or group composer: on, the next message asks
 * Jewel AI. `audience` says who reads the answer.
 */
export function JewelAiMentionToggle({
  on,
  onToggle,
  disabled,
  costText,
  audience = 'Everyone sees the answer',
  testID = 'chat-detail.ai-mention',
}: {
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  costText: string;
  audience?: string;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  // On is the filled button, off the outlined one: the design system's pair.
  const Toggle = on ? ButtonPrimary : ButtonGhost;
  return (
    <View style={styles.mentionRow}>
      <Toggle
        testID={subTestID(testID, on ? 'on' : 'off')}
        label={aiService.JEWEL_AI_MENTION}
        disabled={disabled}
        onPress={onToggle}
      />
      {on ? <Text style={styles.cost}>{`${audience} · ${costText}`}</Text> : null}
    </View>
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
      maxHeight: '85%',
      gap: spacing.sm,
    },
    handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.outline, marginVertical: spacing.sm },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    title: { ...typography.headlineMd, color: colors.onSurface, flex: 1 },
    onlyYou: { ...typography.labelSm, color: colors.onSurfaceVariant },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.primaryContainer, paddingLeft: spacing.sm },
    quoteSender: { ...typography.labelSm, color: colors.primary },
    quoteText: { ...typography.bodyMd, color: colors.onSurface },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    askRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    inputSlot: { flex: 1 },
    cost: { ...typography.labelSm, color: colors.onSurfaceVariant, flexShrink: 1 },
    result: { flexGrow: 0 },
    resultContent: { gap: spacing.sm, paddingVertical: spacing.sm },
    resultText: { ...typography.bodyLg, color: colors.onSurface },
    label: { ...typography.labelSm, color: colors.onSurfaceVariant },
    choices: { gap: spacing.sm },
    model: { ...typography.labelSm, color: colors.onSurfaceVariant },
    error: { ...typography.bodyMd, color: colors.error },
    card: {
      marginHorizontal: spacing.md,
      marginVertical: spacing.sm,
      padding: spacing.md,
      gap: spacing.sm,
      borderRadius: radius.lg,
      backgroundColor: colors.surfaceContainerHigh,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    cardTitle: { ...typography.labelLg, color: colors.onSurface, flex: 1 },
    pendingQuestion: { gap: spacing.xs, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceContainer },
    bannerFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    held: { ...typography.labelLg, color: colors.primary },
    mentionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  });
