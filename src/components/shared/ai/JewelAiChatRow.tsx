import { useEffect } from 'react';
import { ChatListItem } from '@components/design-system';
import { useAiThreads, useJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import { whenChatSynced } from '@services/chatService';
import { formatThreadTime } from '../../../utils/aiFormat';
import { aiAnswerPreview } from './AiAnswer';

let catalogRequested = false;

/**
 * The pinned "Jewel AI" row at the top of Chats (canvas screen 1). Not a
 * Contact row: AI threads live in their own tables and never touch XMPP.
 * Shown only once the server's /ai/models answered (hidden while Jewel AI
 * is off, `ai_disabled`). The catalog is read once per launch, after the
 * chat sync, so it never delays chat work.
 */
export function JewelAiChatRow({ onPress, query }: { onPress: () => void; query: string }) {
  const { enabled } = useJewelAi();
  const { threads } = useAiThreads();

  useEffect(() => {
    if (catalogRequested) return;
    catalogRequested = true;
    void whenChatSynced().then(() => aiService.refreshAiCatalog());
  }, []);

  const q = query.trim().toLowerCase();
  if (!enabled || (q && !aiService.JEWEL_AI_NAME.toLowerCase().includes(q))) return null;
  const latest = [...threads].sort((a, b) => b.UPDATED_TIME - a.UPDATED_TIME)[0];
  return (
    <ChatListItem
      testID="chat-list.row.jewel-ai"
      name={aiService.JEWEL_AI_NAME}
      snippet={latest?.LAST_PREVIEW ? aiAnswerPreview(latest.LAST_PREVIEW) : 'Ask me anything'}
      timestamp={latest ? formatThreadTime(latest.UPDATED_TIME) : ''}
      avatarInitials="AI"
      onPress={onPress}
    />
  );
}

/** For tests: lets the next mount read the catalog again. */
export function resetJewelAiChatRowForTests(): void {
  catalogRequested = false;
}
