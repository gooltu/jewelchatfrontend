import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { Reply } from 'lucide-react-native';
import {
  DeliveryStatus,
  iconTokens,
  spacing,
  states,
  subTestID,
  typography,
  useStyles,
  type DeliveryState,
  type ThemeColors,
} from '@components/design-system';

/** Roughly 3.5× body text, as WhatsApp draws a lone emoji. */
const EMOJI_SIZE = 56;
/** Swipe distance that fires a reply (same feel as MessageBubble's). */
const SWIPE_THRESHOLD = 56;
const SWIPE_LIMIT = 72;

interface EmojiStickerBubbleProps {
  /** The message's own id (`chat-detail.message.<SENDER_MSG_ID>`); children
   * match MessageBubble's: `.text`, `.sender`, `.meta`, `.timestamp`, `.status`. */
  testID?: string;
  emoji: string;
  direction: 'incoming' | 'outgoing';
  /** Incoming group messages only. */
  senderName?: string;
  timestamp: string;
  /** Outgoing only. */
  status?: DeliveryState;
  onLongPress?: () => void;
  onSwipeReply?: () => void;
}

/**
 * A text message that is exactly one emoji (`utils/singleEmoji`), drawn large
 * with no bubble, the time and ticks in a small pill underneath, like a
 * sticker. App-side because MessageBubble has no emoji content kind and its
 * `sticker` kind takes an image source; the meta pill and swipe-to-reply
 * mirror MessageBubble's own (its MessageMeta/SwipeToReply aren't exported).
 */
export function EmojiStickerBubble({
  testID,
  emoji,
  direction,
  senderName,
  timestamp,
  status,
  onLongPress,
  onSwipeReply,
}: EmojiStickerBubbleProps) {
  const styles = useStyles(makeStyles);
  const isOutgoing = direction === 'outgoing';
  const sign = isOutgoing ? -1 : 1;
  const drag = useSharedValue(0);
  const armed = useSharedValue(false);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!!onSwipeReply)
        .activeOffsetX(sign * 10)
        .failOffsetY([-15, 15])
        .onUpdate((e) => {
          const next = Math.min(SWIPE_LIMIT, Math.max(0, e.translationX * sign));
          drag.set(next);
          const isArmed = next > SWIPE_THRESHOLD;
          if (isArmed && !armed.get()) {
            scheduleOnRN(Haptics.impactAsync, Haptics.ImpactFeedbackStyle.Light);
          }
          armed.set(isArmed);
        })
        .onEnd(() => {
          if (drag.get() > SWIPE_THRESHOLD && onSwipeReply) scheduleOnRN(onSwipeReply);
          armed.set(false);
          drag.set(withSpring(0, { duration: 300, dampingRatio: 0.8 }));
        }),
    [sign, onSwipeReply, drag, armed],
  );

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drag.get() * sign }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(drag.get(), [0, SWIPE_THRESHOLD], [0, 1], Extrapolation.CLAMP),
  }));

  const align = isOutgoing ? styles.alignEnd : styles.alignStart;

  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.wrap, align]}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.replyIcon,
            isOutgoing ? styles.replyIconRight : styles.replyIconLeft,
            iconStyle,
          ]}
        >
          <Reply
            size={iconTokens.sizeMd}
            strokeWidth={iconTokens.strokeWidth}
            color={styles.replyIconColor.color}
          />
        </Animated.View>
        <Animated.View style={contentStyle}>
          <Pressable
            testID={testID}
            onLongPress={onLongPress}
            accessibilityLabel={senderName ? `${emoji} from ${senderName}` : emoji}
            style={({ pressed }) => [align, pressed && { opacity: states.pressedOpacity }]}
          >
            {senderName ? (
              <Text testID={subTestID(testID, 'sender')} style={styles.sender} numberOfLines={1}>
                {senderName}
              </Text>
            ) : null}
            <Text testID={subTestID(testID, 'text')} style={styles.emoji} allowFontScaling={false}>
              {emoji}
            </Text>
            <View
              testID={subTestID(testID, 'meta')}
              style={[styles.meta, isOutgoing ? styles.metaOutgoing : styles.metaIncoming]}
            >
              <Text
                testID={subTestID(testID, 'timestamp')}
                style={[styles.timestamp, isOutgoing ? styles.onOutgoing : styles.onIncoming]}
              >
                {timestamp}
              </Text>
              {isOutgoing && status ? (
                <View style={status === 'seen' ? undefined : styles.muted}>
                  <DeliveryStatus
                    status={status}
                    tone="onAccent"
                    testID={subTestID(testID, 'status')}
                  />
                </View>
              ) : null}
            </View>
          </Pressable>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { flexDirection: 'row' },
    alignStart: { alignSelf: 'flex-start', alignItems: 'flex-start' },
    alignEnd: { alignSelf: 'flex-end', alignItems: 'flex-end' },
    replyIcon: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
    replyIconLeft: { left: 0 },
    replyIconRight: { right: 0 },
    replyIconColor: { color: colors.onSurfaceVariant },
    sender: { ...typography.labelSm, color: colors.primary, marginBottom: spacing.xs },
    emoji: {
      fontSize: EMOJI_SIZE,
      lineHeight: Math.round(EMOJI_SIZE * 1.25),
      // Android pads Text for ascenders by default, which leaves a gap
      // above the glyph that a normal bubble hides but this layout doesn't.
      includeFontPadding: false,
    },
    meta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: 999,
    },
    // Same fills as MessageBubble's outgoing / incoming bubbles.
    metaOutgoing: { backgroundColor: colors.primaryContainer },
    metaIncoming: { backgroundColor: colors.surfaceContainer },
    timestamp: { ...typography.labelSm },
    onOutgoing: { color: colors.onPrimaryContainer },
    onIncoming: { color: colors.onSurfaceVariant },
    muted: { opacity: 0.7 },
  });
