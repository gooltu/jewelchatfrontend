import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  fontFamilies,
  radius,
  states,
} from '@components/design-system';
import { GiftGlyph } from './GiftGlyph';
import { giftFontFamilies } from './giftFonts';
import { giftCardTestID } from '../testIDs';
import {
  aiAmountParts,
  formatGiftAmount,
  licenseTag,
  rarityLabel,
  stockLabel,
  storyCardProgress,
} from '../../../utils/giftCatalog';
import type {
  AiCreditGift,
  CardRarity,
  CurrencyGift,
  Gift,
  StoryCardArtColors,
  StoryCardGift,
} from '@app-types/gifts';

/**
 * One Game tab gift card (two per row), drawn to the "Game tab" mockups
 * (design canvas GameTab.dc.html / GameTabDigital.dc.html, 390 px wide):
 * - AI model: logo tile + Open source/Closed tag, name, maker, the amount
 *   large with its unit under it.
 * - Story card: a 150 px art panel (set label top left, rarity bottom
 *   right), name, collection progress.
 * - Diamond/coin pack: a 150 px panel with the outline icon and amount, name.
 * No card shows a level, a price or a lock: what a gift needs is only on its
 * details page. A closed AI model differs from an open one only by its tag.
 */
export function GiftCard({
  gift,
  width,
  onPress,
}: {
  gift: Gift;
  width: number;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  const testID = giftCardTestID(gift.id);
  return (
    <Pressable
      testID={testID}
      style={({ pressed }) => [
        styles.card,
        gift.kind === 'ai_credit' ? styles.cardAi : styles.cardPanel,
        { width },
        pressed && { opacity: states.pressedOpacity },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel(gift)}
    >
      {gift.kind === 'ai_credit' ? (
        <AiCreditCardBody gift={gift} testID={testID} styles={styles} />
      ) : gift.kind === 'story_card' ? (
        <StoryCardBody gift={gift} testID={testID} styles={styles} />
      ) : (
        <CurrencyCardBody gift={gift} testID={testID} styles={styles} />
      )}
    </Pressable>
  );
}

function accessibilityLabel(gift: Gift): string {
  if (gift.kind === 'ai_credit')
    return `${gift.reward.name}, ${formatGiftAmount(gift)}, ${licenseTag(gift)}, ${stockLabel(gift)}`;
  if (gift.kind === 'story_card')
    return `${gift.reward.name}, ${rarityLabel(gift.reward.rarity)} card, ${storyCardProgress(gift)}, ${stockLabel(gift)}`;
  return `${formatGiftAmount(gift)}, ${stockLabel(gift)}`;
}

type Styles = ReturnType<typeof makeStyles>;

function AiCreditCardBody({
  gift,
  testID,
  styles,
}: {
  gift: AiCreditGift;
  testID: string;
  styles: Styles;
}) {
  const closed = gift.reward.license === 'closed';
  const { value, unit } = aiAmountParts(gift);
  return (
    <>
      <View style={styles.aiTop}>
        <View style={styles.logoTile}>
          {gift.reward.logoUrl ? (
            <Image source={{ uri: gift.reward.logoUrl }} style={styles.fill} contentFit="contain" />
          ) : (
            <Text style={styles.monogram}>{gift.reward.monogram}</Text>
          )}
        </View>
        <View
          testID={`${testID}.tag`}
          style={[styles.tag, closed ? styles.tagClosed : styles.tagOpen]}
        >
          <Text style={[styles.tagText, closed ? styles.tagTextClosed : styles.tagTextOpen]}>
            {licenseTag(gift)}
          </Text>
        </View>
      </View>
      <View style={styles.nameBlock}>
        <Text style={styles.aiName} numberOfLines={1}>
          {gift.reward.name}
        </Text>
        <Text style={styles.maker} numberOfLines={1}>
          {gift.reward.maker}
        </Text>
      </View>
      <View>
        <Text testID={`${testID}.amount`} style={styles.amountValue}>
          {value}
        </Text>
        <Text testID={`${testID}.unit`} style={styles.amountUnit}>
          {unit}
        </Text>
      </View>
      <StockLine gift={gift} testID={testID} styles={styles} />
    </>
  );
}

function StoryCardBody({
  gift,
  testID,
  styles,
}: {
  gift: StoryCardGift;
  testID: string;
  styles: Styles;
}) {
  const colors = useThemeColors();
  const art = gift.reward.artColors ?? rarityArtColors(colors, gift.reward.rarity);
  const badge = rarityBadgeColors(colors, gift.reward.rarity);
  return (
    <>
      <View
        style={[
          styles.panel,
          styles.storyPanel,
          { backgroundColor: art.background, borderColor: art.border },
        ]}
      >
        {gift.reward.artUrl ? (
          <Image source={{ uri: gift.reward.artUrl }} style={styles.fill} contentFit="cover" />
        ) : (
          <Text
            style={[styles.devanagari, { color: art.ink }]}
            numberOfLines={2}
            adjustsFontSizeToFit
          >
            {gift.reward.nameDevanagari ?? gift.reward.name}
          </Text>
        )}
        <View style={styles.setLabel}>
          <Text testID={`${testID}.set`} style={styles.setLabelText} numberOfLines={1}>
            {gift.reward.setName.toUpperCase()}
          </Text>
        </View>
        <View style={[styles.rarity, { backgroundColor: badge.background }]}>
          <Text testID={`${testID}.rarity`} style={[styles.rarityText, { color: badge.text }]}>
            {rarityLabel(gift.reward.rarity)}
          </Text>
        </View>
      </View>
      <View style={styles.panelText}>
        <Text style={styles.panelName} numberOfLines={1}>
          {gift.reward.name}
        </Text>
        <Text testID={`${testID}.owned`} style={styles.maker} numberOfLines={1}>
          {storyCardProgress(gift)}
        </Text>
        <StockLine gift={gift} testID={testID} styles={styles} />
      </View>
    </>
  );
}

/** The gift's stock, the last line of every card. */
function StockLine({ gift, testID, styles }: { gift: Gift; testID: string; styles: Styles }) {
  const soldOut = !gift.inStock || gift.quantityLeft === 0;
  return (
    <Text
      testID={`${testID}.quantity`}
      style={[styles.stock, soldOut && styles.stockSoldOut]}
      numberOfLines={1}
    >
      {stockLabel(gift)}
    </Text>
  );
}

function CurrencyCardBody({
  gift,
  testID,
  styles,
}: {
  gift: CurrencyGift;
  testID: string;
  styles: Styles;
}) {
  const colors = useThemeColors();
  const diamond = gift.reward.currency === 'diamond';
  const color = diamond ? colors.primary : colors.warning;
  return (
    <>
      <View style={[styles.panel, styles.currencyPanel]}>
        <GiftGlyph name={diamond ? 'diamond' : 'coin'} size={34} color={color} strokeWidth={1.8} />
        <Text style={[styles.currencyAmount, { color }]}>
          {new Intl.NumberFormat('en-IN').format(gift.reward.amount)}
        </Text>
      </View>
      <View style={styles.panelText}>
        <Text style={styles.panelName} numberOfLines={1}>
          {formatGiftAmount(gift)}
        </Text>
        <StockLine gift={gift} testID={testID} styles={styles} />
      </View>
    </>
  );
}

/** A #rrggbb theme token with a two-digit hex alpha ("1f" = 12%). */
function withAlpha(color: string, alpha: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alpha}` : color;
}

/** The stand-in art panel's tint when the server sends no per-card colors. */
function rarityArtColors(colors: ThemeColors, rarity: CardRarity): StoryCardArtColors {
  switch (rarity) {
    case 'legendary':
      return {
        background: withAlpha(colors.onPrimaryContainer, '40'),
        border: colors.onPrimaryContainer,
        ink: colors.primary,
      };
    case 'epic':
      return {
        background: colors.surfaceContainerLow,
        border: colors.secondaryContainer,
        ink: colors.primaryFixed,
      };
    case 'rare':
      return {
        background: colors.surfaceContainerLow,
        border: withAlpha(colors.success, '40'),
        ink: colors.onSurface,
      };
    default:
      return {
        background: colors.surfaceContainerLow,
        border: colors.outlineVariant,
        ink: colors.onSurface,
      };
  }
}

function rarityBadgeColors(
  colors: ThemeColors,
  rarity: CardRarity,
): { background: string; text: string } {
  switch (rarity) {
    case 'legendary':
      return { background: colors.warning, text: colors.onWarning };
    case 'epic':
      return { background: colors.primary, text: colors.onPrimary };
    case 'rare':
      return { background: colors.success, text: colors.onSuccess };
    default:
      return { background: colors.secondaryContainer, text: colors.onSurface };
  }
}

// Sizes are the mockup's CSS px; line heights are the browser's "normal"
// for each font (Inter ≈ 1.21, Plus Jakarta Sans ≈ 1.26), so the cards come
// out the mockup's height (AI 162 px, story 217 px, pack 198 px).
const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surfaceContainer,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHigh,
      borderRadius: radius.lg,
    },
    cardAi: { padding: 12, gap: 10 },
    cardPanel: { paddingTop: 8, paddingHorizontal: 8, paddingBottom: 12, gap: 8 },
    fill: { width: '100%', height: '100%' },

    aiTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    logoTile: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    monogram: {
      fontFamily: fontFamilies.jakartaBold,
      fontSize: 18,
      lineHeight: 23,
      color: colors.primary,
    },
    tag: { paddingVertical: 2, paddingHorizontal: 7, borderRadius: radius.full },
    tagOpen: { backgroundColor: withAlpha(colors.success, '1f') },
    tagClosed: { backgroundColor: withAlpha(colors.primary, '29') },
    tagText: { fontFamily: fontFamilies.interSemiBold, fontSize: 11, lineHeight: 13 },
    tagTextOpen: { color: colors.success },
    tagTextClosed: { color: colors.primary },
    nameBlock: { gap: 2 },
    aiName: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 16,
      lineHeight: 19,
      color: colors.onSurface,
    },
    maker: {
      fontFamily: fontFamilies.interRegular,
      fontSize: 12,
      lineHeight: 15,
      color: colors.outline,
    },
    amountValue: {
      fontFamily: fontFamilies.jakartaBold,
      fontSize: 20,
      lineHeight: 25,
      color: colors.primary,
    },
    amountUnit: {
      fontFamily: fontFamilies.interRegular,
      fontSize: 12,
      lineHeight: 15,
      color: colors.onSurfaceVariant,
    },

    // 150 px inside a 1 px edge, as the mockup's content-box panel.
    panel: {
      height: 150,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    storyPanel: { height: 152, borderWidth: 1 },
    devanagari: {
      fontFamily: giftFontFamilies.devanagari,
      fontSize: 30,
      lineHeight: 40,
      textAlign: 'center',
      paddingHorizontal: 8,
    },
    setLabel: {
      position: 'absolute',
      left: 8,
      top: 8,
      maxWidth: '80%',
      paddingVertical: 2,
      paddingHorizontal: 6,
      borderRadius: radius.full,
      backgroundColor: withAlpha(colors.surfaceContainerLowest, '59'),
    },
    setLabelText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 10,
      lineHeight: 12,
      letterSpacing: 0.4,
      color: colors.onSurface,
    },
    rarity: {
      position: 'absolute',
      right: 8,
      bottom: 8,
      paddingVertical: 2,
      paddingHorizontal: 6,
      borderRadius: radius.full,
    },
    rarityText: { fontFamily: giftFontFamilies.interBold, fontSize: 10, lineHeight: 12 },
    panelText: { gap: 2, paddingHorizontal: 4 },
    panelName: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 15,
      lineHeight: 18,
      color: colors.onSurface,
    },

    currencyPanel: {
      flexDirection: 'row',
      gap: 8,
      backgroundColor: colors.surfaceContainerLow,
    },
    stock: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 12,
      lineHeight: 15,
      color: colors.onSurfaceVariant,
    },
    stockSoldOut: { color: colors.error },

    currencyAmount: { fontFamily: fontFamilies.jakartaBold, fontSize: 26, lineHeight: 33 },
  });
