import { useCallback, useEffect, useRef, useState } from 'react';
import { getMessageById, getMessagesPage } from '@database/messageRepository';
import { subscribeToRoom } from '@services/chatService';
import type { ChatMessage } from '@app-types/chat';

interface UseMessagesResult {
  messages: ChatMessage[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  /** Loads older pages until the message with this local `_ID` is in
   * `messages`. Resolves false when it isn't in this chat any more (deleted
   * for me, or the conversation was cleared). */
  loadThrough: (messageId: number) => Promise<boolean>;
}

/**
 * SQLite-backed, cursor-paginated message list for one conversation.
 * Redux never holds this data (see chatSlice's doc comment) — this hook is
 * the only bridge between ChatDetailScreen and the ChatMessage table.
 */
export function useMessages(chatRoomJid: string | null, pageSize = 30): UseMessagesResult {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const cursorRef = useRef<number | null>(null);
  const hasMoreRef = useRef(true);
  const loadedIdsRef = useRef<ReadonlySet<number>>(new Set());
  useEffect(() => {
    loadedIdsRef.current = new Set(messages.map((m) => m._ID));
  }, [messages]);

  const loadFirstPage = useCallback(async () => {
    if (!chatRoomJid) {
      setMessages([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const page = await getMessagesPage(chatRoomJid, { limit: pageSize });
    setMessages(page.messages);
    cursorRef.current = page.nextCursor;
    hasMoreRef.current = page.nextCursor !== null;
    setHasMore(hasMoreRef.current);
    setLoading(false);
  }, [chatRoomJid, pageSize]);

  const loadMore = useCallback(async () => {
    if (!chatRoomJid || !hasMoreRef.current || loadingMore) return;
    setLoadingMore(true);
    const page = await getMessagesPage(chatRoomJid, {
      beforeSequence: cursorRef.current ?? undefined,
      limit: pageSize,
    });
    // Deduped against `prev` (same idea as mergeNewest's _ID-keyed merge)
    // rather than a bare append — a mergeNewest re-fetch of the newest page
    // can race with an in-flight loadMore, and without this a message could
    // land in both, producing a duplicate FlatList key.
    setMessages((prev) => {
      const existingIds = new Set(prev.map((m) => m._ID));
      const deduped = page.messages.filter((m) => !existingIds.has(m._ID));
      return [...prev, ...deduped];
    });
    cursorRef.current = page.nextCursor;
    hasMoreRef.current = page.nextCursor !== null;
    setHasMore(hasMoreRef.current);
    setLoadingMore(false);
  }, [chatRoomJid, pageSize, loadingMore]);

  const loadThrough = useCallback(
    async (messageId: number) => {
      if (loadedIdsRef.current.has(messageId)) return true;
      if (!chatRoomJid) return false;
      // Bail out before paging through the whole history for a row that's gone.
      const target = await getMessageById(messageId);
      if (!target || target.CHAT_ROOM_JID !== chatRoomJid) return false;
      const older: ChatMessage[] = [];
      let found = false;
      while (!found && hasMoreRef.current) {
        const page = await getMessagesPage(chatRoomJid, {
          beforeSequence: cursorRef.current ?? undefined,
          limit: pageSize,
        });
        older.push(...page.messages);
        found = page.messages.some((m) => m._ID === messageId);
        cursorRef.current = page.nextCursor;
        hasMoreRef.current = page.nextCursor !== null;
      }
      setHasMore(hasMoreRef.current);
      // Same dedupe as loadMore: a concurrent loadMore/mergeNewest may have
      // added some of these already.
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m._ID));
        return [...prev, ...older.filter((m) => !existingIds.has(m._ID))];
      });
      return found;
    },
    [chatRoomJid, pageSize],
  );

  // On a room mutation (new/updated message, reaction, status flag), merge
  // just the newest page into what's already loaded rather than reloading
  // from scratch — that would otherwise collapse any older pages the user
  // scrolled up to load via loadMore().
  const mergeNewest = useCallback(async () => {
    if (!chatRoomJid) return;
    const page = await getMessagesPage(chatRoomJid, { limit: pageSize });
    // Rows the newest page covers but no longer returns were deleted (delete
    // for me, delete conversation): drop them, or they'd stay on screen until
    // the chat is reopened (e2e D20). The page covers every SEQUENCE from its
    // oldest row up, or the whole room when it's the last page.
    const fresh = new Set(page.messages.map((m) => m._ID));
    const oldest = page.messages.length ? page.messages[page.messages.length - 1].SEQUENCE : Infinity;
    const coversAll = page.nextCursor === null;
    setMessages((prev) => {
      const byId = new Map(
        prev
          .filter((m) => fresh.has(m._ID) || (!coversAll && m.SEQUENCE < oldest))
          .map((m) => [m._ID, m]),
      );
      for (const message of page.messages) byId.set(message._ID, message);
      return Array.from(byId.values()).sort(
        (a, b) => b.SEQUENCE - a.SEQUENCE || (b.CREATED_TIME ?? 0) - (a.CREATED_TIME ?? 0),
      );
    });
  }, [chatRoomJid, pageSize]);

  useEffect(() => {
    // Initial/room-change SQLite read — an external-system fetch, not
    // derivable from props/state during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage();
  }, [loadFirstPage]);

  useEffect(() => {
    if (!chatRoomJid) return undefined;
    return subscribeToRoom(chatRoomJid, () => {
      void mergeNewest();
    });
  }, [chatRoomJid, mergeNewest]);

  return { messages, loading, loadingMore, hasMore, loadMore, loadThrough };
}
