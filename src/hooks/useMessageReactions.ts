import { useCallback, useEffect, useState } from 'react';
import { getGroupedReactionsForMessage } from '@database/reactionRepository';
import { subscribeToRoom } from '@services/chatService';
import type { ReactionGroup } from '@app-types/chat';

/**
 * Grouped-emoji reactions for one message, refreshed on any room mutation
 * (mirrors useMessages). A message is its SENDER_MSG_ID *and* CREATOR_JID:
 * the id alone is only unique per author (see reactionRepository).
 */
export function useMessageReactions(
  chatRoomJid: string,
  senderMsgId: string | null,
  creatorJid: string | null,
): ReactionGroup[] {
  const [reactions, setReactions] = useState<ReactionGroup[]>([]);

  const refresh = useCallback(async () => {
    if (!senderMsgId || !creatorJid) {
      setReactions([]);
      return;
    }
    setReactions(
      await getGroupedReactionsForMessage({
        chatRoomJid,
        senderMsgId,
        targetCreatorJid: creatorJid,
      }),
    );
  }, [chatRoomJid, senderMsgId, creatorJid]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  useEffect(() => subscribeToRoom(chatRoomJid, () => void refresh()), [chatRoomJid, refresh]);

  return reactions;
}
