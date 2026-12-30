import { useLayoutEffect } from 'react';
import { ReceiptText } from 'lucide-react-native';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  EmptyState,
  SkeletonRow,
  SVGImageIcon,
  spacing,
  typography,
} from '@components/design-system';
import { usePurchaseHistory } from '@hooks/usePurchaseHistory';
import {
  describeGrant,
  formatPurchaseTime,
  grantKind,
  type PurchaseHistoryEntry,
} from '@services/purchaseHistoryService';
import type { RootScreenProps } from '@navigation/types';

/**
 * Settings › Transaction history: every diamond and coin pack bought through
 * Google Play on this account (any device), newest first, as the server
 * credited it. Refunded purchases stay listed, marked "Refunded".
 */
export function TransactionHistoryScreen({ navigation }: RootScreenProps<'TransactionHistory'>) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const { purchases, loading, refreshing, loadingMore, error, hasMore, refresh, loadMore } =
    usePurchaseHistory();

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Transaction history' });
  }, [navigation]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        {Array.from({ length: 4 }).map((_, index) => (
          <SkeletonRow key={index} />
        ))}
      </SafeAreaView>
    );
  }

  if (purchases.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        {error ? (
          <EmptyState
            testID="transaction-history.error"
            icon={ReceiptText}
            title="Couldn't load purchases"
            description={error}
            actionLabel="Try again"
            onAction={refresh}
          />
        ) : (
          <EmptyState
            testID="transaction-history.empty"
            icon={ReceiptText}
            title="No purchases yet"
            description="Diamonds and coins you buy from your Profile will show up here."
          />
        )}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <FlatList
        testID="transaction-history.list"
        data={purchases}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <PurchaseRow purchase={item} />}
        onEndReached={hasMore ? loadMore : undefined}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator style={styles.footer} color={colors.primary} />
          ) : error ? (
            <View style={styles.footer}>
              <Text style={styles.footerError}>{error}</Text>
              <ButtonGhost
                testID="transaction-history.retry"
                label="Try again"
                onPress={hasMore ? loadMore : refresh}
              />
            </View>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

function PurchaseRow({ purchase }: { purchase: PurchaseHistoryEntry }) {
  const styles = useStyles(makeStyles);
  const testID = `transaction-history.row.${purchase.id}`;
  const refunded = purchase.status === 'revoked';
  return (
    <View testID={testID} style={styles.row}>
      <SVGImageIcon icon={grantKind(purchase.grant)} size={28} />
      <View style={styles.text}>
        <Text
          testID={subTestID(testID, 'title')}
          style={[styles.title, refunded && styles.struck]}
          numberOfLines={1}
        >
          {describeGrant(purchase.grant)}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {formatPurchaseTime(purchase.purchaseTime)}
        </Text>
        {purchase.orderId ? (
          <Text
            testID={subTestID(testID, 'order')}
            style={styles.meta}
            numberOfLines={1}
            selectable
          >
            {purchase.orderId}
          </Text>
        ) : null}
      </View>
      <View style={styles.badges}>
        {refunded ? (
          <Text testID={subTestID(testID, 'refunded')} style={[styles.badge, styles.badgeRefunded]}>
            Refunded
          </Text>
        ) : (
          <Text testID={subTestID(testID, 'credited')} style={[styles.badge, styles.badgeCredited]}>
            Added
          </Text>
        )}
        {purchase.isTest ? (
          <Text testID={subTestID(testID, 'test')} style={styles.testLabel}>
            Test
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    text: { flex: 1, gap: 2 },
    title: { ...typography.bodyLg, color: colors.onSurface },
    struck: { textDecorationLine: 'line-through', color: colors.onSurfaceVariant },
    meta: { ...typography.labelSm, color: colors.onSurfaceVariant },
    badges: { alignItems: 'flex-end', gap: spacing.xs },
    badge: { ...typography.labelSm },
    badgeCredited: { color: colors.primary },
    badgeRefunded: { color: colors.error },
    testLabel: { ...typography.labelSm, color: colors.onSurfaceVariant },
    footer: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg },
    footerError: { ...typography.labelSm, color: colors.error, textAlign: 'center' },
  });
