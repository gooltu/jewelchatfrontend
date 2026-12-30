import { markdownToPlainText } from '@components/design-system/markdown';

/**
 * A Jewel AI answer (Markdown) as one line of plain text, for a chat-list
 * snippet: "Cities City · People Mumbai · 21", not "### Cities | Mumbai | 21 |".
 */
export function aiPreviewText(markdown: string): string {
  return (
    markdownToPlainText(markdown)
      // Plain text keeps table cells as "a | b" (good for Copy); one line reads better as "a · b".
      .replace(/\s*\|\s*/g, ' · ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** A preview's text: an AI answer (a message with a model) as plain text,
 * anything else as it is. */
export function previewText(msgText: string | null, aiModel: string | null | undefined): string | null {
  return aiModel && msgText ? aiPreviewText(msgText) : msgText;
}
