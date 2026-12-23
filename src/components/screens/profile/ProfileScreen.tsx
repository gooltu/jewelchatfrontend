import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Gift, MoreVertical, Settings, Share2, Trophy } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  ButtonGhost,
  Avatar,
  ProgressBar,
  SVGImageIcon,
  type SVGIconName,
  spacing,
  radius,
  states,
  typography,
} from '@components/design-system';
import { useAppSelector } from '@store/hooks';
import { JewelStoreSheet } from '@components/shared/JewelStoreSheet';
import { useAchievementChecklist } from '@hooks/useAchievementChecklist';
import { useAvatarSource } from '@hooks/useAvatarSource';
import { useGamebarStats } from '@hooks/useGamebarStats';
import { useWalletCounts } from '@hooks/useWalletCounts';
import * as authService from '@services/authService';
import * as gameService from '@services/gameService';
import * as gameSyncService from '@services/gameSyncService';
import { withLoading } from '@services/loadingService';
import * as purchaseService from '@services/purchaseService';
import {
  describePurchaseProduct,
  getPurchaseProduct,
  type PurchaseProductId,
} from '@services/purchaseCatalog';
import { initialsFor } from '../../../utils/initials';
import type { ProfileScreenProps, AppTabOptions } from '@navigation/types';
import type { DiamondChecklistItem } from '@app-types/game';

const NAME_MAX_CHARS = 15;

/** Cuts the name to NAME_MAX_CHARS characters (emoji-safe) and adds "..." when longer. */
function truncateName(name: string): string {
  const chars = Array.from(name);
  return chars.length > NAME_MAX_CHARS ? `${chars.slice(0, NAME_MAX_CHARS).join('')}...` : name;
}

const crateIcon = require('../../../../assets/jewelbox.png');
const gemIcon = require('../../../../assets/factory.png');

interface QuickAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onPress?: () => void;
}

interface BuyJewelOption {
  key: string;
  productId: PurchaseProductId;
  label: string;
  icon: SVGIconName;
}

const BUY_JEWEL_ROWS: BuyJewelOption[][] = [
  [
    { key: 'diamond-1', productId: 'diamond_1', label: 'Buy 1 Diamond', icon: 'diamond' },
    { key: 'diamond-5', productId: 'diamonds_5', label: 'Buy 5 Diamonds', icon: 'diamond' },
    { key: 'diamond-10', productId: 'diamonds_10', label: 'Buy 10 Diamonds', icon: 'diamond' },
  ],
  [
    { key: 'coin-50', productId: 'coins_50', label: 'Buy 50 Coins', icon: 'coin' },
    { key: 'coin-100', productId: 'coins_100', label: 'Buy 100 Coins', icon: 'coin' },
    { key: 'coin-500', productId: 'coins_500', label: 'Buy 500 Coins', icon: 'coin' },
  ],
];

/** Tells the user how a purchase ended. Nothing for a cancel. */
function showPurchaseOutcome(productId: PurchaseProductId, outcome: purchaseService.PurchaseOutcome): void {
  const product = getPurchaseProduct(productId);
  const what = product ? describePurchaseProduct(product) : 'Your purchase';
  switch (outcome.kind) {
    case 'credited':
      Alert.alert('Purchase complete', `${what} added to your wallet.`);
      return;
    case 'recovered':
      Alert.alert(
        'Earlier purchase added',
        `An earlier purchase of ${what} was still being processed and has now been added to your wallet. Tap again to buy more.`,
      );
      return;
    case 'pending':
      Alert.alert(
        'Payment pending',
        `${what} will be added to your wallet once Google Play confirms your payment.`,
      );
      return;
    case 'failed':
      Alert.alert('Purchase not completed', outcome.message);
      return;
    case 'cancelled':
      return;
  }
}

function priceLabel(status: string, price: string | undefined): string {
  if (price) return price;
  if (status === 'unavailable') return 'Unavailable';
  return '…';
}

export function ProfileScreen({ navigation }: ProfileScreenProps) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const displayName = useAppSelector((state) => state.auth.displayName);
  const myJid = useAppSelector((state) => state.auth.jid);
  // ProfileTab stays mounted when EditProfilePicture is pushed over it
  // (bottom-tabs doesn't unmount on blur), so myJid never changes on the
  // way back — bumping this on every focus is what makes a just-uploaded
  // photo actually show up here again, via useAvatarSource's refreshKey.
  const [avatarRefreshKey, setAvatarRefreshKey] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setAvatarRefreshKey((key) => key + 1);
      if (authService.isUnsetName(displayName)) {
        void authService.refreshUserProfile();
      }
      // Play prices, plus crediting any purchase left unfinished.
      void purchaseService.prepareStore();
      // Profile name + achievements load on first open after launch/foreground.
      return gameSyncService.profileScreenFocused();
    }, [displayName]),
  );
  const avatarSource = useAvatarSource(myJid, avatarRefreshKey);

  const checklist = useAchievementChecklist();
  const username = displayName ?? gameService.getProfileSummary().username;
  const gamebar = useGamebarStats();
  const wallet = useWalletCounts();
  const [jewelStoreVisible, setJewelStoreVisible] = useState(false);
  const purchaseStatus = useAppSelector((state) => state.purchases.status);
  const prices = useAppSelector((state) => state.purchases.prices);
  const buyingProductId = useAppSelector((state) => state.purchases.buyingProductId);
  const handleBuy = useCallback(async (productId: PurchaseProductId) => {
    const outcome = await purchaseService.buy(productId);
    showPurchaseOutcome(productId, outcome);
  }, []);
  const [redeemingIds, setRedeemingIds] = useState<Set<number>>(() => new Set());
  const redeemingIdsRef = useRef<Set<number>>(new Set());

  const handleRedeemAchievement = useCallback(async (userAchievementId: number) => {
    if (redeemingIdsRef.current.has(userAchievementId)) return;
    redeemingIdsRef.current.add(userAchievementId);
    setRedeemingIds(new Set(redeemingIdsRef.current));
    try {
      const failure = await withLoading(
        () => authService.redeemAchievement(userAchievementId),
        'Claiming diamonds…',
      );
      if (failure) Alert.alert('Not redeemed', failure);
    } finally {
      redeemingIdsRef.current.delete(userAchievementId);
      setRedeemingIds(new Set(redeemingIdsRef.current));
    }
  }, []);

  const quickActions: QuickAction[] = [
    { key: 'leaderboard', label: 'Leaderboard', icon: Trophy },
    { key: 'gifts', label: 'Gifts Won', icon: Gift },
    { key: 'referrals', label: 'Referrals', icon: Share2, onPress: () => navigation.navigate('Referrals') },
    { key: 'settings', label: 'Settings', icon: Settings, onPress: () => navigation.navigate('Settings') },
  ];

  useLayoutEffect(() => {
    const options: AppTabOptions = {
      title: 'Profile',
      headerProps: {
        actions: [
          { key: 'crates', label: `${wallet.diamonds} crates`, image: crateIcon, onPress: () => setJewelStoreVisible(true) },
          { key: 'gems', label: `${wallet.coins} gems`, image: gemIcon, onPress: () => navigation.navigate('Factory') },
          { key: 'more', label: 'Profile options', icon: MoreVertical },
        ],
        gamebar,
      },
    };
    navigation.setOptions(options);
  }, [navigation, wallet, gamebar]);

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.statRow}>
          <View style={styles.statPill}>
            <SVGImageIcon icon="diamond" size={34} />
            <Text style={styles.statValue}>{wallet.diamonds}</Text>
          </View>
          <View style={styles.identity}>
            <Pressable testID="profile.avatar" onPress={() => navigation.navigate('EditProfilePicture')} hitSlop={8}>
              <Avatar source={avatarSource} initials={initialsFor(username)} size={72} />
            </Pressable>
            <Text style={styles.username}>{truncateName(username)}</Text>
          </View>
          <View style={styles.statPill}>
            <SVGImageIcon icon="coin" size={34} />
            <Text style={styles.statValue}>{wallet.coins}</Text>
          </View>
        </View>

        <View style={styles.quickActionRow}>
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <Pressable
                key={action.key}
                style={({ pressed }) => [styles.quickActionTile, pressed && action.onPress && { opacity: states.pressedOpacity }]}
                onPress={action.onPress}
                disabled={!action.onPress}
                accessibilityRole={action.onPress ? 'button' : undefined}
              >
                <Icon size={22} color={colors.onPrimaryContainer} strokeWidth={2} />
                <Text style={styles.quickActionLabel}>{action.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.sectionTitle}>Buy Jewels</Text>
        <View style={styles.buyJewelsGrid}>
          {BUY_JEWEL_ROWS.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.buyJewelsRow}>
              {row.map((option) => {
                const price = prices[option.productId];
                const buying = buyingProductId === option.productId;
                const disabled = !price || buyingProductId !== null;
                return (
                  <Pressable
                    key={option.key}
                    testID={`profile.buy-jewels.${option.key}`}
                    accessibilityRole="button"
                    accessibilityLabel={price ? `${option.label}, ${price}` : option.label}
                    accessibilityState={{ disabled, busy: buying }}
                    disabled={disabled}
                    style={({ pressed }) => [
                      styles.buyJewelButton,
                      pressed && { opacity: states.pressedOpacity },
                      disabled && !buying && { opacity: states.disabledOpacity },
                    ]}
                    onPress={() => void handleBuy(option.productId)}
                  >
                    <SVGImageIcon icon={option.icon} size={24} />
                    <Text style={styles.buyJewelLabel}>{option.label}</Text>
                    {buying ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Text testID={`profile.buy-jewels.${option.key}.price`} style={styles.buyJewelPrice}>
                        {priceLabel(purchaseStatus, price)}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>Win game diamonds</Text>
        {checklist.map((item) => (
          <ChecklistRow
            key={item.id}
            item={item}
            styles={styles}
            redeeming={redeemingIds.has(item.userAchievementId)}
            onRedeem={handleRedeemAchievement}
          />
        ))}
      </ScrollView>

      <JewelStoreSheet visible={jewelStoreVisible} onClose={() => setJewelStoreVisible(false)} />
    </SafeAreaView>
  );
}

function ChecklistRow({
  item,
  styles,
  redeeming,
  onRedeem,
}: {
  item: DiamondChecklistItem;
  styles: ReturnType<typeof makeStyles>;
  redeeming: boolean;
  onRedeem: (userAchievementId: number) => Promise<void>;
}) {
  const complete = item.progress >= 1;
  return (
    <View style={styles.checklistRow}>
      <View style={styles.checklistProgress}>
        <View style={styles.checklistTextRow}>
          <Text style={styles.checklistText}>{item.text}</Text>
          {item.jewelIcon && <SVGImageIcon icon={item.jewelIcon} size={20} />}
        </View>
        <ProgressBar progress={item.progress} />
      </View>
      <View style={styles.checklistReward}>
        {item.reward.kind === 'diamonds' ? (
          <ButtonGhost
            label={String(item.reward.amount)}
            icon="diamond"
            disabled={!complete || redeeming}
            onPress={() => void onRedeem(item.userAchievementId)}
          />
        ) : (
          <ButtonGhost label={`Level ${item.reward.required} · ${item.reward.amount}`} icon="diamond" disabled />
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingBottom: spacing.xl },
    statRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-evenly',
      paddingVertical: spacing.lg,
    },
    statPill: { alignItems: 'center', gap: spacing.xs },
    statValue: { ...typography.bodyLg, color: colors.onSurface },
    identity: { alignItems: 'center', gap: spacing.sm },
    username: { ...typography.bodyMd, color: colors.onSurface },
    quickActionRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      gap: spacing.sm,
    },
    quickActionTile: {
      flex: 1,
      alignItems: 'center',
      gap: spacing.xs,
      backgroundColor: colors.primaryContainer,
      borderRadius: radius.md,
      paddingVertical: spacing.md,
    },
    quickActionLabel: { ...typography.labelSm, color: colors.onPrimaryContainer },
    buyJewelsGrid: {
      paddingHorizontal: spacing.md,
      gap: spacing.sm,
    },
    buyJewelsRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    buyJewelButton: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      backgroundColor: colors.surfaceContainer,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.outlineVariant,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.xs,
    },
    buyJewelLabel: {
      ...typography.labelSm,
      color: colors.onSurface,
      textAlign: 'center',
    },
    buyJewelPrice: {
      ...typography.labelSm,
      color: colors.primary,
      textAlign: 'center',
    },
    sectionTitle: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      textTransform: 'uppercase',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.lg,
      paddingBottom: spacing.sm,
    },
    checklistRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    checklistProgress: { flex: 1, gap: spacing.xs },
    checklistTextRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    checklistText: { ...typography.bodyMd, color: colors.onSurface, flexShrink: 1 },
    checklistReward: { alignItems: 'center', gap: spacing.xs },
  });
