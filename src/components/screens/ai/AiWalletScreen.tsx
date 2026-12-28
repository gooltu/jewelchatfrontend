import { useLayoutEffect, useMemo } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Gift } from 'lucide-react-native';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  radius,
  spacing,
  typography,
} from '@components/design-system';
import { useAiHistory, useJewelAi, useLoadJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import * as gameService from '@services/gameService';
import {
  describeLedgerEntry,
  expiresSoon,
  formatExpiry,
  formatLedgerAmount,
  formatThreadTime,
} from '../../../utils/aiFormat';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';
import type { AiLedgerEntry, AiModel, AiModelBalance } from '@app-types/ai';

interface ModelRow {
  key: string;
  name: string;
  tier: 'Fast' | 'Smart';
  units: number;
  held: number;
  expiry: string | null;
  soon: boolean;
  /** Position in Auto's spend order (Fast only). */
  order: number | null;
}

/** Builds the wallet's per-model rows: Fast in Auto's spend order, then Smart. */
export function walletRows(balances: AiModelBalance[], autoOrder: string[], models: AiModel[]): ModelRow[] {
  const rows = balances
    .filter((b) => b.units > 0 || b.heldUnits > 0)
    .map((b) => {
      const m = models.find((x) => x.key === b.key);
      const expiryIso = aiService.soonestExpiry(b);
      const orderIndex = autoOrder.indexOf(b.key);
      return {
        key: b.key,
        name: aiService.modelName(b.key, models),
        tier: (m?.tier === 'smart' ? 'Smart' : 'Fast') as ModelRow['tier'],
        units: b.units,
        held: b.heldUnits,
        expiry: formatExpiry(expiryIso),
        soon: expiresSoon(expiryIso),
        order: orderIndex === -1 ? null : orderIndex + 1,
      };
    });
  return rows.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'Fast' ? -1 : 1;
    return (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name);
  });
}

/**
 * Jewel AI wallet (canvas screens 4, 14): answers left per tier and per
 * model, soonest expiry flagged, the order Auto spends them in, and recent
 * changes. "AI credits" is only the title; every number is in answers.
 */
export function AiWalletScreen({ navigation }: RootScreenProps<'AiWallet'>) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const { wallet, models } = useJewelAi();
  useLoadJewelAi({ withWallet: true });
  const history = useAiHistory();

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: 'AI credits',
      headerProps: {
        actions: [
          { key: 'earn', label: 'Earn more', icon: Gift, onPress: () => {
            gameService.showAiGifts();
            navigation.navigate('App', { screen: 'GameTab' });
          } },
        ],
      },
    };
    navigation.setOptions(options);
  }, [navigation]);

  const rows = useMemo(
    () => walletRows(wallet?.models ?? [], wallet?.autoOrder ?? [], models),
    [wallet, models],
  );
  const fastTotal = rows.filter((r) => r.tier === 'Fast').reduce((s, r) => s + r.units, 0);
  const smartTotal = rows.filter((r) => r.tier === 'Smart').reduce((s, r) => s + r.units, 0);
  const soonRow = rows.find((r) => r.soon && r.units > 0);

  const header = (
    <View>
      <View style={styles.totals}>
        <View testID="ai-wallet.fast" style={styles.totalCard}>
          <Text style={styles.totalLabel}>Fast</Text>
          <Text style={styles.totalValue}>{aiService.answersLabel(fastTotal)}</Text>
          <Text style={styles.totalHint}>Everyday questions. Auto uses these.</Text>
        </View>
        <View testID="ai-wallet.smart" style={styles.totalCard}>
          <Text style={styles.totalLabel}>Smart</Text>
          <Text style={styles.totalValue}>{aiService.answersLabel(smartTotal)}</Text>
          <Text style={styles.totalHint}>Harder questions. Only when you pick them.</Text>
        </View>
      </View>
      {soonRow ? (
        <Text testID="ai-wallet.expiring" style={styles.expiring}>
          {`${soonRow.units} ${soonRow.name} answer${soonRow.units === 1 ? '' : 's'} ${soonRow.units === 1 ? soonRow.expiry : soonRow.expiry?.replace('expires', 'expire')}.${soonRow.tier === 'Fast' ? ' Auto uses them first.' : ''}`}
        </Text>
      ) : null}
      <Text style={styles.section}>YOUR MODELS</Text>
      {rows.length === 0 ? (
        <Text testID="ai-wallet.none" style={styles.none}>
          No answers yet. Win AI credits in the game to start.
        </Text>
      ) : (
        rows.map((r) => (
          <View key={r.key} testID={`ai-wallet.model.${r.key}`} style={styles.modelRow}>
            <View style={[styles.order, r.order === 1 && styles.orderFirst]}>
              <Text style={[styles.orderText, r.order === 1 && styles.orderTextFirst]}>{r.order ?? '·'}</Text>
            </View>
            <View style={styles.modelText}>
              <Text style={styles.modelName}>{`${r.name} · ${r.tier}`}</Text>
              <Text style={[styles.modelNote, r.soon && { color: colors.warning }]}>
                {[r.expiry, r.held ? `${r.held} held` : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Text testID={subTestID(`ai-wallet.model.${r.key}`, 'left')} style={styles.modelLeft}>
              {r.units}
            </Text>
          </View>
        ))
      )}
      {rows.some((r) => r.tier === 'Fast') ? (
        <Text style={styles.footnote}>
          Numbers show the order Auto uses them: answers that expire soonest go first, so nothing goes to waste.
        </Text>
      ) : null}
      <Text style={styles.section}>RECENT</Text>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <FlatList
        testID="ai-wallet.list"
        data={history.entries}
        keyExtractor={(e) => String(e.id)}
        ListHeaderComponent={header}
        contentContainerStyle={styles.content}
        renderItem={({ item }) => <HistoryRow entry={item} models={models} />}
        onEndReached={history.hasMore ? history.loadMore : undefined}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          history.loading ? (
            <ActivityIndicator color={colors.primary} />
          ) : history.error ? (
            <View style={styles.historyError}>
              <Text style={styles.none}>{history.error}</Text>
              <ButtonGhost testID="ai-wallet.retry" label="Try again" onPress={history.refresh} />
            </View>
          ) : (
            <Text testID="ai-wallet.history-empty" style={styles.none}>
              Nothing yet.
            </Text>
          )
        }
        ListFooterComponent={history.loadingMore ? <ActivityIndicator color={colors.primary} /> : null}
      />
    </SafeAreaView>
  );
}

function HistoryRow({ entry, models }: { entry: AiLedgerEntry; models: AiModel[] }) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  return (
    <View testID={`ai-wallet.history.${entry.id}`} style={styles.historyRow}>
      <View style={styles.modelText}>
        <Text style={styles.modelName}>{describeLedgerEntry(entry)}</Text>
        <Text style={styles.modelNote}>{formatThreadTime(new Date(entry.createdAt).getTime())}</Text>
      </View>
      <Text style={[styles.amount, { color: entry.delta > 0 ? colors.success : colors.onSurfaceVariant }]}>
        {formatLedgerAmount(entry.delta, aiService.modelName(entry.modelKey, models))}
      </Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { padding: spacing.md, paddingBottom: spacing.xxl },
    totals: { flexDirection: 'row', gap: spacing.sm },
    totalCard: { flex: 1, backgroundColor: colors.surfaceContainerHigh, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
    totalLabel: { ...typography.labelSm, color: colors.onSurfaceVariant },
    totalValue: { ...typography.headlineMd, color: colors.onSurface },
    totalHint: { ...typography.labelSm, color: colors.onSurfaceVariant },
    expiring: { ...typography.bodyMd, color: colors.warning, marginTop: spacing.md },
    section: { ...typography.labelSm, color: colors.onSurfaceVariant, marginTop: spacing.lg, marginBottom: spacing.sm },
    none: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    modelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
    order: { width: 28, height: 28, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerHighest },
    orderFirst: { backgroundColor: colors.primaryContainer },
    orderText: { ...typography.labelSm, color: colors.onSurface },
    orderTextFirst: { color: colors.onPrimary },
    modelText: { flex: 1 },
    modelName: { ...typography.bodyLg, color: colors.onSurface },
    modelNote: { ...typography.labelSm, color: colors.onSurfaceVariant },
    modelLeft: { ...typography.labelLg, color: colors.onSurface },
    footnote: { ...typography.labelSm, color: colors.onSurfaceVariant, marginTop: spacing.sm },
    historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
    historyError: { gap: spacing.sm },
    amount: { ...typography.labelLg },
  });
