import { useLayoutEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Edit3, Pencil, Pin, PinOff, Search, Sparkles, Trash2, Wallet } from 'lucide-react-native';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  ButtonPrimary,
  EmptyState,
  FloatingButton,
  InputField,
  SkeletonRow,
  SystemLabel,
  radius,
  spacing,
  states,
  typography,
} from '@components/design-system';
import { useAiThreads, useJewelAi, useLoadJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import { formatThreadTime, threadSection, type ThreadSection } from '../../../utils/aiFormat';
import type { RootScreenProps, AppStackOptions } from '@navigation/types';
import type { AiThread } from '@app-types/ai';

type Row = { kind: 'divider'; label: ThreadSection } | { kind: 'thread'; thread: AiThread };

const SECTION_ORDER: ThreadSection[] = ['Pinned', 'Today', 'Yesterday', 'Earlier'];

/**
 * Jewel AI's own chat list (canvas screen 7): opened from the pinned Jewel AI
 * row in Chats. Threads live on this device only. Newest first, grouped
 * Pinned / Today / Yesterday / Earlier, with search and New chat.
 */
export function AiThreadsScreen({ navigation }: RootScreenProps<'AiThreads'>) {
  const styles = useStyles(makeStyles);
  const { threads, loading } = useAiThreads();
  const { wallet, models } = useJewelAi();
  useLoadJewelAi({ withWallet: true });
  const [query, setQuery] = useState('');
  const [actionThread, setActionThread] = useState<AiThread | null>(null);
  const [renaming, setRenaming] = useState<AiThread | null>(null);
  const left = aiService.autoUnits(wallet, models);

  useLayoutEffect(() => {
    const options: AppStackOptions = {
      title: aiService.JEWEL_AI_NAME,
      headerProps: {
        subtitle: wallet ? `${aiService.answersLabel(left)} on Fast` : undefined,
        actions: [
          { key: 'wallet', label: 'Wallet', icon: Wallet, onPress: () => navigation.navigate('AiWallet') },
          { key: 'new', label: 'New chat', icon: Edit3, onPress: () => navigation.navigate('AiChat', {}) },
        ],
      },
    };
    navigation.setOptions(options);
  }, [navigation, wallet, left]);

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const shown = q
      ? threads.filter((t) => t.TITLE.toLowerCase().includes(q) || (t.LAST_PREVIEW ?? '').toLowerCase().includes(q))
      : threads;
    const bySection = new Map<ThreadSection, AiThread[]>();
    for (const t of shown) {
      const s = threadSection(t.IS_PINNED === 1, t.UPDATED_TIME);
      bySection.set(s, [...(bySection.get(s) ?? []), t]);
    }
    const out: Row[] = [];
    for (const s of SECTION_ORDER) {
      const list = bySection.get(s);
      if (!list?.length) continue;
      out.push({ kind: 'divider', label: s });
      list.forEach((thread) => out.push({ kind: 'thread', thread }));
    }
    return out;
  }, [threads, query]);

  const confirmDelete = (thread: AiThread) => {
    setActionThread(null);
    Alert.alert('Delete this chat?', 'It is removed from this phone. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void aiService.deleteThread(thread._ID) },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <View style={styles.searchWrap}>
        <InputField
          testID="ai-threads.search"
          icon={Search}
          placeholder="Search your AI chats"
          value={query}
          onChangeText={setQuery}
        />
      </View>
      {loading ? (
        <View>
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonRow key={i} />
          ))}
        </View>
      ) : rows.length === 0 ? (
        query ? (
          <EmptyState testID="ai-threads.no-results" title="No results" description={`No AI chat matches "${query}".`} />
        ) : (
          <EmptyState
            testID="ai-threads.empty"
            icon={Sparkles}
            title="Ask Jewel AI anything"
            description="Write a wish, translate a message, plan a trip. Your AI chats stay on this phone."
            actionLabel="New chat"
            onAction={() => navigation.navigate('AiChat', {})}
          />
        )
      ) : (
        <FlatList
          testID="ai-threads.list"
          data={rows}
          keyExtractor={(r) => (r.kind === 'divider' ? `d-${r.label}` : String(r.thread._ID))}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) =>
            item.kind === 'divider' ? (
              <View style={styles.divider}>
                <SystemLabel testID={`ai-threads.divider.${item.label.toLowerCase()}`} text={item.label} />
              </View>
            ) : (
              <ThreadRow
                thread={item.thread}
                onPress={() => navigation.navigate('AiChat', { threadId: item.thread._ID })}
                onLongPress={() => setActionThread(item.thread)}
              />
            )
          }
        />
      )}

      <FloatingButton
        testID="ai-threads.new-chat"
        icon={Edit3}
        label="New chat"
        onPress={() => navigation.navigate('AiChat', {})}
        style={styles.fab}
      />

      <ThreadActionsSheet
        thread={actionThread}
        onClose={() => setActionThread(null)}
        onRename={(t) => {
          setActionThread(null);
          setRenaming(t);
        }}
        onTogglePin={(t) => {
          setActionThread(null);
          void aiService.setThreadPinned(t._ID, t.IS_PINNED !== 1);
        }}
        onDelete={confirmDelete}
      />
      <RenameDialog thread={renaming} onClose={() => setRenaming(null)} />
    </SafeAreaView>
  );
}

function ThreadRow({ thread, onPress, onLongPress }: { thread: AiThread; onPress: () => void; onLongPress: () => void }) {
  const styles = useStyles(makeStyles);
  const testID = `ai-threads.row.${thread._ID}`;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: states.pressedOpacity }]}
    >
      <View style={styles.rowText}>
        <Text testID={subTestID(testID, 'title')} style={styles.rowTitle} numberOfLines={1}>
          {thread.TITLE}
        </Text>
        <Text style={styles.rowPreview} numberOfLines={1}>
          {thread.LAST_PREVIEW ?? 'No messages yet'}
        </Text>
      </View>
      <View style={styles.rowMeta}>
        <Text style={styles.rowTime}>{formatThreadTime(thread.UPDATED_TIME)}</Text>
        <Text style={styles.rowMode}>{aiService.modelName(thread.MODEL_CHOICE)}</Text>
      </View>
    </Pressable>
  );
}

/** Chat options (canvas screen 8): Rename, Pin, Delete. */
export function ThreadActionsSheet({
  thread,
  onClose,
  onRename,
  onTogglePin,
  onDelete,
}: {
  thread: AiThread | null;
  onClose: () => void;
  onRename: (t: AiThread) => void;
  onTogglePin: (t: AiThread) => void;
  onDelete: (t: AiThread) => void;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  if (!thread) return null;
  const pinned = thread.IS_PINNED === 1;
  const items = [
    { key: 'rename', label: 'Rename', Icon: Pencil, color: colors.onSurface, onPress: () => onRename(thread) },
    { key: pinned ? 'unpin' : 'pin', label: pinned ? 'Unpin' : 'Pin', Icon: pinned ? PinOff : Pin, color: colors.onSurface, onPress: () => onTogglePin(thread) },
    { key: 'delete', label: 'Delete chat', Icon: Trash2, color: colors.error, onPress: () => onDelete(thread) },
  ];
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID="ai-thread-actions.backdrop" style={styles.backdrop} onPress={onClose} />
      <View testID="ai-thread-actions" style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.handle} />
        <Text style={styles.sheetTitle} numberOfLines={1}>
          {thread.TITLE}
        </Text>
        {items.map(({ key, label, Icon, color, onPress }) => (
          <Pressable
            key={key}
            testID={`ai-thread-actions.${key}`}
            onPress={onPress}
            style={({ pressed }) => [styles.sheetRow, pressed && { opacity: states.pressedOpacity }]}
          >
            <Icon size={20} color={color} />
            <Text style={[typography.bodyLg, { color }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

export function RenameDialog({ thread, onClose }: { thread: AiThread | null; onClose: () => void }) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const [title, setTitle] = useState('');
  const [forId, setForId] = useState<number | null>(null);
  if (thread && forId !== thread._ID) {
    setForId(thread._ID);
    setTitle(thread.TITLE);
  }
  if (!thread) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View testID="ai-rename" style={styles.dialog}>
        <Text style={styles.sheetTitle}>Rename chat</Text>
        <TextInput
          testID="ai-rename.input"
          style={styles.dialogInput}
          value={title}
          onChangeText={setTitle}
          maxLength={80}
          autoFocus
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <ButtonPrimary
          testID="ai-rename.save"
          label="Save"
          disabled={!title.trim()}
          onPress={() => {
            void aiService.renameThread(thread._ID, title);
            onClose();
          }}
        />
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    searchWrap: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    listContent: { paddingBottom: 96 },
    divider: { alignItems: 'center', paddingVertical: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
    rowText: { flex: 1 },
    rowTitle: { ...typography.bodyLg, color: colors.onSurface },
    rowPreview: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    rowMeta: { alignItems: 'flex-end', gap: spacing.xs },
    rowTime: { ...typography.labelSm, color: colors.onSurfaceVariant },
    rowMode: { ...typography.labelSm, color: colors.primary },
    fab: { position: 'absolute', right: spacing.md, bottom: spacing.xl },
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      backgroundColor: colors.surfaceContainerHigh,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingTop: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.outline, marginVertical: spacing.sm },
    sheetTitle: { ...typography.labelLg, color: colors.onSurface, marginBottom: spacing.sm },
    sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
    dialog: {
      position: 'absolute',
      left: spacing.lg,
      right: spacing.lg,
      top: '30%',
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: radius.lg,
      padding: spacing.lg,
      gap: spacing.md,
    },
    dialogInput: {
      ...typography.bodyLg,
      color: colors.onSurface,
      backgroundColor: colors.surfaceContainer,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      minHeight: 44,
    },
  });
