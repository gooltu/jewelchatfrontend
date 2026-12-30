import { Check, X } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  fontFamilies,
  radius,
} from '@components/design-system';
import { GiftGlyph } from './GiftGlyph';

/**
 * The gift details page's Reach level row, drawn to the CardDetail mockups:
 * a star tile, "Level N or above", then a check and "You're Lv N" (or a
 * cross, in the error color, while the user is below it). Every gift shows
 * it; a gift open to all levels says "Level 1 or above". testIDs:
 * `gift-detail.level` (+ `.ok` / `.missing`).
 */
export function GiftLevelRow({ level, userLevel }: { level: number; userLevel: number }) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const met = userLevel >= level;
  const statusColor = met ? colors.success : colors.error;
  const StatusIcon = met ? Check : X;
  return (
    <View
      testID="gift-detail.level"
      style={styles.card}
      accessible
      accessibilityLabel={`Reach level ${level} or above. You're level ${userLevel}.`}
    >
      <View style={styles.tile}>
        <GiftGlyph name="star" size={20} color={colors.primary} />
      </View>
      <Text style={styles.text}>{`Level ${level} or above`}</Text>
      <View testID={`gift-detail.level.${met ? 'ok' : 'missing'}`} style={styles.status}>
        <StatusIcon size={16} strokeWidth={2.5} color={statusColor} />
        <Text style={[styles.statusText, { color: statusColor }]}>{`You're Lv ${userLevel}`}</Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
      marginHorizontal: 16,
      marginBottom: 16,
      borderRadius: radius.lg,
      backgroundColor: colors.surfaceContainer,
    },
    tile: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: 'center',
      justifyContent: 'center',
    },
    text: {
      flex: 1,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 15,
      lineHeight: 18,
      color: colors.onSurface,
    },
    status: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    statusText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, lineHeight: 16 },
  });
