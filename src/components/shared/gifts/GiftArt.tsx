import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  radius,
  typography,
  SVGImageIcon,
} from '@components/design-system';
import type { CardRarity, Gift } from '@app-types/gifts';

/**
 * The picture for a gift, shared by the Game tab's cards and the details
 * page's hero: an AI model's logo tile (logo or monogram), a story card's art
 * (or, until real art exists, its Devanagari name on a panel tinted by
 * rarity, in the system font), or a diamond/coin icon.
 */
export function GiftArt({ gift, size }: { gift: Gift; size: 'card' | 'hero' }) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const hero = size === 'hero';

  if (gift.kind === 'ai_credit') {
    const tile = hero ? 88 : 56;
    return (
      <View style={styles.center}>
        <View style={[styles.logoTile, { width: tile, height: tile }]}>
          {gift.reward.logoUrl ? (
            <Image source={{ uri: gift.reward.logoUrl }} style={styles.fill} contentFit="contain" />
          ) : (
            <Text style={[styles.monogram, hero && styles.monogramHero]}>
              {gift.reward.monogram}
            </Text>
          )}
        </View>
      </View>
    );
  }

  if (gift.kind === 'story_card') {
    const tint = rarityTint(colors, gift.reward.rarity);
    return (
      <View
        style={[styles.cardArt, hero && styles.cardArtHero, { backgroundColor: tint.background }]}
      >
        {gift.reward.artUrl ? (
          <Image source={{ uri: gift.reward.artUrl }} style={styles.fill} contentFit="cover" />
        ) : (
          <Text
            style={[styles.devanagari, hero && styles.devanagariHero, { color: tint.text }]}
            numberOfLines={3}
            adjustsFontSizeToFit
          >
            {gift.reward.nameDevanagari ?? gift.reward.name}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <SVGImageIcon
        icon={gift.reward.currency === 'diamond' ? 'diamond' : 'coin'}
        size={hero ? 72 : 48}
      />
    </View>
  );
}

export function rarityTint(
  colors: ThemeColors,
  rarity: CardRarity,
): { background: string; text: string } {
  switch (rarity) {
    case 'legendary':
      return { background: colors.warning, text: colors.onWarning };
    case 'epic':
      return { background: colors.primaryContainer, text: colors.onPrimaryContainer };
    case 'rare':
      return { background: colors.secondaryContainer, text: colors.onSecondaryContainer };
    default:
      return { background: colors.surfaceContainerHighest, text: colors.onSurface };
  }
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    center: { alignItems: 'center', justifyContent: 'center', flex: 1 },
    fill: { width: '100%', height: '100%' },
    logoTile: {
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerHighest,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    monogram: { ...typography.headlineMd, color: colors.onSurface },
    monogramHero: { ...typography.headlineLg },
    cardArt: {
      flex: 1,
      borderRadius: radius.DEFAULT,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      padding: 8,
    },
    cardArtHero: { borderRadius: radius.md, padding: 16 },
    devanagari: { ...typography.headlineMd, textAlign: 'center' },
    devanagariHero: { ...typography.headlineLg },
  });
