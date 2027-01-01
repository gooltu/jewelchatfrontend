import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  getCachedMediaUri,
  resolveMediaUri,
  subscribeMediaCached,
} from '@media/mediaUploadService';
import { getGroupedReactionsForMessage } from '@database/reactionRepository';
import { subscribeToRoom } from '@services/chatService';
import { MSG_TYPE, type ChatMessage, type ReactionGroup } from '@app-types/chat';

export interface AlbumTile {
  kind: 'image' | 'video';
  /** Local file to draw, or null: a photo not downloaded yet, a poster still resolving. */
  uri: string | null;
  durationMs: number | null;
}

/**
 * Tile sources for an album bubble, one per item in album order. Follows the
 * same rules as a lone photo/video bubble: photos read the cache only (they
 * download when opened, see mediaVisibilityService), video poster frames
 * resolve (download) automatically.
 */
export function useAlbumTiles(items: ChatMessage[]): AlbumTile[] {
  const imageKeys = useMemo(
    () => items.map((m) => (m.MSG_TYPE === MSG_TYPE.IMAGE ? m.MEDIA_CLOUD : null)),
    [items],
  );
  const subscribe = useCallback(
    (onChange: () => void) =>
      subscribeMediaCached((key) => {
        if (imageKeys.includes(key)) onChange();
      }),
    [imageKeys],
  );
  // A string snapshot, so useSyncExternalStore sees a stable value between changes.
  const cachedJoined = useSyncExternalStore(subscribe, () =>
    imageKeys.map((key) => (key ? (getCachedMediaUri(key) ?? '') : '')).join('\n'),
  );
  const cached = cachedJoined.split('\n');

  const posterKeys = useMemo(
    () => items.map((m) => (m.MSG_TYPE === MSG_TYPE.VIDEO ? m.MEDIA_CLOUD_THUMBNAIL : null)),
    [items],
  );
  const [posters, setPosters] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    for (const key of posterKeys) {
      if (!key) continue;
      resolveMediaUri(key)
        .then((uri) => {
          if (!cancelled && uri)
            setPosters((prev) => (prev[key] === uri ? prev : { ...prev, [key]: uri }));
        })
        .catch((error: unknown) => {
          // Expired or failed: the tile keeps its placeholder, as a lone video's poster does.
          if (__DEV__) console.log('[useAlbumTiles] poster failed:', error);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [posterKeys]);

  return items.map((item, index) => {
    if (item.MSG_TYPE === MSG_TYPE.VIDEO) {
      const key = posterKeys[index];
      return {
        kind: 'video',
        uri: (key && posters[key]) || null,
        durationMs: item.MEDIA_DURATION_MS,
      };
    }
    return { kind: 'image', uri: cached[index] || null, durationMs: null };
  });
}

/**
 * Reactions on any item of an album, merged by emoji, for the pills under its
 * bubble. Each item keeps its own reactions in SQLite (they are set per item,
 * from the media viewer); this only adds them up.
 */
export function useAlbumReactions(chatRoomJid: string, items: ChatMessage[]): ReactionGroup[] {
  const [reactions, setReactions] = useState<ReactionGroup[]>([]);
  const targets = useMemo(
    () =>
      items
        .filter((m) => m.SENDER_MSG_ID && m.CREATOR_JID)
        .map((m) => ({ senderMsgId: m.SENDER_MSG_ID!, targetCreatorJid: m.CREATOR_JID! })),
    [items],
  );

  const refresh = useCallback(async () => {
    // Not an album row: stay at the initial empty list, with no re-render on room changes.
    if (targets.length === 0) return;
    const perItem = await Promise.all(
      targets.map((target) => getGroupedReactionsForMessage({ chatRoomJid, ...target })),
    );
    setReactions(mergeReactionGroups(perItem.flat()));
  }, [chatRoomJid, targets]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);
  useEffect(
    () => (targets.length === 0 ? undefined : subscribeToRoom(chatRoomJid, () => void refresh())),
    [chatRoomJid, refresh, targets.length],
  );

  return reactions;
}

/** Sums reaction groups by emoji; a reactor counts once per emoji. */
export function mergeReactionGroups(groups: ReactionGroup[]): ReactionGroup[] {
  const merged = new Map<string, ReactionGroup>();
  for (const group of groups) {
    const existing = merged.get(group.emoji);
    if (!existing) {
      merged.set(group.emoji, {
        ...group,
        reactorJids: [...group.reactorJids],
        reactorNames: [...group.reactorNames],
      });
      continue;
    }
    // Reactions without a reactor JID can't be matched up, so they always add.
    existing.count += group.count - group.reactorJids.length;
    group.reactorJids.forEach((jid, i) => {
      if (existing.reactorJids.includes(jid)) return;
      existing.reactorJids.push(jid);
      existing.count += 1;
      const name = group.reactorNames[i];
      if (name && !existing.reactorNames.includes(name)) existing.reactorNames.push(name);
    });
  }
  return [...merged.values()];
}
