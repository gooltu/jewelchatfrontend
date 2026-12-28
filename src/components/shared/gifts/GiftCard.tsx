import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  type ThemeColors,
  spacing,
  radius,
  typography,
  states,
} from '@components/design-system';
import { GiftArt } from './GiftArt';
import { giftCardTestID } from '../testIDs';
import { formatGiftAmount, licenseTag, rarityLabel } from '../../../utils/giftCatalog';
import type { AiCreditGift, CurrencyGift, Gift, StoryCardGift } from '@app-types/gifts';

/**
 * One Game tab gift card (two per row). No card shows a level, a price or a
 * lock: what a gift needs is only on its details page. A closed AI model
 * differs from an open one only by its "Closed" tag.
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
        { width },
        pressed && { opacity: states.pressedOpacity },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel(gift)}
    >
      <View style={styles.art}>
        <GiftArt gift={gift} size="card" />
      </View>
      {gift.kind === 'ai_credit' ? (
        <AiCreditCardBody gift={gift} testID={testID} styles={styles} />
      ) : gift.kind === 'story_card' ? (
        <StoryCardBody gift={gift} testID={testID} styles={styles} />
      ) : (
        <CurrencyCardBody gift={gift} styles={styles} />
      )}
    </Pressable>
  );
}

function accessibilityLabel(gift: Gift): string {
  if (gift.kind === 'ai_credit')
    return `${gift.reward.name}, ${formatGiftAmount(gift)}, ${licenseTag(gift)}`;
  if (gift.kind === 'story_card')
    return `${gift.reward.name}, ${rarityLabel(gift.reward.rarity)} card`;
  return formatGiftAmount(gift);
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
  return (
    <View style={styles.body}>
      <Text style={styles.title} numberOfLines={1}>
        {gift.reward.name}
      </Text>
      <Text style={styles.subtitle} numberOfLines={1}>
        {gift.reward.maker}
      </Text>
      <Text style={styles.amount} numberOfLines={2}>
        {formatGiftAmount(gift)}
      </Text>
      <View testID={`${testID}.tag`} style={[styles.tag, closed && styles.tagClosed]}>
        <Text style={[styles.tagText, closed && styles.tagTextClosed]}>{licenseTag(gift)}</Text>
      </View>
    </View>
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
  return (
    <View style={styles.body}>
      <Text style={styles.title} numberOfLines={1}>
        {gift.reward.name}
      </Text>
      <Text testID={`${testID}.rarity`} style={styles.subtitle} numberOfLines={1}>
        {`${rarityLabel(gift.reward.rarity)} · ${gift.reward.setName}`}
      </Text>
      {gift.owned > 0 ? (
        <Text testID={`${testID}.owned`} style={styles.amount}>
          {gift.owned === 1 ? 'Owned' : `Owned ×${gift.owned}`}
        </Text>
      ) : null}
    </View>
  );
}

function CurrencyCardBody({ gift, styles }: { gift: CurrencyGift; styles: Styles }) {
  return (
    <View style={styles.body}>
      <Text style={styles.title} numberOfLines={1}>
        {formatGiftAmount(gift)}
      </Text>
      <Text style={styles.subtitle} numberOfLines={1}>
        {gift.reward.currency === 'diamond' ? 'Diamond pack' : 'Coin pack'}
      </Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surfaceContainer,
      borderRadius: radius.md,
      overflow: 'hidden',
      padding: spacing.sm,
      gap: spacing.sm,
    },
    art: { height: 96 },
    body: { gap: 2 },
    title: { ...typography.labelLg, color: colors.onSurface },
    subtitle: { ...typography.labelSm, color: colors.onSurfaceVariant },
    amount: { ...typography.bodyMd, color: colors.onSurface, paddingTop: spacing.xs },
    tag: {
      alignSelf: 'flex-start',
      marginTop: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.full,
      backgroundColor: colors.primaryContainer,
    },
    tagClosed: { backgroundColor: colors.surfaceContainerHighest },
    tagText: { ...typography.labelSm, color: colors.onPrimaryContainer },
    tagTextClosed: { color: colors.onSurfaceVariant },
  });
