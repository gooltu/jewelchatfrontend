import { useCallback, useEffect, useState } from 'react';
import { getMessagesByIds, subscribeToRoom } from '@services/chatService';
import type { ChatMessage } from '@app-types/chat';

/**
 * Messages by local `_ID` (in the order given), kept current on any change in
 * the room: upload finished, status ticks, deleted. A deleted id drops out.
 * `loading` is true until the first read lands.
 */
export function useMessagesByIds(
  chatRoomJid: string,
  ids: number[],
): { messages: ChatMessage[]; loading: boolean } {
  const [state, setState] = useState<{ messages: ChatMessage[]; loading: boolean }>({
    messages: [],
    loading: true,
  });
  const idsKey = ids.join(',');

  const refresh = useCallback(async () => {
    const wanted = idsKey ? idsKey.split(',').map(Number) : [];
    const messages = await getMessagesByIds(wanted);
    setState({ messages, loading: false });
  }, [idsKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);
  useEffect(() => subscribeToRoom(chatRoomJid, () => void refresh()), [chatRoomJid, refresh]);

  return state;
}
