import { useEffect } from 'react';
import { ChatListItem } from '@components/design-system';
import { useAiThreads, useJewelAi } from '@hooks/useJewelAi';
import * as aiService from '@services/aiService';
import { formatThreadTime } from '../../../utils/aiFormat';
import { aiAnswerPreview } from './AiAnswer';

let catalogRequested = false;

/**
 * The pinned "Jewel AI" row at the top of Chats (canvas screen 1). Not a
 * Contact row: AI threads live in their own tables and never touch XMPP.
 * Shown while the server's last /ai/models answer said Jewel AI is on
 * (hidden while it's off, `ai_disabled`). That answer is kept between
 * launches, so the row is there at once; the catalog is re-read once per
 * launch, straight away rather than after the chat sync (which can take up
 * to 20 s), so a first launch shows the row as soon as the server answers.
 */
export function JewelAiChatRow({ onPress, query }: { onPress: () => void; query: string }) {
  const { enabled } = useJewelAi();
  const { threads } = useAiThreads();

  useEffect(() => {
    if (catalogRequested) return;
    catalogRequested = true;
    void aiService.refreshAiCatalog();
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
