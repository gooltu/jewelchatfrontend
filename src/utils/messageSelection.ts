import { MSG_TYPE, type ChatMessage } from '@app-types/chat';

/**
 * Pure helpers behind ChatDetailScreen's multi-select mode and the bulk
 * chatService actions. A selection is collected in tap order, which says
 * nothing about where the messages sit in the chat, so anything that sends
 * or copies them sorts first.
 */

/** Oldest first, the order the chat shows them: SEQUENCE (per-room insert
 * order), then CREATED_TIME, then _ID as a last tie-break. Returns a copy. */
export function sortInChatOrder<T extends Pick<ChatMessage, 'SEQUENCE' | 'CREATED_TIME' | '_ID'>>(
  messages: readonly T[],
): T[] {
  return [...messages].sort(
    (a, b) =>
      (a.SEQUENCE ?? 0) - (b.SEQUENCE ?? 0) ||
      (a.CREATED_TIME ?? 0) - (b.CREATED_TIME ?? 0) ||
      a._ID - b._ID,
  );
}

/** Copy is offered only when every selected message is plain text: a photo
 * or voice note has nothing to put on the clipboard. */
export function canCopySelection(messages: readonly Pick<ChatMessage, 'MSG_TYPE'>[]): boolean {
  return messages.length > 0 && messages.every((m) => m.MSG_TYPE === MSG_TYPE.TEXT);
}

/** The selected texts in chat order, one message per line. A Jewel AI
 * answer (AI_MODEL set) is Markdown: `aiPlainText` turns it into plain text. */
export function selectionCopyText(
  messages: readonly ChatMessage[],
  aiPlainText: (markdown: string) => string = (t) => t,
): string {
  return sortInChatOrder(messages)
    .filter((m) => m.MSG_TYPE === MSG_TYPE.TEXT)
    .map((m) => (m.AI_MODEL ? aiPlainText(m.MSG_TEXT ?? '') : (m.MSG_TEXT ?? '')))
    .join('\n');
}

/** True when the bulk star action should unstar: every selected message is
 * already starred. A mixed selection stars the rest. */
/** Toast title shown on the source chat after forwarding. */
export function forwardedToastTitle(chatCount: number): string {
  return `Forwarded to ${chatCount} ${chatCount === 1 ? 'chat' : 'chats'}`;
}

export function allStarred(messages: readonly Pick<ChatMessage, 'IS_STARRED'>[]): boolean {
  return messages.length > 0 && messages.every((m) => !!m.IS_STARRED);
}
