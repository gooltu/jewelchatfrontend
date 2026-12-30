import { StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  ButtonPrimary,
  radius,
  spacing,
  typography,
} from '@components/design-system';
import * as aiService from '@services/aiService';
import type { AiModel, AiModelChoice, AiWallet } from '@app-types/ai';

/**
 * What to offer when an ask failed with `no_balance`: another model that
 * still has answers, or null. A picked model falls back to Auto (Fast); Auto
 * falls back to a Smart model you have, which is only ever used when picked
 * here (never silently).
 */
export function alternativeChoice(
  failedChoice: AiModelChoice,
  wallet: AiWallet | null,
  models: AiModel[],
  smartModels: string[] = [],
): { choice: AiModelChoice; modelKey: string } | null {
  if (failedChoice !== 'auto') {
    const next = aiService.autoNextModel(wallet);
    return next ? { choice: 'auto', modelKey: next } : null;
  }
  const smart = [
    ...smartModels,
    ...models.filter((m) => m.kind === 'chat' && m.tier === 'smart' && m.available).map((m) => m.key),
  ].find((k) => aiService.unitsFor(wallet, k) > 0);
  return smart ? { choice: smart, modelKey: smart } : null;
}

interface OutOfAnswersCardProps {
  /** What was asked with: `auto` or a model key. */
  failedChoice: AiModelChoice;
  wallet: AiWallet | null;
  models: AiModel[];
  smartModels?: string[];
  /** `chat`: an ＠Jewel AI ask in a 1:1 or group chat; nothing was sent, offers Send without AI. */
  variant: 'thread' | 'chat' | 'sheet';
  /** `chat` only: who nothing was sent to ("the group", or the other person's name). */
  sentTo?: string;
  onAnswerWith?: (choice: AiModelChoice) => void;
  onWinMore: () => void;
  onSendWithoutAi?: () => void;
  onDismiss?: () => void;
  /** Root id; `.answer-with`, `.win-more`, `.send-without-ai`, `.dismiss`. */
  testID?: string;
}

/**
 * "Out of answers" (canvas screens 5 and 13). The question is kept; the
 * card offers another model that has answers, or winning more in the game.
 * Never a dead end.
 */
export function OutOfAnswersCard({
  failedChoice,
  wallet,
  models,
  smartModels,
  variant,
  sentTo = 'the chat',
  onAnswerWith,
  onWinMore,
  onSendWithoutAi,
  onDismiss,
  testID = 'ai-out-of-answers',
}: OutOfAnswersCardProps) {
  const styles = useStyles(makeStyles);
  const alt = alternativeChoice(failedChoice, wallet, models, smartModels);
  const failedName = aiService.modelName(failedChoice, models);
  const title =
    variant === 'chat'
      ? 'No AI answers left'
      : failedChoice === 'auto'
        ? 'No Fast answers left'
        : `${failedName} answers used up`;
  const body =
    variant === 'chat'
      ? `Asking Jewel AI here uses 1 answer, and you have none left for ${failedChoice === 'auto' ? 'Fast models' : failedName}. Nothing was sent to ${sentTo}.`
      : variant === 'sheet'
        ? `You have no ${failedChoice === 'auto' ? 'Fast' : failedName} answers left.`
        : `You have no ${failedChoice === 'auto' ? 'Fast' : failedName} answers left. Your question is saved${alt ? ': another model can answer it now, or win more in the game.' : '. Win more answers in the game.'}`;

  return (
    <View testID={testID} style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      <View style={styles.actions}>
        {alt && onAnswerWith ? (
          <ButtonPrimary
            testID={subTestID(testID, 'answer-with')}
            label={`Answer with ${alt.choice === 'auto' ? 'Fast' : aiService.modelName(alt.modelKey, models)} · ${aiService.costLabel(alt.modelKey).replace('uses ', '')}`}
            onPress={() => onAnswerWith(alt.choice)}
          />
        ) : null}
        {variant === 'chat' && onSendWithoutAi ? (
          <ButtonPrimary
            testID={subTestID(testID, 'send-without-ai')}
            label="Send without AI"
            onPress={onSendWithoutAi}
          />
        ) : null}
        <ButtonGhost testID={subTestID(testID, 'win-more')} label="Win more answers" onPress={onWinMore} />
        {onDismiss ? (
          <ButtonGhost testID={subTestID(testID, 'dismiss')} label="Not now" onPress={onDismiss} />
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: spacing.md,
      gap: spacing.sm,
    },
    title: { ...typography.labelLg, color: colors.onSurface },
    body: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    actions: { gap: spacing.sm, marginTop: spacing.xs },
  });
