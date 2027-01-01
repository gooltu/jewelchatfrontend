import { useCallback, useEffect, useState } from 'react';
import { refreshGroupMembers, subscribeToRoom } from '@services/chatService';
import { loadMessageInfo, type MessageInfo } from '@services/messageInfoService';

/**
 * One message's info (MessageInfoScreen), re-read whenever its room changes,
 * so a receipt that arrives while the screen is open shows at once.
 * `undefined` while loading, `null` once the message is gone (deleted).
 */
export function useMessageInfo(
  messageId: number,
  chatRoomJid: string,
  isGroup: boolean,
): MessageInfo | null | undefined {
  const [info, setInfo] = useState<MessageInfo | null | undefined>(undefined);

  const load = useCallback(async () => {
    setInfo(await loadMessageInfo(messageId));
  }, [messageId]);

  useEffect(() => {
    // Initial SQLite read, same accepted pattern as useGroupMembers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return subscribeToRoom(chatRoomJid, () => void load());
  }, [chatRoomJid, load]);

  // A group's roster is only stored once something fetches it (Group Info
  // does too), and "Remaining" is worked out from it: fetch it now. Its
  // notifyRoom reloads the info above.
  useEffect(() => {
    if (!isGroup) return;
    refreshGroupMembers(chatRoomJid).catch((error: unknown) => {
      if (__DEV__) console.log('[useMessageInfo] refreshGroupMembers failed:', error);
    });
  }, [chatRoomJid, isGroup]);

  return info;
}
