import { useCallback, useLayoutEffect, useState } from 'react';
import { Clock, Gift as GiftIcon, MoreVertical } from 'lucide-react-native';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  spacing,
  radius,
  typography,
  states,
  SVGImageIcon,
  EmptyState,
  SkeletonRow,
} from '@components/design-system';
import { FilterChips, type FilterChipOption } from '@components/shared/gifts/FilterChips';
import { GiftCard } from '@components/shared/gifts/GiftCard';
import { GiftTabs } from '@components/shared/gifts/GiftTabs';
import { JewelStoreSheet } from '@components/shared/JewelStoreSheet';
import { TaskExplosionOverlay } from '@components/shared/TaskExplosionOverlay';
import { useBombCountdown } from '@hooks/useBombCountdown';
import { useGamebarStats } from '@hooks/useGamebarStats';
import { useGameTasks } from '@hooks/useGameTasks';
import { useGiftCatalog } from '@hooks/useGiftCatalog';
import { useWalletCounts } from '@hooks/useWalletCounts';
import * as authService from '@services/authService';
import * as gameService from '@services/gameService';
import * as gameSyncService from '@services/gameSyncService';
import type { GameScreenProps, AppTabOptions } from '@navigation/types';
import { aiGiftsFor, digitalGifts } from '../../../utils/giftCatalog';
import type { GameTask } from '@app-types/game';
import type { AiModality, Gift } from '@app-types/gifts';

const crateIcon = require('../../../../assets/jewelbox.png');
const gemIcon = require('../../../../assets/factory.png');
const bombIcon = require('../../../../assets/Bomb.png');

const MODALITY_CHIPS: FilterChipOption<AiModality>[] = [
  { key: 'text', label: 'Text' },
  { key: 'image', label: 'Image' },
  { key: 'video', label: 'Video' },
  { key: 'audio', label: 'Audio' },
];

export function GameScreen({ navigation }: GameScreenProps) {
  const styles = useStyles(makeStyles);
  const wallet = useWalletCounts();
  const pointTasks = useGameTasks();
  const catalog = useGiftCatalog();
  const gamebar = useGamebarStats();
  const [jewelStoreVisible, setJewelStoreVisible] = useState(false);
  const [explosionVisible, setExplosionVisible] = useState(false);
  const handleBombExploded = useCallback(() => setExplosionVisible(true), []);
  const handleExplosionDismiss = () => {
    setExplosionVisible(false);
    void authService.refreshAfterBombExplosion();
  };

  // Refetch the catalog on every focus, not just mount — stock, wins and AI
  // availability change on the server (including after a win on GiftDetail).
  useFocusEffect(
    useCallback(() => {
      void gameService.refreshGiftCatalog();
      // Game data loads on first open after launch/foreground, not at startup.
      return gameSyncService.gameScreenFocused();
    }, []),
  );

  useLayoutEffect(() => {
    const options: AppTabOptions = {
      title: 'Game',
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
          { key: 'more', label: 'Game options', icon: MoreVertical },
        ],
        gamebar,
      },
    };
    navigation.setOptions(options);
  }, [navigation, wallet, gamebar]);

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.sectionTitle}>Win game points and game coins</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.pointTaskRow}
          contentContainerStyle={styles.pointTaskRowContent}
        >
          {pointTasks.map((task) =>
            task.is_bomb ? (
              <BombTaskCard
                key={task.id}
                task={task}
                onPress={() => navigation.navigate('TaskDetail', { taskId: String(task.id) })}
                onExploded={handleBombExploded}
                styles={styles}
              />
            ) : (
              <Pressable
                key={task.id}
                testID={`game.task.${task.task_id}`}
                style={({ pressed }) => [
                  styles.pointTaskCard,
                  pressed && { opacity: states.pressedOpacity },
                ]}
                onPress={() => navigation.navigate('TaskDetail', { taskId: String(task.id) })}
                accessibilityRole="button"
                accessibilityLabel={`Task: ${task.points} XP, ${task.coins} coins`}
              >
                <View style={styles.pointTaskRowInner}>
                  <SVGImageIcon icon="xp" size={20} />
                  <Text style={styles.pointTaskValue}>{task.points}</Text>
                </View>
                <View style={styles.pointTaskRowInner}>
                  <SVGImageIcon icon="coin" size={20} />
                  <Text style={styles.pointTaskValue}>{task.coins}</Text>
                </View>
              </Pressable>
            ),
          )}
        </ScrollView>

        <Text style={[styles.sectionTitle, styles.giftSectionTitle]}>Win gifts</Text>
        <GiftTabs selected={catalog.selectedTab} onSelect={gameService.selectGiftTab} />
        {catalog.selectedTab === 'ai' ? (
          <FilterChips
            options={MODALITY_CHIPS}
            selected={catalog.selectedModality}
            onSelect={gameService.selectGiftModality}
            testIDPrefix="game.gifts.kind"
          />
        ) : null}
        <GiftGrid
          gifts={
            catalog.gifts === null
              ? null
              : catalog.selectedTab === 'ai'
                ? aiGiftsFor(catalog.gifts, catalog.selectedModality)
                : digitalGifts(catalog.gifts)
          }
          failed={catalog.status === 'failed'}
          emptyTitle={
            catalog.selectedTab === 'ai' ? 'No AI gifts here yet' : 'No digital gifts yet'
          }
          onOpen={(gift) => navigation.navigate('GiftDetail', { giftId: String(gift.id) })}
          styles={styles}
        />
      </ScrollView>

      <JewelStoreSheet visible={jewelStoreVisible} onClose={() => setJewelStoreVisible(false)} />
      <TaskExplosionOverlay visible={explosionVisible} onDismiss={handleExplosionDismiss} />
    </SafeAreaView>
  );
}

/** The mockup's gift grid: 16 px sides, 12 px between cards and rows. */
const GIFT_GRID_SIDE = 16;
const GIFT_GRID_GAP = 12;

/** Two cards per row; a skeleton while the first load runs, a retry if it failed. */
function GiftGrid({
  gifts,
  failed,
  emptyTitle,
  onOpen,
  styles,
}: {
  gifts: Gift[] | null;
  failed: boolean;
  emptyTitle: string;
  onOpen: (gift: Gift) => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const { width } = useWindowDimensions();
  const cardWidth = (width - GIFT_GRID_SIDE * 2 - GIFT_GRID_GAP) / 2;

  if (gifts === null) {
    return failed ? (
      <EmptyState
        testID="game.gifts.error"
        icon={GiftIcon}
        title="Couldn't load gifts"
        description="Check your connection and try again."
        actionLabel="Try again"
        onAction={() => void gameService.refreshGiftCatalog()}
      />
    ) : (
      <View testID="game.gifts.loading">
        <SkeletonRow />
        <SkeletonRow />
      </View>
    );
  }
  if (gifts.length === 0) {
    return (
      <EmptyState
        testID="game.gifts.empty"
        icon={GiftIcon}
        title={emptyTitle}
        description="New gifts are added often. Check back soon."
      />
    );
  }
  return (
    <View style={styles.giftGrid}>
      {gifts.map((gift) => (
        <GiftCard key={gift.id} gift={gift} width={cardWidth} onPress={() => onOpen(gift)} />
      ))}
    </View>
  );
}

/** A `task.is_bomb` card: bomb art + a countdown ticker with a clock icon. */
function BombTaskCard({
  task,
  onPress,
  onExploded,
  styles,
}: {
  task: GameTask;
  onPress: () => void;
  onExploded: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const colors = useThemeColors();
  // Primitive deps (not the whole `task` object) so this stays stable
  // across tasksReceived re-fetches that don't actually change this task's
  // identity — an unstable onExpire would re-run useBombCountdown's effect
  // (re-fetch deltaGame, reset the "--:--" loading state) on every refresh.
  const handleExpire = useCallback(() => {
    void authService.explodeBomb(task.task_id, task.id).then((ok) => {
      if (ok) onExploded();
    });
  }, [task.task_id, task.id, onExploded]);
  const { display } = useBombCountdown(task.completed_at, handleExpire);

  return (
    <Pressable
      testID={`game.bomb.${task.task_id}`}
      style={({ pressed }) => [styles.bombTaskCard, pressed && { opacity: states.pressedOpacity }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Bomb task: ${display} remaining`}
    >
      <Image source={bombIcon} style={styles.bombImage} resizeMode="contain" />
      <View style={styles.bombTickerRow}>
        <Clock size={12} strokeWidth={2} color={colors.error} />
        <Text testID={`game.bomb.${task.task_id}.timer`} style={styles.bombTickerText}>
          {display}
        </Text>
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingBottom: spacing.xl },
    sectionTitle: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      textTransform: 'uppercase',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
    },
    // Mockup: 22 px above WIN GIFTS, 4 px down to the tab bar.
    giftSectionTitle: { paddingTop: 22, paddingBottom: 4 },
    pointTaskRow: { height: 90 },
    pointTaskRowContent: { paddingLeft: spacing.md, paddingRight: spacing.sm },
    pointTaskCard: {
      width: 84,
      height: 90,
      marginRight: spacing.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'space-evenly',
    },
    pointTaskRowInner: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    pointTaskValue: { ...typography.bodyMd, color: colors.onSurface },
    bombTaskCard: {
      width: 84,
      height: 90,
      marginRight: spacing.sm,
      borderRadius: radius.lg,
      borderWidth: 1.5,
      borderColor: colors.error,
      backgroundColor: colors.surfaceContainer,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
    },
    bombImage: { width: 36, height: 36 },
    bombTickerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    bombTickerText: { ...typography.labelLg, color: colors.error, fontWeight: '700' },
    giftGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: GIFT_GRID_GAP,
      paddingHorizontal: GIFT_GRID_SIDE,
      paddingTop: 16,
    },
  });
