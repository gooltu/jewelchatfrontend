import { useLayoutEffect, useState } from 'react';
import { Check, X } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  ButtonGhost,
  ButtonPrimary,
  ProgressBar,
  spacing,
  radius,
  typography,
} from '@components/design-system';
import { GiftArt } from '@components/shared/gifts/GiftArt';
import { JewelRequirementRow } from '@components/shared/JewelRequirementRow';
import { JewelStoreSheet } from '@components/shared/JewelStoreSheet';
import { TaskCelebrationOverlay } from '@components/shared/TaskCelebrationOverlay';
import { useGamebarStats } from '@hooks/useGamebarStats';
import { useGift } from '@hooks/useGiftCatalog';
import { useWalletCounts } from '@hooks/useWalletCounts';
import { useAppSelector } from '@store/hooks';
import * as gameService from '@services/gameService';
import { withLoading } from '@services/loadingService';
import {
  formatGiftAmount,
  giftReadiness,
  licenseTag,
  rarityLabel,
  winLabel,
} from '../../../utils/giftCatalog';
import type { Gift } from '@app-types/gifts';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';

const crateIcon = require('../../../../assets/jewelbox.png');
const gemIcon = require('../../../../assets/factory.png');

/**
 * A Game tab gift's details (CLAUDE.md "Game tab gifts"): what it gives, the
 * level and jewels it needs, and Win. The gift comes from the already-fetched
 * catalog, like TaskDetail's task.
 */
export function GiftDetailScreen({ route, navigation }: RootScreenProps<'GiftDetail'>) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const wallet = useWalletCounts();
  const gamebar = useGamebarStats();
  const [jewelStoreVisible, setJewelStoreVisible] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [celebrationVisible, setCelebrationVisible] = useState(false);

  const gift = useGift(Number(route.params.giftId));
  const jewels = useAppSelector((state) => state.game.jewels);
  const userLevel = useAppSelector((state) => state.game.scores?.level ?? 0);

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: 'Gift details',
      headerProps: {
        actions: [
          {
            key: 'crates',
            label: `${wallet.diamonds} crates`,
            image: crateIcon,
            onPress: () => setJewelStoreVisible(true),
          },
          {
            key: 'gems',
            label: `${wallet.coins} gems`,
            image: gemIcon,
            onPress: () => navigation.navigate('Factory'),
          },
        ],
        gamebar,
      },
    };
    navigation.setOptions(options);
  }, [navigation, wallet, gamebar]);

  if (!gift) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <Text testID="gift-detail.not-found" style={styles.notFound}>
          Gift not found.
        </Text>
        <JewelStoreSheet visible={jewelStoreVisible} onClose={() => setJewelStoreVisible(false)} />
      </SafeAreaView>
    );
  }

  const readiness = giftReadiness(gift, userLevel, jewels);

  const handleRedeem = async () => {
    if (redeeming) return;
    setRedeeming(true);
    setRedeemError(null);
    try {
      const result = await withLoading(() => gameService.redeemGift(gift), 'Winning gift…');
      if (result.ok) setCelebrationVisible(true);
      else setRedeemError(gameService.redeemErrorMessage(result));
    } finally {
      setRedeeming(false);
    }
  };

  const handleCelebrationDismiss = () => {
    setCelebrationVisible(false);
    navigation.goBack();
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <GiftArt gift={gift} size="hero" />
        </View>

        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Text style={styles.name}>{giftTitle(gift)}</Text>
            {gift.kind === 'ai_credit' ? (
              <View testID="gift-detail.tag" style={styles.tag}>
                <Text style={styles.tagText}>{licenseTag(gift)}</Text>
              </View>
            ) : null}
            {gift.kind === 'story_card' ? (
              <View testID="gift-detail.rarity" style={styles.tag}>
                <Text style={styles.tagText}>{rarityLabel(gift.reward.rarity)}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.subline}>{giftSubline(gift)}</Text>
        </View>

        <View style={styles.winBlock}>
          <Text style={styles.winLabel}>You win</Text>
          <Text testID="gift-detail.amount" style={styles.winAmount}>
            {formatGiftAmount(gift)}
          </Text>
          {gift.kind === 'ai_credit' && gift.reward.validDays > 0 ? (
            <Text style={styles.subline}>{`Use within ${gift.reward.validDays} days`}</Text>
          ) : null}
        </View>

        {gift.minLevel > 0 ? (
          <>
            <Text style={styles.sectionTitle}>Reach level</Text>
            <View testID="gift-detail.level" style={styles.infoRow}>
              <Text style={styles.infoText}>
                {`Level ${gift.minLevel} or above (you're level ${userLevel})`}
              </Text>
              {readiness.levelMet ? (
                <View testID="gift-detail.level.ok">
                  <Check size={20} color={colors.success} />
                </View>
              ) : (
                <View testID="gift-detail.level.missing">
                  <X size={20} color={colors.error} />
                </View>
              )}
            </View>
          </>
        ) : null}

        {readiness.rows.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>Collect jewels</Text>
            {readiness.rows.map((row) => (
              <JewelRequirementRow
                key={row.jeweltypeId}
                testID={`gift-detail.jewel.${row.jeweltypeId}`}
                jeweltypeId={row.jeweltypeId}
                required={row.required}
                owned={row.owned}
              />
            ))}
          </>
        ) : null}

        {gift.kind === 'story_card' ? (
          <View style={styles.block}>
            <ProgressBar
              testID="gift-detail.set-progress"
              progress={gift.setOwnedCount / gift.reward.setSize}
              label={`${gift.reward.setName} set`}
              value={`${gift.setOwnedCount} of ${gift.reward.setSize}`}
            />
          </View>
        ) : null}

        {gift.about ? (
          <>
            <Text style={styles.sectionTitle}>About</Text>
            <Text style={[styles.infoText, styles.block]}>{gift.about}</Text>
          </>
        ) : null}

        <View style={styles.ctaWrap}>
          {redeemError ? (
            <Text testID="gift-detail.error" style={styles.errorText}>
              {redeemError}
            </Text>
          ) : null}
          <GiftCta
            gift={gift}
            cta={readiness.cta}
            redeeming={redeeming}
            onWin={() => void handleRedeem()}
          />
        </View>
      </ScrollView>

      <JewelStoreSheet visible={jewelStoreVisible} onClose={() => setJewelStoreVisible(false)} />
      <TaskCelebrationOverlay visible={celebrationVisible} onDismiss={handleCelebrationDismiss} />
    </SafeAreaView>
  );
}

function GiftCta({
  gift,
  cta,
  redeeming,
  onWin,
}: {
  gift: Gift;
  cta: ReturnType<typeof giftReadiness>['cta'];
  redeeming: boolean;
  onWin: () => void;
}) {
  switch (cta) {
    case 'win':
      return (
        <ButtonPrimary
          testID="gift-detail.redeem"
          label={winLabel(gift)}
          onPress={onWin}
          disabled={redeeming}
        />
      );
    case 'soon':
      return <ButtonGhost testID="gift-detail.coming-soon" label="Coming soon" disabled />;
    case 'won':
      return <ButtonGhost testID="gift-detail.already-won" label="Already won" disabled />;
    case 'unavailable':
      return <ButtonGhost testID="gift-detail.unavailable" label="Out of stock" disabled />;
    case 'limit':
      return (
        <ButtonGhost
          testID="gift-detail.limit"
          label="Won as often as you can this week"
          disabled
        />
      );
    case 'level':
      return (
        <ButtonGhost
          testID="gift-detail.level-locked"
          label={`Reach level ${gift.minLevel}`}
          disabled
        />
      );
    case 'collect':
      return <ButtonGhost testID="gift-detail.locked" label="Collect all jewels" disabled />;
  }
}

function giftTitle(gift: Gift): string {
  return gift.kind === 'currency' ? formatGiftAmount(gift) : gift.reward.name;
}

function giftSubline(gift: Gift): string {
  switch (gift.kind) {
    case 'ai_credit':
      return gift.reward.maker;
    case 'story_card':
      return `${gift.reward.setName} set`;
    case 'currency':
      return gift.reward.currency === 'diamond' ? 'Diamond pack' : 'Coin pack';
  }
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingBottom: spacing.xl },
    notFound: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
      marginTop: spacing.xl,
    },
    hero: {
      height: 180,
      marginHorizontal: spacing.md,
      marginTop: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainer,
    },
    titleBlock: { paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.xs },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
    name: { ...typography.headlineMd, color: colors.onSurface, flexShrink: 1 },
    subline: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    tag: {
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.full,
      backgroundColor: colors.surfaceContainerHighest,
    },
    tagText: { ...typography.labelSm, color: colors.onSurfaceVariant },
    winBlock: { paddingHorizontal: spacing.md, paddingVertical: spacing.md, gap: 2 },
    winLabel: { ...typography.labelSm, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
    winAmount: { ...typography.headlineMd, color: colors.primary },
    sectionTitle: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      textTransform: 'uppercase',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.outlineVariant,
      paddingTop: spacing.md,
    },
    block: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
    infoRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    infoText: { ...typography.bodyLg, color: colors.onSurface },
    errorText: {
      ...typography.bodyMd,
      color: colors.error,
      textAlign: 'center',
      paddingHorizontal: spacing.md,
    },
    ctaWrap: { alignItems: 'center', paddingTop: spacing.xl, gap: spacing.sm },
  });
